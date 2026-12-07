import { unified } from 'unified';
import parse from 'remark-parse';
import math from 'remark-math';
import gfm from 'remark-gfm';
import toHtml from 'remark-rehype';
import katex from 'rehype-katex';
import serialize from 'rehype-stringify';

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
const today=()=>new Date().toLocaleDateString('sv-SE');
const fresh=()=>({title:'',description:'',category:'随笔',date:today(),tags:[],body:''});
let csrf='', configured=false, doc=null, changed=0, saved=0, busy=false, conflicted=false;
let pending=Promise.resolve(), saveTimer, previewTimer;
const reasons={draft_conflict:'草稿已在其他窗口变更或正在发布。请复制当前修改，再重新打开文章。',repository_conflict:'仓库文件版本已变更。私有草稿仍可读取；请核对仓库版本后再操作。',unauthorized:'会话已到期。请保留此页，在另一标签页登录后重新打开草稿。',origin:'请求来源验证失败。',csrf:'会话已变更。请保留当前修改并刷新页面。',app_not_configured:'GitHub App 尚未配置，可以继续写私有草稿。',app_installation:'GitHub App 安装或权限配置有误。',required_fields:'发布需要填写标题、摘要、分类和正文。',invalid_date:'请输入有效日期，且不能晚于今天。',invalid_slug:'文章路径仅支持小写英文字母、数字和单个连字符。',invalid_tags:'请检查标签长度和数量。',too_large:'文章超过编辑器的 180 KB 上限。',not_found:'未找到这篇文章。'};
function notice(text){el('notice').textContent=text;}
reasons.invalid_taxonomy='分类和标签需要作为页面路径，请移除斜线、问号等路径特殊字符。';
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
function readFields(){return {title:el('title').value,description:el('description').value,date:el('date').value,
  category:el('category').value,tags:el('tags').value.split(/[,，]/).map(t=>t.trim()).filter(Boolean),body:el('body').value};}
function renderPreview(){
  try {el('preview').innerHTML=String(renderer.processSync(el('body').value));}
  catch {el('preview').textContent='暂时无法渲染此段 Markdown。';}
}
function mode(preview){
  el('panes').classList.toggle('show-preview',preview);
  el('edit-tab').setAttribute('aria-pressed',String(!preview));el('preview-tab').setAttribute('aria-pressed',String(preview));
}
function controls(){
  el('fields').disabled=busy;el('body').disabled=busy;
  el('slug').disabled=busy || !!doc?.revision || !!doc?.baseSha;
  for(const id of ['save','discard','delete','publish','back','new']) el(id).disabled=busy;
  el('publish').disabled=busy || !configured || conflicted;
  el('delete').hidden=!doc?.baseSha;el('discard').hidden=!doc?.revision;
  el('save').disabled=busy || conflicted;
}
function list(id,items,open){
  const ul=el(id);ul.replaceChildren();
  if(!items.length){const li=document.createElement('li');li.textContent='暂无';ul.append(li);}
  for(const item of items){
    const li=document.createElement('li'),b=document.createElement('button');
    b.textContent=item.title || item.slug;b.onclick=()=>action(()=>open(item.slug));li.append(b);
    if(item.modified){const s=document.createElement('small');s.textContent=' · '+new Date(item.modified).toLocaleString();li.append(s);}
    ul.append(li);
  }
}
async function library(){
  clearTimeout(saveTimer);doc=null;changed=saved=0;conflicted=false;
  el('workspace').hidden=true;el('library').hidden=false;
  list('drafts',(await api('drafts')).items,openDoc);
  try {list('posts',configured?(await api('posts')).items.map(slug=>({slug})):[],openDoc);}
  catch(e){list('posts',[],openDoc);notice(e.message);}
}
function display(slug,data) {
  clearTimeout(saveTimer);changed=saved=0;conflicted=false;doc={slug,revision:data.revision,baseSha:data.baseSha};
  el('slug').value=slug;
  for(const [k,v] of Object.entries(data.fields)) if(['title','description','date','category','tags','body'].includes(k)) el(k).value=k==='tags'?v.join(', '):v;
  el('doc-name').textContent=data.fields.title || '新文章';
  el('library').hidden=true;el('workspace').hidden=false;
  el('save-state').textContent=data.revision?'私有草稿已保存':data.baseSha?'已发布':'新草稿';
  mode(false);renderPreview();controls();notice('');
}
async function openDoc(id){display(id,await api('document/'+encodeURIComponent(id)));}
async function save(){
  if(!doc || saved===changed || conflicted) return;
  const id=el('slug').value.trim();
  if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) throw new Error(reasons.invalid_slug);
  const snapshot=changed;
  el('slug').disabled=true;el('save-state').textContent='正在保存…';
  try {
    const result=await api('save/'+id,{baseSha:doc.baseSha,revision:doc.revision,fields:readFields()});
    doc.slug=id;doc.revision=result.revision;saved=snapshot;
    el('save-state').textContent=saved===changed?'已自动保存 · 私有':'有待保存的修改';
  }catch(e){if(e.kind==='draft_conflict')conflicted=true;el('save-state').textContent='草稿未保存';throw e;}
  finally{controls();}
}
function flush(){
  clearTimeout(saveTimer);
  pending=pending.catch(()=>{}).then(save);
  return pending;
}
function edited(){
  changed++;el('save-state').textContent='有待保存的修改';clearTimeout(saveTimer);
  saveTimer=setTimeout(()=>flush().catch(e=>notice(e.message)),900);
  clearTimeout(previewTimer);previewTimer=setTimeout(renderPreview,150);
}
async function action(fn){
  if(busy)return;
  busy=true;controls();
  try{await fn();}catch(e){notice(e.message);}
  finally{busy=false;controls();}
}
for(const id of ['title','slug','date','category','description','tags','body']) el(id).addEventListener('input',edited);
const formats=[['标题','## ','','小标题'],['粗体','**','**','文字'],['斜体','*','*','文字'],['列表','- ','','项目'],['引用','> ','','引用'],
  ['代码','\n```text\n','\n```\n','代码'],['公式','$','$','x^2'],['链接','[','](https://example.com)','链接文字'],['图片','![','](https://example.com/image.png)','图片说明']];
