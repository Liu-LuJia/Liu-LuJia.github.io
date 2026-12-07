export function markdownHistory(input,onChange) {
  const undo=[], redo=[];
  let previous=input.value, before=[0,0], composing=false, weight=0;
  const selection=()=>[input.selectionStart,input.selectionEnd];
  function updateButtons(){
    document.getElementById('undo').disabled=!undo.length || input.disabled;
    document.getElementById('redo').disabled=!redo.length || input.disabled;
  }
  function capture(){
    const next=input.value;
    if(previous===next || composing)return;
    let start=0,left=previous.length,right=next.length;
    // Most edits replace the previous selection. Validate with native string comparisons;
    // keep the full diff for IME replacements, backspace and browser corrections.
    const [a,b]=before, end=b+right-left;
    if(end>=a && end<=right && next.startsWith(previous.slice(0,a)) && next.endsWith(previous.slice(b))){
      start=a;left=b;right=end;
    }else{
      while(start<left && start<right && previous[start]===next[start])start++;
      while(left>start && right>start && previous[left-1]===next[right-1]){left--;right--;}
    }
    const removed=previous.slice(start,left), inserted=next.slice(start,right);
    for(const item of redo)weight-=item.cost;
    redo.length=0;
    const cost=removed.length+inserted.length;
    undo.push({start,removed,inserted,before,after:selection(),cost});weight+=cost;
    while(undo.length>1 && (undo.length>200 || weight>4_000_000))weight-=undo.shift().cost;
    previous=next;updateButtons();
  }
  function apply(reverse){
    if(input.disabled || composing)return;
    const step=(reverse?undo:redo).pop();
    if(!step)return;
    const old=reverse?step.inserted:step.removed, next=reverse?step.removed:step.inserted;
    input.setRangeText(next,step.start,step.start+old.length);
    input.focus();input.setSelectionRange(...(reverse?step.before:step.after));
    previous=input.value;(reverse?redo:undo).push(step);updateButtons();onChange();
  }
  input.addEventListener('beforeinput',event=>{
    if(event.inputType==='historyUndo' || event.inputType==='historyRedo'){
      if(event.cancelable){event.preventDefault();apply(event.inputType==='historyUndo');}
    }else if(!composing)before=selection();
  });
  input.addEventListener('compositionstart',()=>{before=selection();composing=true;});
  input.addEventListener('compositionend',()=>{composing=false;capture();});
  input.addEventListener('input',capture);
  input.addEventListener('keydown',event=>{
    if(!(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing)return;
    const key=event.key.toLowerCase();
    if(key==='z' || key==='y'){event.preventDefault();apply(key==='z' && !event.shiftKey);}
  });
  document.getElementById('undo').onclick=()=>apply(true);
  document.getElementById('redo').onclick=()=>apply(false);
  return {beforeEdit(){before=selection();},capture,updateButtons,reset(){
    undo.length=redo.length=weight=0;composing=false;previous=input.value;before=selection();updateButtons();
  }};
}
