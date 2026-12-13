const DAY=86400;
const dateAt=seconds=>new Date((seconds+8*3600)*1000).toISOString().slice(0,10);
const validDate=s=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().startsWith(s);
const sources=new Map(Object.entries({
  direct:'直接 / 未知',internal:'站内',google:'Google','bing.com':'Bing','baidu.com':'百度',
  'github.com':'GitHub','zhihu.com':'知乎','weixin.qq.com':'微信','duckduckgo.com':'DuckDuckGo',
  'bilibili.com':'哔哩哔哩','sogou.com':'搜狗',other:'其他外站'
}));
const article=/^\/posts\/[a-z0-9]+(?:-[a-z0-9]+)*\/$/;
const bot=/bot|spider|crawler|headless|slurp|wget|curl|python-|lighthouse|preview|facebookexternalhit|monitor|httpclient|go-http-client/i;
const jsonHeaders={Accept:'application/json'};
const catalogs=new WeakMap();
async function titles(env,upstream,now){
  const cache=catalogs.get(env);
  if(cache && cache.until>now)return cache.data;
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),4000);
  let stage='fetch',status;
  try{
    // workerd accepts manual/follow only. Reject redirects before parsing.
    const response=await upstream('https://liu-lujia.github.io/post-titles.json',{
      headers:jsonHeaders,redirect:'manual',signal:controller.signal
    });
    status=response.status;
    stage=status>=300&&status<400?'redirect':'http';
    if(!response.ok)throw Error('catalog');
    stage='parse';
    const data=await response.json();
    stage='format';
    if(!data||typeof data!=='object'||Array.isArray(data)||
      Object.values(data).some(title=>typeof title!=='string'))throw Error('catalog');
    catalogs.set(env,{until:now+120,data});
    return data;
  }catch{
    console.warn({event:'stats_catalog_failed',stage:controller.signal.aborted?'timeout':stage,status});
    return null;
  }finally{clearTimeout(timer);}
}

// A cheap, per-isolate guard against clients that keep changing their ID.
// Only salted digests live in memory. D1 separately enforces a rolling limit.
let minute=0,salt='';
const quota=new Map();
async function allowed(request,now,digest){
  const address=request.headers.get('CF-Connecting-IP');
  if(!address)return true;
  const slot=Math.floor(now/60);
  if(slot!==minute){quota.clear();salt=crypto.randomUUID();minute=slot;}
  const key=await digest(salt+address);
  if(!quota.has(key)&&quota.size>=4096)return false;
  const n=(quota.get(key)||0)+1;
  quota.set(key,n);
  return n<=120;
}

export async function recordVisit({request,env,now,upstream,shortBody,uuid,digest}){
  const ua=request.headers.get('user-agent')||'';
  if(!ua||bot.test(ua)||request.cf?.botManagement?.verifiedBot||
    /prefetch|prerender/i.test(['purpose','sec-purpose','x-purpose'].map(k=>request.headers.get(k)).join(' ')))return;
  if(!await allowed(request,now,digest))return;
  let input;
  try{input=JSON.parse(await shortBody(request));}catch{return;}
  const {page,visitor,event,source}=input??{};
  if(typeof page!=='string'||page.length>98||!sources.has(source)||
    typeof visitor!=='string'||typeof event!=='string'||!uuid.test(visitor)||!uuid.test(event))return;
  const isArticle=article.test(page);
  if(!isArticle&&!/^\/(?:(?:about|archive|tags|search|rss)\/)?$/.test(page))return;
  if(isArticle){
    const catalog=await titles(env,upstream,now);
    if(!catalog)throw Error('catalog_unavailable');
    if(!Object.hasOwn(catalog,page))return;
  }
  const device=/ipad|tablet|android(?!.*mobile)/i.test(ua)?'平板':/mobile|iphone|ipod/i.test(ua)?'手机':'电脑';
  const code=request.cf?.country;
  const country=/^[A-Z]{2}$/.test(code??'')&&code!=='XX'?code:'未知';
  const day=dateAt(now),floor=dateAt(now-364*DAY);
  const id=await digest('blog-uv:'+visitor),eventKey=await digest('blog-event:'+event);
  const ticket=crypto.randomUUID();
  const stmt=(sql,...args)=>env.AUTH_DB.prepare(sql).bind(...args);
  // A fresh, server-only ticket gates every mutation inside one D1 transaction.
  // A replay or a rejected insert cannot increment any of the aggregates.
  const guard=' WHERE EXISTS(SELECT 1 FROM stats_gate WHERE event=? AND ticket=?)';
  const params=[eventKey,ticket];
  const counters=[['pv',''],['device',device],['country',country],['source',sources.get(source)]];
  if(isArticle)counters.push(['post',page]);
  await env.AUTH_DB.batch([
    stmt('DELETE FROM stats_gate WHERE ts<?',now-600),
    stmt('INSERT OR IGNORE INTO stats_gate(event,ticket,visitor,ts) SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM stats_gate WHERE visitor=? AND ts>?)<30',
      eventKey,ticket,id,now,id,now-60),
    stmt('INSERT OR IGNORE INTO stats_unique SELECT ?'+guard,id,...params),
    stmt('INSERT OR IGNORE INTO stats_days SELECT ?,?'+guard,day,id,...params),
    ...counters.map(([kind,label])=>stmt('INSERT INTO stats_counts SELECT ?,?,?,1'+guard+
      ' ON CONFLICT(kind,day,label) DO UPDATE SET n=n+1',day,kind,label,...params)),
    stmt('DELETE FROM stats_days WHERE day<?',floor),
    ...['post','source','country','device'].map(kind=>stmt('DELETE FROM stats_counts WHERE kind=? AND day<?',kind,floor))
  ]);
}

