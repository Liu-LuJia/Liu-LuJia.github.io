import { unified } from 'unified';
import parse from 'remark-parse';
import math from 'remark-math';
import gfm from 'remark-gfm';
import toHtml from 'remark-rehype';
import katex from 'rehype-katex';
import serialize from 'rehype-stringify';
import { markdownHistory } from './history.js';
import { articleLimitLabel } from '../editor-limits.mjs';
import { pages, wordCount } from '../editor-pages.mjs';

const blog='https://liu-lujia.github.io';
function safeUrls() {
  return tree=>{
    function visit(node) {
      if (node.tagName==='img' || node.tagName==='a') {
        const key=node.tagName==='img'?'src':'href';
        const value=node.properties[key];
        delete node.properties[key];
        try {
          const url=new URL(value,blog+'/');
          if (typeof value==='string' && url.protocol==='https:') node.properties[key]=url.href;
        } catch {}
        if (node.tagName==='img') node.properties.referrerPolicy='no-referrer';
        else {node.properties.target='_blank';node.properties.rel=['noopener','noreferrer'];}
      }
      node.children?.forEach(visit);
    }
    visit(tree);
  };
}
// Raw HTML is dropped before rendering. MathML uses the browser's own math fonts.
const renderer=unified().use(parse).use(gfm).use(math).use(toHtml).use(safeUrls)
  .use(katex,{output:'mathml',trust:false,maxExpand:500,throwOnError:false}).use(serialize);