for(const [name,left,right,sample] of formats){
  const b=document.createElement('button');b.textContent=name;b.onclick=()=>{
    if(busy)return;
    const input=el('body'),start=input.selectionStart,end=input.selectionEnd;
    const content=input.value.slice(start,end)||sample;
    input.setRangeText(left+content+right,start,end,'end');input.focus();
    input.setSelectionRange(start+left.length,start+left.length+content.length);edited();
  };el('toolbar').append(b);
}
el('edit-tab').onclick=()=>mode(false);el('preview-tab').onclick=()=>{renderPreview();mode(true);};
el('new').onclick=()=>display('post-'+crypto.randomUUID().slice(0,8),{revision:0,baseSha:null,fields:fresh()});
el('save').onclick=()=>action(async()=>{if(!doc.revision && !changed)changed++;await flush();});
el('back').onclick=()=>action(async()=>{
  if(conflicted && changed!==saved){if(!confirm('放弃此窗口未保存的修改并返回列表？'))return;}
  else await flush();
  await library();
});
for(const [id,label] of [['publish','发布到公开仓库'],['delete','从公开仓库删除文章及此草稿'],['discard','丢弃这份私有草稿']]){
  el(id).onclick=()=>action(async()=>{
    clearTimeout(saveTimer);await pending.catch(()=>{});
    if(!confirm('确认'+label+'「'+(el('title').value||el('slug').value)+'」？')){
      if(changed!==saved && !conflicted) saveTimer=setTimeout(()=>flush().catch(e=>notice(e.message)),900);
      return;
    }
    if(id==='publish'){if(!changed && !doc.revision)changed++;await flush();if(conflicted)throw new Error(reasons.draft_conflict);}
    await api(id+'/'+doc.slug,{revision:doc.revision,confirm:doc.slug,baseSha:doc.baseSha});
    notice(id==='discard'?'私有草稿已丢弃。':'GitHub 已提交，Pages 正在排队构建。');await library();
  });
}
window.addEventListener('beforeunload',event=>{if(doc && changed!==saved)event.preventDefault();});
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
action(async()=>{
  const caps=await api('capabilities');csrf=caps.csrf;configured=caps.canPublish;
  notice(configured?'':'GitHub App 尚未配置，可保存私有草稿。');
  const id=new URLSearchParams(location.search).get('post');
  if(id)await openDoc(id);else await library();
});
