const el=id=>document.getElementById(id);
const fmt=n=>n.toLocaleString('zh-CN');
let dark=matchMedia('(prefers-color-scheme: dark)').matches;
try{const theme=localStorage.getItem('editor-theme');if(theme)dark=theme==='dark';}catch{}
function theme(){
  document.documentElement.dataset.theme=dark?'dark':'light';
  document.querySelector('meta[name="theme-color"]').content=dark?'#242424':'#f5f5f5';
}
theme();
el('switch').onclick=()=>{
  dark=!dark;theme();
  try{localStorage.setItem('editor-theme',document.documentElement.dataset.theme);}catch{}
};

const chart=el('trend'),cursor=el('cursor');
let points=[],selected=0,requestNumber=0;
function draw(){
  const width=chart.clientWidth;
  if(!width||!points.length)return;
  const h=182,l=42,r=width-12;
  chart.replaceChildren();
  function svg(tag,props,value){
    const n=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [attr,val] of Object.entries(props))n.setAttribute(attr,val);
    if(value!=null)n.textContent=value;
    chart.append(n);
  }
  const max=Math.max(4,Math.ceil(Math.max(...points.map(p=>p.pv))/4)*4);
  const x=i=>points.length===1?(l+r)/2:l+i*(r-l)/(points.length-1);
  const y=n=>h-(h-14)*n/max;
  const line=(x1,y1,x2,y2)=>svg('line',{x1,y1,x2,y2,stroke:'var(--line)'});
  for(let i=0;i<=4;i++){
    const n=i*max/4;
    line(l,y(n),r,y(n));
    svg('text',{x:l-6,y:y(n)+4,'text-anchor':'end'},n>=10000?+(n/10000).toFixed(1)+'万':fmt(n));
  }
  const ticks=Math.min(points.length,Math.max(2,Math.floor((r-l)/64)));
  for(let i=0;i<ticks;i++){
    const k=ticks===1?0:Math.round(i*(points.length-1)/(ticks-1));
    svg('text',{x:x(k),y:204,'text-anchor':ticks===1?'middle':i===0?'start':i===ticks-1?'end':'middle'},points[k].day.slice(5));
  }
  line(x(selected),10,x(selected),h);
  for(const key of ['pv','uv']){
    const stroke='var(--'+key+')';
    svg('polyline',{points:points.map((p,i)=>x(i)+','+y(p[key])).join(' '),fill:'none',stroke,'stroke-width':2,'stroke-linejoin':'round','stroke-dasharray':key==='uv'?'5 3':'none'});
    svg('circle',{cx:x(selected),cy:y(points[selected][key]),r:key==='uv'?3:5,fill:stroke});
  }
  const p=points[selected];
  el('point').textContent=p.day+' · UV '+fmt(p.uv)+' / PV '+fmt(p.pv);
  cursor.value=selected;
  cursor.setAttribute('aria-valuetext',el('point').textContent);
}
new ResizeObserver(draw).observe(chart);
cursor.oninput=()=>{selected=Number(cursor.value);draw();};
chart.onpointermove=chart.onpointerdown=e=>{
  if(!points.length)return;
  const i=Math.round((e.clientX-chart.getBoundingClientRect().left-42)*(points.length-1)/(chart.clientWidth-54));
  const next=Math.max(0,Math.min(points.length-1,i));
  if(next!==selected){selected=next;draw();}
};

function rank(key,list){
  const root=el(key+'-rank');
  root.replaceChildren();
  if(!list.length){
    const empty=document.createElement('li');
    empty.textContent=key==='posts'?'暂无文章浏览记录':'暂无数据';
    root.append(empty);
    return;
  }
  for(const item of list){
    const li=document.createElement('li');
    const text=document.createElement(key==='posts'?'a':'span');
    if(key==='posts')text.href='https://liu-lujia.github.io'+item.label;
    let name=item.title||item.label;
    if(key==='country'&&name!=='未知'){
      try{name=new Intl.DisplayNames(['zh-CN'],{type:'region'}).of(name)||name;}catch{}
    }
    text.textContent=name;
    const count=document.createElement('b');count.textContent=fmt(item.pv);
    li.append(text,count);root.append(li);
  }
}
const presets=[...document.querySelectorAll('[data-days]')];
async function load(days){
  const seq=++requestNumber;
  el('report').hidden=true;el('again').hidden=true;
  el('stats-status').textContent='正在读取…';
  const query=days?'?days='+days:'?start='+el('start').value+'&end='+el('end').value;
  try{
    const response=await fetch('/v2/editor/stats'+query,{cache:'no-store',redirect:'error'});
    if(seq!==requestNumber)return;
    if(response.status===401){el('again').hidden=false;throw Error('会话已过期。');}
    if(response.status===400)throw Error('请检查日期顺序，并选择最近 365 天以内的日期。');
    if(!response.ok)throw Error('统计暂不可用，请确认 D1 统计表已初始化。');
    const data=await response.json();
    if(seq!==requestNumber)return;
    for(const key of ['uv','pv']){
      el('today-'+key).textContent=fmt(data.current[key]);
      el('all-'+key).textContent=fmt(data.total[key]);
    }
    for(const id of ['start','end']){
      el(id).min=data.floor;el(id).max=data.today;el(id).value=data[id];
    }
    el('since').textContent=data.total.since?'首次有效访问 '+data.total.since+' · 累计数从该日起算。':'暂无有效访问。';
    points=data.points;
    const updated=' · 已刷新 '+new Date().toLocaleTimeString('zh-CN',{hour12:false,timeZone:'Asia/Shanghai'});
    if(!points.length){el('stats-status').textContent='所选日期暂无统计记录。'+updated;return;}
    el('stats-status').textContent=points[0].day+' 至 '+data.end+(data.start<points[0].day?' · 从首次有效访问开始':'')+updated;
    el('range').textContent='区间 UV '+fmt(data.range.uv)+' · PV '+fmt(data.range.pv);
    selected=points.length-1;cursor.max=selected;cursor.hidden=!selected;
    for(const key of ['posts','source','device','country'])rank(key,data[key]);
    if(data.pending){
      const note=document.createElement('li');
      note.textContent=fmt(data.pending)+' 次浏览待核对文章路径，已计入全站 PV';
      if(!data.posts.length)el('posts-rank').replaceChildren();
      el('posts-rank').append(note);
    }
    el('report').hidden=false;
    draw();
  }catch(error){
    if(seq===requestNumber)el('stats-status').textContent=error.message;
  }
}
function switchMode(button){
  for(const b of [...presets,el('custom')])b.setAttribute('aria-pressed',String(b===button));
  el('dates').hidden=button!==el('custom');
}
for(const b of presets)b.onclick=()=>{switchMode(b);load(Number(b.dataset.days));};
el('custom').onclick=()=>{
  requestNumber++;
  switchMode(el('custom'));
  el('report').hidden=true;el('stats-status').textContent='请选择日期并查询。';
};
el('dates').onsubmit=e=>{e.preventDefault();load(0);};
switchMode(presets[0]);load(7);
document.addEventListener('visibilitychange',()=>{
  // Don't submit or overwrite custom dates that the author is still editing.
  const preset=presets.find(b=>b.getAttribute('aria-pressed')==='true');
  if(!document.hidden && preset)load(Number(preset.dataset.days));
});
