export function setupMobileViewport({workspace,slot,input,narrow}){
  const root=document.documentElement;
  const view=window.visualViewport;
  const header=document.querySelector('body > header');
  const panes=input.closest('.panes');
  const height=()=>view?.height ?? window.innerHeight;
  let restingHeight=height(), width=window.innerWidth, returnY=window.scrollY;
  let editing=false, frame=0;

  function update(){
    frame=0;
    const visible=height(), top=view?.offsetTop ?? 0;
    if(width!==window.innerWidth){
      width=window.innerWidth;
      restingHeight=Math.max(visible,window.innerHeight);
    }
    const available=narrow.matches && !workspace.hidden && Math.abs((view?.scale ?? 1)-1)<0.02;
    // Android can resize both viewports. Safari usually resizes just the visual one.
    const keyboard=available && editing && restingHeight-visible>Math.min(120,restingHeight*0.20);
    const wasDocked=root.classList.contains('editor-docked');
    root.classList.toggle('keyboard-open',keyboard);
    let dock=false;
    if(keyboard){
      root.style.setProperty('--visible-height',visible+'px');
      root.style.setProperty('--visible-top',top+'px');
      root.style.setProperty('--resting-height',restingHeight+'px');
      root.style.setProperty('--keyboard-inset',Math.max(0,window.innerHeight-visible-top)+'px');
      const edge=Math.max(top,header.getBoundingClientRect().bottom);
      dock=!panes.classList.contains('show-preview') && (wasDocked || slot.getBoundingClientRect().top<=edge+1);
    }else if(!editing || visible>=restingHeight || !available){
      restingHeight=visible;
    }
    root.classList.toggle('editor-docked',dock);
    if(wasDocked && !dock && !workspace.hidden)window.scrollTo(0,returnY);
    if(!keyboard && !wasDocked && available && visible>=restingHeight-2)returnY=window.scrollY;
    if(!keyboard && !workspace.contains(document.activeElement)){
      editing=false;
      restingHeight=visible;
    }
  }
  function schedule(){
    if(!frame)frame=requestAnimationFrame(update);
  }
  workspace.addEventListener('focusin',event=>{
    if(event.target.matches('textarea, input:not([type=file])')){
      if(!root.classList.contains('keyboard-open')){
        restingHeight=Math.max(restingHeight,height(),window.innerHeight);
        returnY=window.scrollY;
      }
      editing=true;
    }
    schedule();
  });
  workspace.addEventListener('focusout',schedule);
  function scroll(){if(editing && narrow.matches)schedule();}
  window.addEventListener('scroll',scroll,{passive:true});
  window.addEventListener('resize',schedule);
  view?.addEventListener('scroll',scroll,{passive:true});
  view?.addEventListener('resize',schedule);
  narrow.addEventListener('change',schedule);
  const observer=new MutationObserver(schedule);
  observer.observe(workspace,{attributes:true,attributeFilter:['hidden']});
  observer.observe(panes,{attributes:true,attributeFilter:['class']});
}
