export const mediaOrigin='https://blog-api.liulujia.workers.dev';
export const publicPrefix=mediaOrigin+'/media/';
export const fileLimit=10*1024*1024;
export const formats={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','application/pdf':'pdf','application/zip':'zip','text/plain':'txt'};
export const keyPattern=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.(?:jpg|png|webp|gif|pdf|zip|txt)$/;
export function privatePreview(url){
  if(!url.startsWith(publicPrefix))return url;
  const key=url.slice(publicPrefix.length);
  return keyPattern.test(key)?mediaOrigin+'/v2/editor/media/file/'+key:url;
}
