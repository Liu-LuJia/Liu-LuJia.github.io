import { unified } from 'unified';
import parse from 'remark-parse';
import gfm from 'remark-gfm';
import math from 'remark-math';
import toHtml from 'remark-rehype';
import serialize from 'rehype-stringify';
import { markdownBreaks } from '../../worker/markdown-breaks.mjs';
import {mediaLinks} from './media-links.mjs';

function feedLinks(){
  return (tree,file)=>{
    function visit(node){
      if(node.tagName==='a' || node.tagName==='img'){
        const key=node.tagName==='img'?'src':'href';
        const raw=node.properties[key];
        delete node.properties[key];
        if(typeof raw==='string'){
          const url=URL.parse(raw,file.data.article);
          if(url && (['https:','http:'].includes(url.protocol) || (key==='href' && url.protocol==='mailto:'))){
            node.properties[key]=url.href;
          }
        }
      }
      node.children?.forEach(visit);
    }
    visit(tree);
  };
}
const renderer=unified().use(parse).use(gfm).use(math).use(markdownBreaks)
  .use(toHtml).use(feedLinks).use(mediaLinks).use(serialize);
export function feedContent(body,article){
  return String(renderer.processSync({value:body,data:{article}}));
}
