import { rolldown } from 'rolldown';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

async function bundle(input,format,plugins=[]) {
  const build=await rolldown({input,platform:'browser',resolve:input.endsWith('preview-worker.js')?{conditionNames:['worker','import','default']}:undefined,plugins,transform:{define:{'process.env.NODE_ENV':'"production"'}}});
  try {
    const {output}=await build.generate({format,minify:true,codeSplitting:false});
    if(output.length!==1 || output[0].type!=='chunk')throw Error('Expected a standalone Worker asset');
    return output[0].code;
  } finally {await build.close();}
}
const [js, preview]=await Promise.all(['editor','preview-worker'].map(name=>bundle('worker/ui/'+name+'.js','iife')));
const [html,css]=await Promise.all(['html','css'].map(ext=>readFile('worker/ui/editor.'+ext,'utf8')));
const statsHtml=await readFile('worker/ui/stats.html','utf8');
const statsJs=await bundle('worker/ui/stats.js','iife');
// Installation requests may arrive without the author cookie. Only bundle public icons.
const icons={};
for(const name of ['lujia-192.png','lujia-512.png','lujia-maskable-512.png','apple-touch-icon.png']){
  icons['/v2/icons/'+name]=(await readFile('public/icons/'+name)).toString('base64');
}
const assets=JSON.stringify({js,preview,html,css,statsHtml,statsJs,icons});
const entry='virtual:complete-worker';
const plugin={name:'embedded-editor',resolveId(id){if(id===entry)return '\0'+entry;},
  load(id){if(id==='\0'+entry)return 'import {createWorker} from '+JSON.stringify(resolve('worker/index.mjs').replaceAll('\\','/'))+';export default createWorker('+assets+');';}};
const code=await bundle(entry,'es',[plugin]);
await mkdir('public/downloads',{recursive:true});
await writeFile('public/downloads/blog-worker.mjs',code);
console.log('Standalone Cloudflare Worker built ('+Buffer.byteLength(code)+' bytes).');
