import {getPosts,postUrl} from '../lib/content';
import about from '../site-content/about.md?raw';
import welcome from '../site-content/welcome.md?raw';
import {publicPrefixes,keyPattern} from '../../worker/media-shared.mjs';

// Only Markdown included in this public build can authorize public media reads.
export async function GET(){
  const references: Record<string,string[]>={};
  function collect(path:string, source:string){
    for(const prefix of publicPrefixes)for(const part of source.split(prefix).slice(1)){
      const key=part.match(/^[a-z0-9.-]+/i)?.[0] ?? '';
      if(!keyPattern.test(key))continue;
      const links=references[key] ??= [];
      if(!links.includes(path))links.push(path);
    }
  }
  for(const post of await getPosts())collect(postUrl(post),post.body ?? '');
  collect('/about/',about);
  collect('/',welcome);
  return Response.json({version:1,references});
}
