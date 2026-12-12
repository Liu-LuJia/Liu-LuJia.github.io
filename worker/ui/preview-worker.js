import { unified } from 'unified';
import parse from 'remark-parse';
import math from 'remark-math';
import gfm from 'remark-gfm';
import {markdownBreaks} from '../markdown-breaks.mjs';
import toHtml from 'remark-rehype';
import katex from 'rehype-katex';
import serialize from 'rehype-stringify';

import {privatePreview} from '../media-shared.mjs';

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
          if (typeof value==='string' && url.protocol==='https:') node.properties[key]=privatePreview(url.href);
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
const renderer=unified().use(parse).use(gfm).use(math).use(markdownBreaks).use(toHtml).use(safeUrls)
  .use(katex,{output:'mathml',trust:false,maxExpand:500,throwOnError:false}).use(serialize);

import { wordCount } from '../editor-pages.mjs';
self.onmessage = ({data}) => {
  try {
    self.postMessage({id:data.id, html:String(renderer.processSync(data.body)), count:wordCount(data.body)});
  } catch {
    self.postMessage({id:data.id, error:true, count:wordCount(data.body)});
  }
};
