export function markdownBreaks(){
  function visit(node){
    if(!node.children)return;
    const children=[];
    for(const child of node.children){
      if(child.type==='text' && /[\r\n]/.test(child.value)){
        const lines=child.value.split(/\r\n?|\n/);
        for(const [index,line] of lines.entries()){
          if(index)children.push({type:'break'});
          if(line)children.push({type:'text',value:line});
        }
      }else{
        visit(child);
        children.push(child);
      }
    }
    node.children=children;
  }
  return visit;
}
