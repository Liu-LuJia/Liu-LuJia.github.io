import {setupManager} from './manager.js';
import {setupMobileViewport} from './mobile-viewport.js';
import {setupMedia} from './media.js';
import { markdownHistory } from './history.js';
import { articleLimitLabel } from '../editor-limits.mjs';
import { pages } from '../editor-pages.mjs';

const el=id=>document.getElementById(id);
const systemTheme=matchMedia('(prefers-color-scheme: dark)');
let themeChoice;
try {themeChoice=localStorage.getItem('editor-theme');} catch {}
function applyTheme(){
  const dark=themeChoice==='dark' || (themeChoice!=='light' && systemTheme.matches);
  document.documentElement.dataset.theme=dark?'dark':'light';
  document.querySelector('meta[name="theme-color"]').content=dark?'#242424':'#f5f5f5';
  const label=dark?'切换浅色模式':'切换深色模式';
  el('theme').title=label;el('theme').setAttribute('aria-label',label);
}
applyTheme();
el('theme').onclick=()=>{
  themeChoice=document.documentElement.dataset.theme==='dark'?'light':'dark';
  try {localStorage.setItem('editor-theme',themeChoice);} catch {}
  applyTheme();
};
systemTheme.addEventListener('change',applyTheme);
const today=()=>new Date().toLocaleDateString('sv-SE');
const fresh=()=>({title:'',description:'',category:'随笔',date:today(),tags:[],body:''});
let csrf='', configured=false, doc=null, stored=null, published=null, busy=false, saving=false, conflicted=false;
let pending=Promise.resolve(), saveTimer, previewTimer;
const reasons={draft_conflict:'草稿已在其他窗口变更或正在发布。请复制当前修改，再重新打开文章。',repository_conflict:'仓库文件版本已变更。私有草稿仍可读取；请核对仓库版本后再操作。',unauthorized:'会话已到期。请重新登录后回到此页保存。',origin:'请求来源验证失败。',csrf:'会话已变更。请重新登录后回到此页保存。',app_not_configured:'GitHub App 尚未配置，可以继续写私有草稿。',app_installation:'GitHub App 安装或权限配置有误。',required_fields:'发布需要填写标题、摘要、分类和正文。',invalid_date:'请输入有效日期，且不能晚于今天。',invalid_slug:'文章路径仅支持小写英文字母、数字和单个连字符。',invalid_tags:'请检查标签长度和数量。',not_found:'未找到这篇文章。'};
function notice(text){el('notice').textContent=text;}
reasons.too_large='文章连同属性超过 '+articleLimitLabel+' 上限。请缩短正文，或将内嵌图片改为链接。';
function status(message,error=false){
  el('save-state').textContent=message;
  el('save-state').toggleAttribute('data-error',error);
}
Object.assign(reasons,{pending_rename:'包含等待改路径的文章，请先单独处理路径。',batch_uncertain:'提交结果未确认，请核对仓库和草稿后再操作。',repository_unavailable:'暂时无法读取或更新仓库，请核对仓库后重试。'});
reasons.invalid_taxonomy='分类和标签需要作为页面路径，请移除斜线、问号等路径特殊字符。';
reasons.page_fields_required='发布页面需要填写标题和正文。';
Object.assign(reasons,{media_used:'其他文章或草稿仍在引用这个文件。',media_type:'文件内容与支持的格式不符。',media_size:'上传文件不能超过 10 MiB。',media_config:'请先配置私有 R2 存储桶。',media_index:'暂时无法核对已上线的文件引用，请稍后再试。'});
async function api(path,data) {
  if(data!==undefined && !el('reauth').hidden){
    const caps=await api('capabilities');
    csrf=caps.csrf;configured=caps.canPublish;el('reauth').hidden=true;
  }
  const init={credentials:'same-origin',cache:'no-store',redirect:'error'};
  if(data!==undefined && !(data instanceof File)) Object.assign(init,{method:'POST',headers:{'Content-Type':'application/json','X-Blog-CSRF':csrf},body:JSON.stringify(data)});
  if(data instanceof File){init.method='POST';init.body=data;init.headers={'Content-Type':data.type,'X-Blog-CSRF':csrf,'X-File-Name':encodeURIComponent(data.name)};}
  const response=await fetch('/v2/editor/'+path,init);
  const payload=await response.json();
  if(!response.ok){
    if(response.status===401 || payload.error==='csrf')el('reauth').hidden=false;
    const error=new Error((reasons[payload.error] ?? '操作失败，请稍后重试。')+(payload.id?' · '+payload.id:''));
    error.kind=payload.error; throw error;
  }
  return payload;
}
let deploymentTimer, trackedCommit;
function trackDeployment(sha){
  clearTimeout(deploymentTimer);
  trackedCommit=sha;
  const output=el('deployment');
  output.hidden=false;output.textContent='已提交到仓库';
  if(!/^[a-f0-9]{40}$/.test(sha || ''))return;
  try{sessionStorage.setItem('publication-commit',sha);}catch{}
  const labels={submitted:'已提交，等待部署',deploying:'部署中',live:'已上线',failed:'部署失败，请查看部署记录'};
  async function poll(){
    if(sha!==trackedCommit)return;
    if(!document.hidden){
      try{
        const {state}=await api('deployment/'+sha);
        if(sha!==trackedCommit)return;
        output.textContent=labels[state];
        if(state==='live' || state==='failed')return;
      }catch{
        if(sha!==trackedCommit)return;
        output.textContent='已提交，暂时无法查询部署状态';
        if(!el('reauth').hidden)return;
      }
    }
    deploymentTimer=setTimeout(poll,30000);
  }
  deploymentTimer=setTimeout(poll,4000);
}
try{const sha=sessionStorage.getItem('publication-commit');if(sha)trackDeployment(sha);}catch{}
function readFields(){
  if(pages.has(doc?.slug))return {title:el('title').value,description:el('description').value,eyebrow:el('eyebrow').value,note:el('note').value,body:el('body').value};
  return {title:el('title').value,description:el('description').value,date:el('date').value,
  category:el('category').value,tags:el('tags').value.split(/[,，]/).map(t=>t.trim()).filter(Boolean),body:el('body').value};}
