import {canonicalMediaUrl} from '../../worker/media-shared.mjs';
export function mediaLinks(){
  return tree=>{
    function visit(node){
      if(node.tagName==='img' || node.tagName==='a'){
        const key=node.tagName==='img'?'src':'href';
        if(node.properties?.[key])node.properties[key]=canonicalMediaUrl(node.properties[key]);
      }
      node.children?.forEach(visit);
    }
    visit(tree);
  };
}
