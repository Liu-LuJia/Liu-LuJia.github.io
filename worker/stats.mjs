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
const catalogUrl='https://liu-lujia.github.io/post-titles.json';
const validCatalog=data=>data && typeof data==='object' && !Array.isArray(data) &&
  Object.entries(data).every(([path,title])=>article.test(path)&&typeof title==='string');
// Store only validated public metadata. Never share a request's I/O promises
// across Workers invocations. L2 is optional (e.g. in local tests).
const cacheKey='https://blog-api.liulujia.workers.dev/__cache/verified-posts-v1';
async function titles(env,upstream,now){
  let cache=catalogs.get(env);
  if(!cache && globalThis.caches?.default){
    try{
      const saved=await (await caches.default.match(cacheKey))?.json();
      if(saved && saved.at<=now && now-saved.at<DAY && validCatalog(saved.data)){
        cache={...saved,until:saved.at+120};
        catalogs.set(env,cache);
      }
    }catch{console.warn({event:'stats_cache_failed',stage:'read'});}
  }
  if(cache && cache.until>now)return cache;
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),4000);
  let stage='fetch',status;
  try{
    // workerd accepts manual/follow only. Reject redirects before parsing.
    const response=await upstream(catalogUrl,{
      headers:jsonHeaders,redirect:'manual',signal:controller.signal
    });
    status=response.status;
    stage=status>=300&&status<400?'redirect':'http';
    if(!response.ok)throw Error('catalog');
    stage='parse';
    const data=await response.json();
    stage='format';
    if(!validCatalog(data))throw Error('catalog');
    const fresh={at:now,until:now+120,data};
    catalogs.set(env,fresh);
    if(globalThis.caches?.default){
      try{
        await caches.default.put(cacheKey,Response.json({at:now,data},{headers:{'Cache-Control':'public, max-age=86400'}}));
      }catch{console.warn({event:'stats_cache_failed',stage:'write'});}
    }
    return fresh;
  }catch{
    console.warn({event:'stats_catalog_failed',stage:controller.signal.aborted?'timeout':stage,status});
    const fallback={at:cache?.at,until:now+30,stale:true,
      data:cache?.at && now-cache.at<DAY?cache.data:null};
    catalogs.set(env,fallback);
    return fallback;
  }finally{clearTimeout(timer);}
}