function matches(a,b){
  if(!b)return false;
  if(pages.has(doc?.slug))return a.title===b.title && a.description===b.description && a.body===b.body && a.eyebrow===b.eyebrow && a.note===b.note;
  return a.body===b.body && a.title===b.title && a.description===b.description && a.date===b.date &&
    a.category===b.category && a.tags.length===b.tags.length && a.tags.every((t,i)=>t===b.tags[i]);
}
reasons.slug_taken='目标路径已被占用，请修改路径后重试。';
function dirty(fields=readFields()){return !!doc && (el('slug').value.trim()!==doc.target || !matches(fields,stored));}
const history=markdownHistory(el('body'),edited);
const resetMedia=setupMedia({el,api,upload:file=>api('media',file),action,history,edited});
const narrow = matchMedia('(max-width:760px)');
let previewWorker, rendering, renderedBody, renderedCount, nextPreview = 0;
function previewVisible(){
  return doc && (!narrow.matches || el('panes').classList.contains('show-preview'));
}
function previewHeader(){
  el('preview-title').textContent=el('title').value || '未命名';
  const date=pages.has(doc?.slug)?'':el('date').value.slice(0,10);
  el('preview-meta').textContent=[date, renderedCount==null?'':renderedCount.toLocaleString('zh-CN')+' 字'].filter(Boolean).join(' · ');
}
function updatePreview(html){
  const target=el('preview'), template=document.createElement('template');
  template.innerHTML=html;
  let first=target.firstChild, last=target.lastChild;
  const fragment=template.content;
  while(first && fragment.firstChild && first.isEqualNode(fragment.firstChild)){
    fragment.firstChild.remove();first=first.nextSibling;
  }
  if(!first){target.append(fragment);return;}
  while(last && last!==first && fragment.lastChild && last.isEqualNode(fragment.lastChild)){
    fragment.lastChild.remove();last=last.previousSibling;
  }
  const range=document.createRange();
  range.setStartBefore(first);range.setEndAfter(last);range.deleteContents();range.insertNode(fragment);
}
function renderPreview(){
  if(!previewVisible())return;
  previewHeader();
  const body=el('body').value;
  if(rendering || body===renderedBody)return;
  const job={id:++nextPreview,body,doc};
  if(!body){el('preview').replaceChildren();renderedBody='';renderedCount=0;previewHeader();return;}
  function failed(){
    previewWorker?.terminate();previewWorker=undefined;rendering=undefined;
    if(previewVisible())el('preview').textContent='暂时无法渲染此段 Markdown。';
  }
  try{
    if(!previewWorker){
      previewWorker=new Worker('/v2/preview-worker.js');
      previewWorker.onerror=failed;
      previewWorker.onmessage=({data})=>{
        const done=rendering;rendering=undefined;
        if(!done || data.id!==done.id || !previewVisible())return;
        if(done.doc!==doc || done.body!==el('body').value){renderPreview();return;}
        if(data.error){failed();return;}
        updatePreview(data.html);renderedBody=done.body;renderedCount=data.count;previewHeader();
      };
    }
    rendering=job;previewWorker.postMessage({id:job.id,body});
  }catch{failed();}
}
narrow.addEventListener('change',renderPreview);
function mode(preview){
  el('panes').classList.toggle('show-preview',preview);
  el('edit-tab').setAttribute('aria-pressed',String(!preview));el('preview-tab').setAttribute('aria-pressed',String(preview));
}
function controls(){
  el('library').inert=busy || !csrf;
  el('fields').disabled=busy;el('body').disabled=busy;
  el('slug').disabled=busy;
  for(const id of ['save','discard','delete','publish','back','new','about','welcome']) el(id).disabled=busy;
  updateSaveButtons(readFields());
  el('delete').hidden=!doc?.baseSha || pages.has(doc.slug);el('discard').hidden=!doc?.revision;
  history.updateButtons();
}
function updateSaveButtons(fields){
  const unsaved=dirty(fields);
  const unchanged=matches(fields,published) && el('slug').value.trim()===doc?.slug;
  el('publish').disabled=busy || !configured || conflicted || unchanged || (!doc?.revision && !unsaved);
  el('save').disabled=busy || saving || conflicted || !unsaved;
  return unsaved;
}
const icons={discard:'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7m4-7v7',publish:'M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5'};
function listAction(li,op,item,label){
  const b=document.createElement('button');b.type='button';b.className='square';
  b.title=label;b.setAttribute('aria-label',label+'：'+(item.title||item.slug));
  b.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[op==='publish'?'publish':'discard']+'"/></svg>';
  b.disabled=op==='publish' && !configured;
  b.onclick=()=>action(async()=>{
    const retain=op==='delete' && item.revision?' 对应的私有草稿会保留。':'';
    const move=op==='publish' && item.baseSha && item.target?'\n路径将从 '+item.slug+' 改为 '+item.target+'，旧链接将失效。':'';
    if(!confirm('确认'+label+'「'+(item.title||item.slug)+'」？'+retain+move))return;
    const result=await api(op+'/'+item.slug,{revision:item.revision,baseSha:item.baseSha,confirm:item.slug,keepDraft:op==='delete'});
    if(op!=='discard')trackDeployment(result.commitSha);
    notice(op==='publish'?'已提交到仓库':op==='delete'?'删除已提交到仓库':'私有草稿已删除');
    await library();
  });
  li.append(b);
}
let listVersion=0, postsReadAt=0;
// Only references to the rows already displayed in this tab. Never store draft bodies.
const postRows=new Map();
// Public rows are a read-only head start. Opening one always reads the live document.
for(const button of el('posts').querySelectorAll('[data-public-post]')){
  button.onclick=()=>action(()=>openDoc(button.dataset.publicPost));
}
async function list(id,offset=0,version=listVersion){
  let {items,next}=id==='posts' && !configured?{items:[],next:null}:await api(id+'?offset='+offset);
  if(version!==listVersion)return;
  const ul=el(id);
  if(id==='posts'){
    // Reconcile once, keeping all published rows visible across GitHub pages.
    while(next!=null){
      const page=await api('posts?offset='+next);
      if(version!==listVersion)return;
      items.push(...page.items);
      next=page.next;
    }
    if(new Set(items.map(item=>item.slug)).size!==items.length)throw Error('仓库内容已变动，请重试。');
    postRows.clear();postsReadAt=Date.now();
    ul.removeAttribute('aria-busy');
  }
  if(!offset)ul.replaceChildren();
  if(!items.length && !offset){const li=document.createElement('li');li.textContent='暂无';ul.append(li);}
  for(const item of items){
    if(id==='posts')postRows.set(item.slug,item);
    const li=document.createElement('li'),b=document.createElement('button');
    b.className='open-item';b.textContent=item.title || item.slug;b.onclick=()=>action(()=>openDoc(item.slug));li.append(b);
    const meta=document.createElement('small');
    const date=item.date?.slice(0,10) || (item.modified?new Date(item.modified).toLocaleDateString('sv-SE'):'');
    meta.textContent=[date,Number.isInteger(item.count)?item.count.toLocaleString('zh-CN')+' 字':''].filter(Boolean).join(' · ');
    b.append(meta);
    if(id==='drafts')listAction(li,'publish',item,'发布草稿');
    listAction(li,id==='drafts'?'discard':'delete',item,id==='drafts'?'删除私有草稿':'删除仓库文章');
    ul.append(li);
  }
  const more=el('more-'+id);
  more.textContent=id==='posts'?'显示更多文章':'显示更多草稿';
  more.hidden=next==null;more.onclick=()=>action(()=>list(id,next));
}
const manager=setupManager({el,api,action,notice,openDoc,library,trackDeployment});
let lastStats=0;
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden && !el('library').hidden){
    lastStats=0;
    void refreshStats();
  }
});
async function refreshStats(){
  if(Date.now()-lastStats<30000)return;
  lastStats=Date.now();
  const target=el('visit-numbers');
  try{
    const {uv,pv}=await api('stats?summary=1');
    target.textContent='今日访客 '+uv.toLocaleString('zh-CN')+'　浏览量 '+pv.toLocaleString('zh-CN');
  }catch{target.textContent='今日统计暂不可用';}
}
function library({returning=false}={}){
  void refreshStats();
  manager.reset();
  el('manage-tools').hidden=!configured;
  const version=++listVersion;
  const keepPosts=returning && !conflicted && postsReadAt>0;
  if(keepPosts && postRows.has(doc.slug))postRows.get(doc.slug).revision=doc.revision;
  clearTimeout(saveTimer);doc=null;stored=published=null;conflicted=false;
  el('workspace').hidden=true;el('library').hidden=false;
  // Never lock the whole library behind GitHub. Refresh drafts independently.
  for(const id of ['drafts','posts']){
    const retain=id==='posts' && keepPosts;
    if(retain && Date.now()-postsReadAt<30000)continue;
    const ul=el(id),more=el('more-'+id);
    more.hidden=true;
    const preview=id==='posts' && configured && (version===1 || returning) && ul.querySelector('[data-public-post]');
    if(preview){
      ul.querySelector('[data-list-error]')?.remove();
      ul.setAttribute('aria-busy','true');
    }else if(!retain){
      if(id==='posts'){postRows.clear();postsReadAt=0;}
      const loading=document.createElement('li');loading.textContent='正在读取…';
      ul.replaceChildren(loading);
    }
    void list(id,0,version).catch(e=>{
      if(version!==listVersion)return;
      if(id==='posts'){postRows.clear();postsReadAt=0;}
      const message=document.createElement('li');
      message.textContent='读取失败：'+e.message;
      if(id==='posts' && ul.querySelector('[data-public-post]')){
        ul.removeAttribute('aria-busy');
        message.dataset.listError='';
        message.textContent='当前仅显示已上线文章。'+message.textContent;
        ul.prepend(message);
      }else ul.replaceChildren(message);
      more.textContent='重试';more.hidden=false;more.onclick=()=>action(()=>list(id));
    });
  }
}
function display(slug,data) {
  clearTimeout(saveTimer);conflicted=false;doc={slug,revision:data.revision,baseSha:data.baseSha};
  doc.target=data.target || slug;
  el('slug').value=doc.target;
  const page=pages.get(slug);
  resetMedia();el('fields').classList.toggle('page-fields',!!page);
  el('add-cell').hidden=slug!=='@welcome';
  el('preview-scroll').classList.toggle('welcome-preview',slug==='@welcome');
  for(const key of ['slug','date','category','tags'])el(key).parentElement.hidden=!!page;
  for(const key of ['eyebrow','note'])el(key).parentElement.hidden=!page;
  for(const [k,v] of Object.entries(data.fields)) if(['title','description','date','category','tags','body','eyebrow','note'].includes(k)) el(k).value=k==='tags'?v.join(', '):v;
  el('field-heading').textContent=page?'页面属性':'文章属性';
  el('doc-name').textContent=page?page.label:data.fields.title || '新文章';
  el('library').hidden=true;el('workspace').hidden=false;
  stored=readFields();published=data.baseSha && !data.revision ? stored : null;
  history.reset();status(data.revision?'草稿已保存 · 私有':data.baseSha?(page?'页面已发布':'文章已发布'):'新草稿');
  clearTimeout(previewTimer);renderedBody=renderedCount=undefined;el('preview').replaceChildren();
  mode(false);renderPreview();controls();notice('');
}
async function openDoc(id){display(id,await api('document/'+(pages.has(id)?id:encodeURIComponent(id))));}
async function save(){
  if(!doc || conflicted)return;
  const snapshot=readFields();
  if(!dirty(snapshot))return;
  const id=el('slug').value.trim();
  saving=true;controls();status('正在保存草稿…');
  try {
    if(!pages.has(doc.slug) && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id))throw new Error(reasons.invalid_slug);
    const source=doc.revision || doc.baseSha ? doc.slug : id;
    const result=await api('save/'+source,{baseSha:doc.baseSha,revision:doc.revision,fields:snapshot,newSlug:id!==source?id:undefined});
    if(!doc.baseSha)doc.slug=id;
    doc.target=id;doc.revision=result.revision;stored=snapshot;
    status(dirty()?'有待保存的修改':'草稿已保存 · 私有');
  }catch(e){
    if(e.kind==='draft_conflict' && doc.revision)conflicted=true;
    if(e.kind==='slug_taken' || (e.kind==='draft_conflict' && !doc.revision))e.message='路径已被占用，请换一个路径再保存。';
    status('草稿保存失败：'+e.message,true);throw e;
  }finally{saving=false;controls();}
}
function flush(){
  clearTimeout(saveTimer);
  pending=pending.catch(()=>{}).then(save);
  return pending;
}
function edited(){
  const unsaved=updateSaveButtons(readFields());clearTimeout(saveTimer);
  if(!conflicted){
    status(unsaved?'有待保存的修改':doc.revision?'草稿已保存 · 私有':doc.baseSha?(pages.has(doc.slug)?'页面已发布':'文章已发布'):'新草稿');
    if(unsaved)saveTimer=setTimeout(()=>flush().catch(()=>{}),900);
  }
  clearTimeout(previewTimer);
  if(previewVisible())previewTimer=setTimeout(renderPreview,300);
}
async function action(fn){
  if(busy)return;
  busy=true;controls();
  try{await fn();}catch(e){if(!doc || !el('save-state').hasAttribute('data-error'))notice(e.message);}
  finally{busy=false;controls();}
}
for(const id of ['title','slug','date','category','description','tags','body','eyebrow','note']) el(id).addEventListener('input',edited);
const formats=[['标题','## ','','小标题'],['粗体','**','**','文字'],['斜体','*','*','文字'],['列表','- ','','项目'],['引用','> ','','引用'],
  ['代码','\n```text\n','\n```\n','代码'],['公式','$','$','x^2'],['链接','[','](https://example.com)','链接文字'],['图片','![','](https://example.com/image.png)','图片说明']];
