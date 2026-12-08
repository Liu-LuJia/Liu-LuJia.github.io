import {fileLimit,formats,publicPrefix} from '../media-shared.mjs';

async function prepareFile(file){
  if(file.size>32*1024*1024)throw Error('原文件超过 32 MiB，请先缩小后再上传。');
  if(['','application/octet-stream','application/x-zip-compressed'].includes(file.type)){
    const extension=file.name.split('.').pop().toLowerCase();
    const type=Object.keys(formats).find(t=>formats[t]===extension || (t==='image/jpeg' && extension==='jpeg'));
    if(type)file=new File([file],file.name,{type});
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
  const input=el('body'), panel=el('media-panel'), output=el('media-status');
  function message(value){output.textContent=value;output.hidden=!value;}
  function insert(item,start=input.selectionStart,end=input.selectionEnd){
    const label=item.name.replace(/[\x00-\x1f\x7f]/g,' ').replace(/[\\\[\]*_<>!~\x60&]/g,'\\$&');
    const markdown=(item.type.startsWith('image/')?'!':'')+'['+label+']('+publicPrefix+item.id+')';
    history.beforeEdit();
    input.setRangeText(markdown,start,end,'end');
    history.capture();edited();
  }
  async function files(fileList){
    const selected=Array.from(fileList);
    let start=input.selectionStart,end=input.selectionEnd;
    await action(async()=>{
      let count=0;
      for(const raw of selected){
        try{
          message('正在上传 '+raw.name+'…');
          const file=await prepareFile(raw);
          const item=await upload(file);
          insert(item,start,end);
          start=end=input.selectionEnd;
          count++;
        }catch(e){message((count?'已插入 '+count+' 个文件。':'')+'上传失败：'+e.message);return;}
      }
      message('已插入 '+count+' 个文件。');
    });
  }
  for(const [button,picker] of [['choose-files','file-picker'],['album','album-picker'],['camera','camera-picker']]){
    el(button).onclick=()=>el(picker).click();
    el(picker).onchange=event=>{const picked=Array.from(event.target.files);event.target.value='';if(picked.length)files(picked);};
  }
  input.addEventListener('paste',event=>{
    const items=event.clipboardData?.files;
    if(items?.length){event.preventDefault();files(items);}
  });
  input.addEventListener('dragover',event=>{if(event.dataTransfer.types.includes('Files'))event.preventDefault();});
  input.addEventListener('drop',event=>{
    if(event.dataTransfer.files.length){event.preventDefault();files(event.dataTransfer.files);}
  });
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
      row.append(button('插入',()=>{insert(item);message('已插入 '+item.name);}));
      const refs=()=>api('media/references/'+item.id);
      function describe(result){
        return [...result.published.map(p=>'已上线 '+p),...result.drafts.map(s=>'草稿 '+s),...(input.value.includes(publicPrefix+item.id)?['当前正文']:[])].join('、');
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
  el('media-list').onclick=()=>action(()=>list());
  return ()=>{panel.open=false;container.replaceChildren();more.hidden=true;message('');};
}
