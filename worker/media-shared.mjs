export const mediaOrigin='https://api.liulujia.com';
export const publicPrefix=mediaOrigin+'/media/';
export const publicPrefixes=[publicPrefix,'https://blog-api.liulujia.workers.dev/media/'];
export const fileLimit=10*1024*1024;
export const formats={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','application/pdf':'pdf','application/zip':'zip','text/plain':'txt'};
export const keyPattern=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.(?:jpg|png|webp|gif|pdf|zip|txt)$/;
export function canonicalMediaUrl(url){
  if(typeof url!=='string')return url;
  const prefix=publicPrefixes.find(prefix=>url.startsWith(prefix));
  return prefix && keyPattern.test(url.slice(prefix.length))?publicPrefix+url.slice(prefix.length):url;
}
export function privatePreview(url){
  const prefix=publicPrefixes.find(prefix=>url.startsWith(prefix));
  if(!prefix)return url;
  const key=url.slice(prefix.length);
  // Relative URL keeps private reads on the authenticated editor origin.
  return keyPattern.test(key)?'/v2/editor/media/file/'+key:url;
}