export async function report({env,upstream,now,url,json}){
  const today=dateAt(now),floor=dateAt(now-364*DAY);
  const summary=url.searchParams.get('summary')==='1';
  const days=Number(url.searchParams.get('days')??7);
  if(![7,30,90].includes(days))return json({error:'range'},400);
  const start=url.searchParams.get('start')??dateAt(now-(days-1)*DAY);
  const end=url.searchParams.get('end')??today;
  if(!validDate(start)||!validDate(end)||start<floor||start>end||end>today)return json({error:'range'},400);
  const stmt=(sql,...args)=>env.AUTH_DB.prepare(sql).bind(...args);
  const todayQuery=stmt("SELECT (SELECT count(*) FROM stats_days WHERE day=?) uv, COALESCE((SELECT n FROM stats_counts WHERE kind='pv' AND day=? AND label=''),0) pv",today,today);
  if(summary)return json({today,...await todayQuery.first()});
  const [current,lifetime,range,series,...ranks]=await env.AUTH_DB.batch([
    todayQuery,
    stmt("SELECT MIN(day) since,COALESCE(SUM(n),0) pv,(SELECT count(*) FROM stats_unique) uv FROM stats_counts WHERE kind='pv'"),
    stmt('SELECT count(DISTINCT visitor) uv FROM stats_days WHERE day BETWEEN ? AND ?',start,end),
    stmt("SELECT day,n pv,(SELECT count(*) FROM stats_days d WHERE d.day=c.day) uv FROM stats_counts c WHERE kind='pv' AND day BETWEEN ? AND ? ORDER BY day",start,end),
    ...['post','source','device','country'].map(kind=>stmt('SELECT label,SUM(n) pv FROM stats_counts WHERE kind=? AND day BETWEEN ? AND ? GROUP BY label ORDER BY pv DESC,label LIMIT ?',kind,start,end,kind==='post'?15:260))
  ]);
  const total=lifetime.results[0], byDay=new Map(series.results.map(r=>[r.day,r]));
  const points=[];
  if(total.since){
    for(let d=Math.max(Date.parse(start),Date.parse(total.since));d<=Date.parse(end);d+=DAY*1000){
      const day=new Date(d).toISOString().slice(0,10);
      points.push(byDay.get(day)??{day,pv:0,uv:0});
    }
  }
  const [posts,source,device,country]=ranks.map(r=>r.results);
  if(posts.length){
    const catalog=await titles(env,upstream,now);
    for(const row of posts)row.title=catalog?.[row.label]||row.label;
  }
  return json({today,floor,start,end,current:current.results[0],total,
    range:{uv:range.results[0].uv,pv:points.reduce((sum,p)=>sum+p.pv,0)},points,posts,source,device,country});
}
