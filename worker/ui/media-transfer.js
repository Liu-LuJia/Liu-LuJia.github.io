import {formats} from '../media-shared.mjs';

const imageType=/^image\/(?:png|jpe?g|gif|webp)$/i;
const maxSource=32*1024*1024;
const missing='浏览器没有提供可读取的图片。请在微信中打开原图并复制图片，或另存后从「附件 → 文件」选择。';

function imageFile(blob,type){
  const mime=type.toLowerCase().replace('image/jpg','image/jpeg');
  return new File([blob],'图片.'+formats[mime],{type:mime});
}
function embeddedImage(src){
  const header=/^data:(image\/(?:png|jpe?g|gif|webp));base64,/i.exec(src);
  if(!header)return null;
  if(src.length-header[0].length>Math.ceil(maxSource/3)*4)throw Error('原图超过 32 MiB，请先缩小后再上传。');
  try{
    const bytes=Uint8Array.from(atob(src.slice(header[0].length)),c=>c.charCodeAt(0));
    if(bytes.length)return imageFile(bytes,header[1]);
  }catch{/* Invalid or incomplete clipboard data. */}
  return null;
}
function htmlImages(html){
  if(!/<img[\s/>]/i.test(html))return [];
  // A detached template is inert. Never mount clipboard HTML or fetch its URLs.
  const template=document.createElement('template');
  template.innerHTML=html;
  return Array.from(template.content.querySelectorAll('img[src]'),img=>img.getAttribute('src'));
}
async function readClipboardImages(){
  const files=[];
  let items;
  try{items=await navigator.clipboard.read();}catch{throw Error(missing);}
  for(const item of items){
    const type=item.types.find(t=>imageType.test(t));
    if(type){
      const blob=await item.getType(type);
      if(blob.size){files.push(imageFile(blob,type));continue;}
    }
    if(item.types.includes('text/html')){
      const html=await item.getType('text/html');
      if(html.size<=maxSource*1.4)files.push(...htmlImages(await html.text()).map(embeddedImage).filter(Boolean));
    }
  }
  return files;
}

// Snapshot DataTransfer synchronously while its data store is readable. Return null
// for ordinary text so the textarea retains its native paste/drop and undo behavior.
export function transferReader(event){
  const transfer=event.clipboardData || event.dataTransfer;
  if(!transfer)return null;
  const items=Array.from(transfer.items || []);
  let files=Array.from(transfer.files || []).filter(f=>f.size);
  if(!files.length)files=items.filter(i=>i.kind==='file').map(i=>i.getAsFile()).filter(f=>f?.size);
  if(files.length)return ()=>files;
  const src=htmlImages(transfer.getData('text/html'));
  const text=transfer.getData('text/plain').trim();
  if(/^data:image\//i.test(text))src.push(text);
  const types=Array.from(transfer.types || []);
  const path=transfer.getData('text/uri-list') || text;
  const localImage=/^(?:file:|[a-z]:[\\/]|\\\\)[^\r\n]*\.(?:png|jpe?g|gif|webp|bmp|heic)$/i.test(path);
  const mediaHint=src.length || localImage || /^\[(?:图片|image)\]$/i.test(text) ||
    items.some(i=>i.kind==='file') || types.some(t=>/^(?:Files$|image\/)|wechat|filegroupdescriptor|rich.?edit/i.test(t));
  if(!mediaHint && (text || types.includes('text/html') || types.includes('text/plain')))return null;
  return async()=>{
    const embedded=src.map(embeddedImage).filter(Boolean);
    if(embedded.length)return embedded;
    if(event.type==='paste' && event.isTrusted && navigator.clipboard?.read){
      const viaClipboard=await readClipboardImages();
      if(viaClipboard.length)return viaClipboard;
    }
    throw Error(missing);
  };
}