// Pending rows contain only a path digest and daily count. Read and transfer
// inside the same D1 batch so simultaneous refreshes cannot double count.
async function recover(env,catalog,digest,floor){
  const db=env.AUTH_DB;
  const pending=await db.prepare("SELECT DISTINCT label FROM stats_counts WHERE kind='post_wait' AND day>=?").bind(floor).all();
  if(!pending.results.length)return;
  const wanted=new Set(pending.results.map(row=>row.label));
  const keys={};
  for(const path of Object.keys(catalog)){
    const hash=await digest('post:'+path);
    if(wanted.has(hash))keys[hash]=path;
  }
  const pairs=Object.entries(keys);
  for(let i=0;i<pairs.length;i+=100){
    const mapping=JSON.stringify(Object.fromEntries(pairs.slice(i,i+100)));
    await db.batch([
      db.prepare(`INSERT INTO stats_counts(day,kind,label,n)
        SELECT c.day,'post',m.value,c.n FROM json_each(?) m JOIN stats_counts c ON c.label=m.key
        WHERE c.kind='post_wait' AND c.day>=?
        ON CONFLICT(kind,day,label) DO UPDATE SET n=n+excluded.n`).bind(mapping,floor),
      db.prepare("DELETE FROM stats_counts WHERE kind='post_wait' AND day>=? AND label IN (SELECT key FROM json_each(?))").bind(floor,mapping)
    ]);
  }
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

export async function recordVisit({request,env,now,upstream,shortBody,uuid,digest,check}){
  const ua=request.headers.get('user-agent')||'';
  // CUBOT is a phone brand. Still check the rest of the UA for automation.
  if(!ua||bot.test(ua.replace(/\bcubot\b/ig,''))||request.cf?.botManagement?.verifiedBot)return 'bot';
  if(/prefetch|prerender/i.test(['purpose','sec-purpose','x-purpose'].map(k=>request.headers.get(k)).join(' ')))return 'prefetch';
  if(!await allowed(request,now,digest))return 'limit';
  let input;
  try{input=JSON.parse(await shortBody(request));}catch{return 'invalid';}
  const {page,visitor,event,source}=input??{};
  if(typeof page!=='string'||page.length>98||!sources.has(source)||
    typeof visitor!=='string'||typeof event!=='string'||!uuid.test(visitor)||!uuid.test(event))return 'invalid';
  const isArticle=article.test(page);
  if(!isArticle&&!/^\/(?:(?:about|archive|tags|search|rss)\/)?$/.test(page))return 'path';
  const catalog=isArticle?await titles(env,upstream,now):null;
  const verified=catalog?.data && Object.hasOwn(catalog.data,page);
  if(isArticle && !verified && !catalog.stale){
    if(!catalog.warned){
      console.warn({event:'stats_catalog_miss'});
      catalog.warned=true;
    }
    return 'catalog';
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
  if(verified)counters.push(['post',page]);
  const pending=isArticle&&!verified;
  const hash=pending?await digest('post:'+page):null;
  const waitFloor=dateAt(now-6*DAY);
  const written=await env.AUTH_DB.batch([
    stmt('DELETE FROM stats_gate WHERE ts<?',now-600),
    stmt('INSERT OR IGNORE INTO stats_gate(event,ticket,visitor,ts) SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM stats_gate WHERE visitor=? AND ts>?)<30',
      eventKey,ticket,id,now,id,now-60),
    stmt('INSERT OR IGNORE INTO stats_unique SELECT ?'+guard,id,...params),
    stmt('INSERT OR IGNORE INTO stats_days SELECT ?,?'+guard,day,id,...params),
    ...counters.map(([kind,label])=>stmt('INSERT INTO stats_counts SELECT ?,?,?,1'+guard+
      ' ON CONFLICT(kind,day,label) DO UPDATE SET n=n+1',day,kind,label,...params)),
    ...(pending?[stmt(`INSERT INTO stats_counts SELECT ?,'post_wait',?,1`+guard+
      ` AND (EXISTS(SELECT 1 FROM stats_counts WHERE kind='post_wait' AND day=? AND label=?)
      OR (SELECT COUNT(*) FROM stats_counts WHERE kind='post_wait' AND day=?)<512)
      ON CONFLICT(kind,day,label) DO UPDATE SET n=n+1`,day,hash,...params,day,hash,day)]:[]),
    stmt("DELETE FROM stats_counts WHERE kind='post_wait' AND day<?",waitFloor),
    stmt('DELETE FROM stats_days WHERE day<?',floor),
    ...['post','source','country','device'].map(kind=>stmt('DELETE FROM stats_counts WHERE kind=? AND day<?',kind,floor))
  ]);
  if(catalog && !catalog.stale && !catalog.recovered){
    catalog.recovered=true;
    try{await recover(env,catalog.data,digest,waitFloor);}
    catch{console.warn({event:'stats_recovery_failed'});}
  }
  if(written[1].meta?.changes===0 || written[1].changes===0){
    if(check && await stmt('SELECT 1 FROM stats_gate WHERE event=? AND visitor=?',eventKey,id).first())return 'duplicate';
    return 'limit';
  }
  return verified?'article':pending?'pending':'page';
}

export async function report({env,upstream,now,url,json,digest}){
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
  const waitFloor=dateAt(now-6*DAY);
  const waiting=()=>stmt("SELECT COALESCE(SUM(n),0) n FROM stats_counts WHERE kind='post_wait' AND day BETWEEN ? AND ?",start<waitFloor?waitFloor:start,end).first();
  let pending=(await waiting()).n;
  if(pending){
    const catalog=await titles(env,upstream,now);
    if(!catalog.stale){
      try{await recover(env,catalog.data,digest,waitFloor);pending=(await waiting()).n;}
      catch{console.warn({event:'stats_recovery_failed'});}
    }
  }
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
    for(const row of posts)row.title=catalog.data?.[row.label]||row.label;
  }
  return json({today,floor,start,end,current:current.results[0],total,pending,
    range:{uv:range.results[0].uv,pv:points.reduce((sum,p)=>sum+p.pv,0)},points,posts,source,device,country});
}
