import {fileLimit,formats,publicPrefix,publicPrefixes} from '../media-shared.mjs';

import {transferReader} from './media-transfer.js';

async function prepareFile(file){
  if(file.size>32*1024*1024)throw Error('原文件超过 32 MiB，请先缩小后再上传。');
  if(['','application/octet-stream','application/x-zip-compressed'].includes(file.type)){
    const extension=file.name.split('.').pop().toLowerCase();
    const type=Object.keys(formats).find(t=>formats[t]===extension || (t==='image/jpeg' && extension==='jpeg'));
    if(type)file=new File([file],file.name,{type});
  }
  if(!Object.hasOwn(formats,file.type)){
    const bytes=new Uint8Array(await file.slice(0,16).arrayBuffer());
    const ascii=String.fromCharCode(...bytes);
    let type;
    if(bytes[0]===137 && ascii.slice(1,4)==='PNG')type='image/png';
    else if(bytes[0]===255 && bytes[1]===216 && bytes[2]===255)type='image/jpeg';
    else if(/^GIF8[79]a/.test(ascii))type='image/gif';
    else if(ascii.startsWith('RIFF') && ascii.slice(8,12)==='WEBP')type='image/webp';
    if(type)file=new File([file],file.name || '图片.'+formats[type],{type});
  }
  if(!Object.hasOwn(formats,file.type))throw Error('请选择 JPG、PNG、WebP、GIF、PDF、ZIP 或 UTF-8 文本。');
  // GIF and WebP may contain animation. Keep their original frames.
  if(file.size>800*1024 && ['image/jpeg','image/png'].includes(file.type) && typeof createImageBitmap==='function'){
    let image;
    try{
      image=await createImageBitmap(file);
      const scale=Math.min(1,2560/Math.max(image.width,image.height));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(image.width*scale));
      canvas.height=Math.max(1,Math.round(image.height*scale));
      canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',0.86));
      if(blob && blob.size<file.size && formats[blob.type])file=new File([blob],file.name.replace(/\.[^.]*$/,'')+'.'+formats[blob.type],{type:blob.type});
    }catch{/* Original file can still be uploaded within the server limit. */}
    finally{image?.close();}
  }
  if(file.size>fileLimit)throw Error('处理后的文件超过 10 MiB，请缩小图片或附件。');
  return file;
}
export function setupMedia({el,api,upload,action,history,edited}){
  const input=el('body'),trigger=el('attachments'),menu=el('media-menu'),library=el('media-library');
  const desktop=matchMedia('(min-width:761px) and (hover:hover) and (pointer:fine)');
  let closeTimer;
  function message(value){
    const output=el(library.open?'library-status':'media-status');
    output.textContent=value;output.hidden=!value;
  }
  function closeMenu(){
    clearTimeout(closeTimer);
    menu.close();trigger.setAttribute('aria-expanded','false');
  }
  function placeMenu(){
    const rect=trigger.getBoundingClientRect();
    menu.style.left=Math.max(4,Math.min(rect.left,innerWidth-menu.offsetWidth-4))+'px';
    menu.style.top=(rect.bottom+menu.offsetHeight>innerHeight && rect.top>menu.offsetHeight?rect.top-menu.offsetHeight:rect.bottom)+'px';
  }
  function openMenu(){
    clearTimeout(closeTimer);
    if(menu.open || input.disabled)return;
    if(desktop.matches){menu.setAttribute('open','');placeMenu();}
    else menu.showModal();
    trigger.setAttribute('aria-expanded','true');
  }
  trigger.onclick=()=>{openMenu();if(desktop.matches && menu.open)el('choose-files').focus();};
  for(const node of [trigger,menu]){
    node.addEventListener('pointerenter',e=>{
      clearTimeout(closeTimer);
      if(node===trigger && desktop.matches && e.pointerType==='mouse')openMenu();
    });
    node.addEventListener('pointerleave',()=>{
      if(desktop.matches)closeTimer=setTimeout(closeMenu,180);
    });
  }
  for(const dialog of [menu,library]){
    dialog.querySelector('[data-close]').onclick=()=>dialog.close();
    dialog.addEventListener('click',e=>{
      if(e.target!==dialog)return;
      const r=dialog.getBoundingClientRect();
      if(e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom)dialog.close();
    });
  }
  menu.addEventListener('close',()=>trigger.setAttribute('aria-expanded',String(menu.open)));
  document.addEventListener('pointerdown',e=>{
    if(menu.open && desktop.matches && !menu.contains(e.target) && e.target!==trigger)closeMenu();
  });
  document.addEventListener('keydown',e=>{if(e.key==='Escape' && desktop.matches && menu.open)closeMenu();});
  document.addEventListener('focusin',e=>{if(menu.open && desktop.matches && e.target!==trigger && !menu.contains(e.target))closeMenu();});
  window.addEventListener('scroll',()=>{if(menu.open && desktop.matches)placeMenu();},true);
  window.addEventListener('resize',()=>{if(menu.open && desktop.matches)placeMenu();});
  desktop.addEventListener('change',()=>{closeMenu();menu.style.left='';menu.style.top='';});
  function insert(item,start=input.selectionStart,end=input.selectionEnd){
    const label=item.name.replace(/[\x00-\x1f\x7f]/g,' ').replace(/[\\\[\]*_<>!~\x60&]/g,'\\$&');
    const markdown=(item.type.startsWith('image/')?'!':'')+'['+label+']('+publicPrefix+item.id+')';
    history.beforeEdit();
    input.setRangeText(markdown,start,end,'end');
    history.capture();edited();
  }
  async function files(read){
    const resume=input===document.activeElement;
    let start=input.selectionStart,end=input.selectionEnd;
    await action(async()=>{
      let selected;
      try{selected=await read();}catch(e){message(e.message);return;}
      let count=0;
      for(const raw of selected){
        try{
          message('正在上传 '+raw.name+'…');
          const file=await prepareFile(raw);
          const item=await upload(file);
          insert(item,start,end);
          start=end=input.selectionEnd;
          count++;
        }catch(e){message((count?'已插入 '+count+' 个文件。':'')+'上传失败：'+(e.name==='NotReadableError'?'浏览器无法读取这个文件，请先另存到本机再选择。':e.message));return;}
      }
      message('已插入 '+count+' 个文件。');
    });
    if(resume && document.activeElement===document.body && !input.disabled)input.focus({preventScroll:true});
  }
  for(const [button,picker] of [['choose-files','file-picker'],['album','album-picker'],['camera','camera-picker']]){
    el(button).onclick=()=>{closeMenu();el(picker).click();};
    el(picker).onchange=event=>{const picked=Array.from(event.target.files);event.target.value='';if(picked.length)files(()=>picked);};
  }
  const pane=input.closest('.input-pane');
  function transfer(event){
    const read=transferReader(event);
    if(!read)return;
    event.preventDefault();
    if(input.disabled){message('请等待当前操作完成后再插入。');return;}
    files(read);
  }
  pane.addEventListener('paste',transfer);
  el('panes').addEventListener('dragover',event=>event.preventDefault());
  el('panes').addEventListener('drop',transfer);
  const container=el('media-items'),more=el('more-media');
  function button(text,fn){
    const b=document.createElement('button');b.type='button';b.textContent=text;
    b.onclick=()=>action(async()=>{try{await fn();}catch(e){message(e.message);}});
    return b;
  }
  async function list(offset=0){
    const {items,next}=await api('media?offset='+offset);
    if(!offset)container.replaceChildren();
    if(!items.length && !offset)message('文件库为空。');
    for(const item of items){
      const row=document.createElement('li'),link=document.createElement('a');
      link.href='/v2/editor/media/file/'+item.id;link.target='_blank';link.rel='noopener noreferrer';
      link.textContent=item.name;row.append(link);
      row.append(button('插入',()=>{insert(item);library.close();message('已插入 '+item.name);}));
      const refs=()=>api('media/references/'+item.id);
      function describe(result){
        return [...result.published.map(p=>'已上线 '+p),...result.drafts.map(s=>'草稿 '+s),...(publicPrefixes.some(prefix=>input.value.includes(prefix+item.id))?['当前正文']:[])].join('、');
      }
      row.append(button('引用',async()=>message(describe(await refs()) || '未发现引用。')));
      row.append(button('删除',async()=>{
        const used=describe(await refs());
        if(used){message('文件仍被引用：'+used);return;}
        if(!confirm('从文件库删除「'+item.name+'」？'))return;
        await api('media/remove/'+item.id,{});await list();message('已从文件库删除。');
      }));
      container.append(row);
    }
    more.hidden=next==null;more.onclick=()=>action(()=>list(next));
  }
  el('media-list').onclick=()=>action(async()=>{
    closeMenu();library.showModal();container.replaceChildren();more.hidden=true;message('正在读取文件…');
    try{await list();if(container.childElementCount)message('');}catch(e){message(e.message);}
  });
  return ()=>{closeMenu();library.close();container.replaceChildren();more.hidden=true;message('');};
}