for(const [name,left,right,sample] of formats){
  const b=document.createElement('button');b.textContent=name;b.onclick=()=>{
    if(busy)return;
    const input=el('body'),start=input.selectionStart,end=input.selectionEnd;
    const content=input.value.slice(start,end)||sample;
    history.beforeEdit();input.setRangeText(left+content+right,start,end,'end');input.focus();
    input.setSelectionRange(start+left.length,start+left.length+content.length);history.capture();edited();
  };el('toolbar').append(b);
}
setupMobileViewport({workspace:el('workspace'),slot:el('editor-slot'),input:el('body'),narrow});
el('edit-tab').onclick=()=>{mode(false);el('body').focus();};el('preview-tab').onclick=()=>{mode(true);renderPreview();};
el('add-cell').onclick=()=>{
  if(busy || doc?.slug!=='@welcome')return;
  const input=el('body'), end=input.value.length;
  const prefix='\n\n---\n\n## ', title='新格子标题';
  history.beforeEdit();
  input.setRangeText(prefix+title+'\n\n在这里写内容。',end,end,'end');
  input.focus();
  input.setSelectionRange(end+prefix.length,end+prefix.length+title.length);
  history.capture();edited();
};
el('new').onclick=()=>display('post-'+crypto.randomUUID().slice(0,8),{revision:0,baseSha:null,fields:fresh()});
for(const [key] of pages)el(key.slice(1)).onclick=()=>action(()=>openDoc(key));
el('save').onclick=()=>action(flush);
el('back').onclick=()=>action(async()=>{
  if(conflicted && dirty()){if(!confirm('放弃此窗口未保存的修改并返回列表？'))return;}
  else await flush();
  library({returning:true});
});
for(const [id,label] of [['publish','发布到公开仓库'],['delete','从公开仓库删除文章及此草稿'],['discard','丢弃这份私有草稿']]){
  el(id).onclick=()=>action(async()=>{
    clearTimeout(saveTimer);await pending.catch(()=>{});
    const target=el('slug').value.trim();
    const change=id==='publish' && doc.baseSha && target!==doc.slug?'\n路径将从 '+doc.slug+' 改为 '+target+'，旧链接将失效。':'';
    if(!confirm('确认'+label+'「'+(el('title').value||el('slug').value)+'」？'+change)){
      if(dirty() && !conflicted) saveTimer=setTimeout(()=>flush().catch(()=>{}),900);
      return;
    }
    try {
      if(id==='publish'){
        await flush();
        if(conflicted)throw new Error(reasons.draft_conflict);
        status('正在发布…');
      }
      if(id!=='discard'){listVersion++;postsReadAt=0;}
      const result=await api(id+'/'+doc.slug,{revision:doc.revision,confirm:doc.slug,baseSha:doc.baseSha});
      if(id!=='discard')trackDeployment(result.commitSha);
      if(id==='publish'){
        if(result.slug){
          doc.slug=result.slug;
          const url=new URL(location.href);
          url.searchParams.set('post',doc.slug);
          window.history.replaceState(null,'',url);
        }
        doc.baseSha=result.baseSha;doc.revision=0;published=stored;
        const page=pages.get(doc.slug);
        el('doc-name').textContent=page?page.label:stored.title;
        notice('');status((page?'页面':'文章')+'已提交到仓库');return;
      }
      notice(id==='discard'?'私有草稿已丢弃。':'删除已提交到仓库');await library();
    }catch(e){
      status((id==='publish'?'发布失败：':'删除失败：')+e.message,true);
    }
  });
}
window.addEventListener('beforeunload',event=>{if(doc && dirty())event.preventDefault();});
window.addEventListener('pageshow',event=>{if(event.persisted && !(doc && dirty()))location.reload();});
action(async()=>{
  const id=new URLSearchParams(location.search).get('post');
  const capabilities=api('capabilities');
  if(!id){
    configured=document.body.hasAttribute('data-repository');
    library();
  }
  // The library remains inert until the authenticated capabilities check completes.
  const caps=await capabilities;
  csrf=caps.csrf;
  const changed=configured!==caps.canPublish;
  configured=caps.canPublish;
  notice(configured?'':'GitHub App 尚未配置，可保存私有草稿。');
  if(id)await openDoc(id);
  else if(changed)library();
});