const el=id=>document.getElementById(id);
const systemTheme=matchMedia('(prefers-color-scheme: dark)');
let themeChoice;
try {themeChoice=localStorage.getItem('editor-theme');} catch {}
function applyTheme(){
  const dark=themeChoice==='dark' || (themeChoice!=='light' && systemTheme.matches);
  document.documentElement.dataset.theme=dark?'dark':'light';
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
const reasons={draft_conflict:'草稿已在其他窗口变更或正在发布。请复制当前修改，再重新打开文章。',repository_conflict:'仓库文件版本已变更。私有草稿仍可读取；请核对仓库版本后再操作。',unauthorized:'会话已到期。请保留此页，在另一标签页登录后重新打开草稿。',origin:'请求来源验证失败。',csrf:'会话已变更。请保留当前修改并刷新页面。',app_not_configured:'GitHub App 尚未配置，可以继续写私有草稿。',app_installation:'GitHub App 安装或权限配置有误。',required_fields:'发布需要填写标题、摘要、分类和正文。',invalid_date:'请输入有效日期，且不能晚于今天。',invalid_slug:'文章路径仅支持小写英文字母、数字和单个连字符。',invalid_tags:'请检查标签长度和数量。',not_found:'未找到这篇文章。'};
function notice(text){el('notice').textContent=text;}
reasons.too_large='文章连同属性超过 '+articleLimitLabel+' 上限。请缩短正文，或将内嵌图片改为链接。';
function status(message,error=false){
  el('save-state').textContent=message;
  el('save-state').toggleAttribute('data-error',error);
}
reasons.invalid_taxonomy='分类和标签需要作为页面路径，请移除斜线、问号等路径特殊字符。';
reasons.page_fields_required='发布页面需要填写标题和正文。';
async function api(path,data) {
  const init={credentials:'same-origin',cache:'no-store',redirect:'error'};
  if(data!==undefined) Object.assign(init,{method:'POST',headers:{'Content-Type':'application/json','X-Blog-CSRF':csrf},body:JSON.stringify(data)});
  const response=await fetch('/v2/editor/'+path,init);
  const payload=await response.json();
  if(!response.ok){
    const error=new Error((reasons[payload.error] ?? '操作失败，请稍后重试。')+(payload.id?' · '+payload.id:''));
    error.kind=payload.error; throw error;
  }
  return payload;
}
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
function dirty(fields=readFields()){return !!doc && (el('slug').value.trim()!==doc.slug || !matches(fields,stored));}
const history=markdownHistory(el('body'),edited);
function renderPreview(){
  const fields=readFields();
  el('preview-title').textContent=fields.title || '未命名';
  el('preview-meta').textContent=[fields.date?.slice(0,10),wordCount(fields.body).toLocaleString('zh-CN')+' 字'].filter(Boolean).join(' · ');
  try {el('preview').innerHTML=String(renderer.processSync(el('body').value));}
  catch {el('preview').textContent='暂时无法渲染此段 Markdown。';}
}
function mode(preview){
  el('panes').classList.toggle('show-preview',preview);
  el('edit-tab').setAttribute('aria-pressed',String(!preview));el('preview-tab').setAttribute('aria-pressed',String(preview));
}
function controls(){
  el('fields').disabled=busy;el('body').disabled=busy;
  el('slug').disabled=busy || saving || !!doc?.revision || !!doc?.baseSha;
  for(const id of ['save','discard','delete','publish','back','new','about','welcome']) el(id).disabled=busy;
  const fields=readFields(), unsaved=dirty(fields);
  el('publish').disabled=busy || !configured || conflicted || matches(fields,published) || (!doc?.revision && !unsaved);
  el('delete').hidden=!doc?.baseSha || pages.has(doc.slug);el('discard').hidden=!doc?.revision;
  el('save').disabled=busy || saving || conflicted || !unsaved;
  history.updateButtons();
}
const icons={discard:'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7m4-7v7',publish:'M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5'};
function listAction(li,op,item,label){
  const b=document.createElement('button');b.type='button';b.className='square';
  b.title=label;b.setAttribute('aria-label',label+'：'+(item.title||item.slug));
  b.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[op==='publish'?'publish':'discard']+'"/></svg>';
  b.disabled=op==='publish' && !configured;
  b.onclick=()=>action(async()=>{
    const retain=op==='delete' && item.revision?' 对应的私有草稿会保留。':'';
    if(!confirm('确认'+label+'「'+(item.title||item.slug)+'」？'+retain))return;
    await api(op+'/'+item.slug,{revision:item.revision,baseSha:item.baseSha,confirm:item.slug,keepDraft:op==='delete'});
    notice(op==='publish'?'已发布到仓库 · 等待 Pages 部署':op==='delete'?'文章已从仓库删除 · 等待 Pages 部署':'私有草稿已删除');
    await library();
  });
  li.append(b);
}
async function list(id,offset=0){
  const {items,next}=id==='posts' && !configured?{items:[],next:null}:await api(id+'?offset='+offset);
  const ul=el(id);if(!offset)ul.replaceChildren();
  if(!items.length && !offset){const li=document.createElement('li');li.textContent='暂无';ul.append(li);}
  for(const item of items){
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
  more.hidden=next==null;more.onclick=()=>action(()=>list(id,next));
}
async function library(){
  clearTimeout(saveTimer);doc=null;stored=published=null;conflicted=false;
  el('workspace').hidden=true;el('library').hidden=false;
  for(const id of ['drafts','posts']){
    el(id).replaceChildren();el('more-'+id).hidden=true;
    try{await list(id);}catch(e){notice(e.message);}
  }
}
function display(slug,data) {
  clearTimeout(saveTimer);conflicted=false;doc={slug,revision:data.revision,baseSha:data.baseSha};
  el('slug').value=slug;
  const page=pages.get(slug);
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
    const result=await api('save/'+id,{baseSha:doc.baseSha,revision:doc.revision,fields:snapshot});
    doc.slug=id;doc.revision=result.revision;stored=snapshot;
    status(dirty()?'有待保存的修改':'草稿已保存 · 私有');
  }catch(e){
    if(e.kind==='draft_conflict')conflicted=true;
    status('草稿保存失败：'+e.message,true);throw e;
  }finally{saving=false;controls();}
}
function flush(){
  clearTimeout(saveTimer);
  pending=pending.catch(()=>{}).then(save);
  return pending;
}
function edited(){
  controls();clearTimeout(saveTimer);
  if(!conflicted){
    status(dirty()?'有待保存的修改':doc.revision?'草稿已保存 · 私有':doc.baseSha?(pages.has(doc.slug)?'页面已发布':'文章已发布'):'新草稿');
    if(dirty())saveTimer=setTimeout(()=>flush().catch(()=>{}),900);
  }
  clearTimeout(previewTimer);
  if(!matchMedia('(max-width:760px)').matches || el('panes').classList.contains('show-preview'))previewTimer=setTimeout(renderPreview,300);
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
el('edit-tab').onclick=()=>mode(false);el('preview-tab').onclick=()=>{renderPreview();mode(true);};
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
  await library();
});
for(const [id,label] of [['publish','发布到公开仓库'],['delete','从公开仓库删除文章及此草稿'],['discard','丢弃这份私有草稿']]){
  el(id).onclick=()=>action(async()=>{
    clearTimeout(saveTimer);await pending.catch(()=>{});
    if(!confirm('确认'+label+'「'+(el('title').value||el('slug').value)+'」？')){
      if(dirty() && !conflicted) saveTimer=setTimeout(()=>flush().catch(()=>{}),900);
      return;
    }
    try {
      if(id==='publish'){
        await flush();
        if(conflicted)throw new Error(reasons.draft_conflict);
        status('正在发布…');
      }
      const result=await api(id+'/'+doc.slug,{revision:doc.revision,confirm:doc.slug,baseSha:doc.baseSha});
      if(id==='publish'){
        doc.baseSha=result.baseSha;doc.revision=0;published=stored;
        const page=pages.get(doc.slug);
        el('doc-name').textContent=page?page.label:stored.title;
        notice('');status((page?'页面':'文章')+'已发布到仓库 · 等待 Pages 部署');return;
      }
      notice(id==='discard'?'私有草稿已丢弃。':'文章已从仓库删除 · 等待 Pages 部署');await library();
    }catch(e){
      status((id==='publish'?'发布失败：':'删除失败：')+e.message,true);
    }
  });
}
window.addEventListener('beforeunload',event=>{if(doc && dirty())event.preventDefault();});
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
action(async()=>{
  const caps=await api('capabilities');csrf=caps.csrf;configured=caps.canPublish;
  notice(configured?'':'GitHub App 尚未配置，可保存私有草稿。');
  const id=new URLSearchParams(location.search).get('post');
  if(id)await openDoc(id);else await library();
});
