const compare=(a,b)=>a.localeCompare(b,'zh-CN',{numeric:true});
const node=(tag,text)=>{
  const n=document.createElement(tag);
  n.textContent=text;
  return n;
};
const labels=(doc,key)=>key==='tags'?doc.tags:[doc.category].filter(Boolean);
const has=(row,key,name)=>row.versions.some(v=>labels(v,key).includes(name));
const version=row=>({slug:row.slug,baseSha:row.post?.baseSha??null,revision:row.draft?.revision??0});

// Keep the arrow outside the scrolling viewport. Compare against full width
// so that the arrow itself cannot cause permanent overflow after a resize.
function horizontalStrip(strip,arrow){
  let backward=false;
  function sync(){
    const max=strip.scrollWidth-strip.clientWidth;
    const extra=arrow.hidden?0:arrow.offsetWidth;
    arrow.hidden=max<=extra+1;
    if(arrow.hidden||strip.scrollLeft<=1)backward=false;
    else if(strip.scrollLeft>=max-1)backward=true;
    arrow.classList.toggle('backward',backward);
    arrow.title=backward?'向左滚动':'向右滚动';
    arrow.setAttribute('aria-label',arrow.title);
  }
  arrow.onclick=()=>strip.scrollBy({
    left:(backward?-1:1)*Math.max(80,strip.clientWidth*.8),
    behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'
  });
  strip.addEventListener('wheel',event=>{
    if(event.ctrlKey||event.shiftKey||Math.abs(event.deltaX)>=Math.abs(event.deltaY))return;
    const before=strip.scrollLeft;
    const unit=event.deltaMode===1?16:event.deltaMode===2?strip.clientWidth:1;
    strip.scrollLeft+=event.deltaY*unit;
    if(strip.scrollLeft!==before)event.preventDefault();
  },{passive:false});
  strip.addEventListener('scroll',sync,{passive:true});
  new ResizeObserver(sync).observe(strip);
  return sync;
}

export function setupManager({el,api,action,notice,openDoc,library,trackDeployment}){
  let rows=[],visible=[],names={},multi=false,ascending=false,term='',plan;
  const selected=new Set();
  const val=id=>el(id).value;
  const kind=()=>val('axis');
  const setOptions=(id,values,first)=>{
    el(id).replaceChildren(...(first?[new Option(first,'')]:[]),...values.map(v=>new Option(v,v)));
  };
  const chunks=(items,size=8)=>Array.from({length:Math.ceil(items.length/size)},(_,i)=>items.slice(i*size,(i+1)*size));
  function reset(){
    for(const section of el('library').querySelectorAll(':scope > .list'))section.hidden=false;
    el('visit-summary').hidden=false;el('manager').hidden=true;
    el('impact').close();
    rows=[];visible=[];plan=null;selected.clear();
  }
  async function all(endpoint){
    const entries=[],seen=new Set();
    let offset=0;
    do{
      const page=await api(endpoint+'?offset='+offset);
      for(const item of page.items){
        if(seen.has(item.slug))throw Error('分页内容已变化，请重试。');
        seen.add(item.slug);
        entries.push(item);
      }
      offset=page.next;
    }while(offset!=null);
    return entries;
  }
  async function load(){
    const [posts,drafts]=await Promise.all([all('posts'),all('drafts')]);
    const map=new Map();
    for(const post of posts){
      if(!post.category||!Array.isArray(post.tags))throw Error('存在无法读取的文章，请检查 '+post.slug);
      map.set(post.slug,{slug:post.slug,post});
    }
    for(const draft of drafts){
      if(draft.slug.startsWith('@'))continue;
      const row=map.get(draft.slug)||{slug:draft.slug};
      row.draft=draft;
      map.set(draft.slug,row);
    }
    rows=[...map.values()];
    for(const row of rows){
      const {post,draft}=row;
      row.versions=[post,draft].filter(Boolean);
      row.title=draft?.title||post?.title||row.slug;
      row.date=Date.parse(post?.date||draft?.date)||0;
      row.state=post?(draft?'linked':'posted'):'private';
      if(post && post.revision!==(draft?.revision??0))throw Error('列表已变化，请重新打开。');
    }
    for(const key of ['category','tags']){
      names[key]=[...new Set(rows.flatMap(r=>r.versions.flatMap(v=>labels(v,key))))].sort(compare);
      setOptions('by-'+key,names[key],key==='tags'?'全部标签':'全部分类');
    }
    setOptions('batch-from',names.tags,'原标签');
  }
  function count(){
    el('picked').textContent=selected.size;
    el('result-count').textContent='共 '+visible.length+' 篇'+(multi?' · 已选 '+selected.size+' 篇':'');
    el('batch-apply').disabled=!selected.size;
    const all=visible.length>0&&selected.size===visible.length;
    const toggle=el('select-all');
    toggle.disabled=!visible.length;
    toggle.title=all?'取消全选':'全选当前结果';
    toggle.setAttribute('aria-label',toggle.title);
    toggle.setAttribute('aria-pressed',String(all));
    if(!selected.size)el('batch-fields').hidden=true;
  }
  function render(){
    const key=val('order'),state=val('by-state');
    const cat=val('by-category'),tag=val('by-tags');
    visible=rows.filter(r=>(!state||(state==='posted'?r.post:state==='draft'?r.draft:r.state===state)) &&
      r.versions.some(v=>(!cat||v.category===cat)&&(!tag||v.tags.includes(tag))));
    visible.sort((a,b)=>(ascending?1:-1)*(key==='title'?compare(a.title,b.title):a[key]-b[key])||compare(a.slug,b.slug));
    icon('direction',ascending?'升序，切换为降序':'降序，切换为升序',sort+(ascending?'M19 20V4m-4 4 4-4 4 4':'M19 4v16m-4-4 4 4 4-4'));
    el('batch-bar').hidden=!multi;el('manager').classList.toggle('selecting',multi);
    el('toggle-multi').setAttribute('aria-pressed',String(multi));
    icon('toggle-multi',multi?'退出多选':'多选',check);
    el('results').replaceChildren(...visible.map((r,i)=>{
      const li=node('li','');
      const title=node(multi?'label':'button',r.title);
      if(multi){
        const box=document.createElement('input');
        box.type='checkbox';box.id='pick-'+i;box.checked=selected.has(r);
        title.htmlFor=box.id;
        box.onchange=()=>{if(box.checked)selected.add(r);else selected.delete(r);count();};
        li.append(box);
      }else title.onclick=()=>action(()=>openDoc(r.slug));
      const status={posted:'已发布',linked:'已发布 · 有草稿',private:'仅草稿'}[r.state];
      const date=key==='modified'?new Date(r.modified).toLocaleString('zh-CN'):r.versions[0].date?.slice(0,10);
      title.append(node('small',[status,date,r.slug].filter(Boolean).join(' · ')));
      const lines=r.versions.map(v=>[v.category,...v.tags.map(t=>'#'+t)].filter(Boolean).join('  '));
      if(lines.length===2&&lines[0]!==lines[1]){
        title.append(node('small','仓库 · '+lines[0]),node('small','草稿 · '+lines[1]));
      }else title.append(node('small',lines[0]));
      li.append(title);
      return li;
    }));
    count();
  }
  function filter(){selected.clear();el('batch-fields').hidden=true;render();chips();}
  function clear(){
    for(const id of ['by-category','by-tags','by-state'])el(id).value='';
    term='';filter();
  }
  function taxControls(){
    const op=val('tax-op');

    el('tax-name').textContent=term;
    el('tax-new').hidden=op!=='rename';
    el('tax-target').hidden=op!=='merge';
    setOptions('tax-target',names[kind()].filter(t=>t!==term),'选择目标');
  }
  function batchControls(){
    const op=val('batch-op');
    el('batch-from').hidden=!['tag-remove','tag-replace'].includes(op);
    const input=el('batch-value');
    input.hidden=!['category','tag-add','tag-replace'].includes(op);
    input.placeholder=op==='category'?'分类名':'目标标签';
    input.value='';
    setOptions('names',names[op==='category'?'category':'tags']);
  }
  function open(){
    action(async()=>{
      notice('正在读取分类和标签…');
      try{await load();}catch(e){notice('列表读取失败：'+e.message);return;}
      for(const section of el('library').querySelectorAll(':scope > .list'))section.hidden=true;
      el('visit-summary').hidden=true;el('manage-tools').hidden=true;el('manager').hidden=false;
      el('order').value='date';ascending=false;multi=false;
      el('axis').value='category';clear();batchControls();notice('');
    });
  }
  el('manage-open').onclick=open;
  el('manage-close').onclick=()=>action(library);
  el('tax-op').onchange=taxControls;
  el('clear-filters').onclick=clear;
  el('direction').onclick=()=>{ascending=!ascending;render();};
  el('order').onchange=()=>action(async()=>{
    if(val('order')==='modified'){
      notice('正在核对 Git 修改时间…');
      try{
        for(const group of chunks(rows.filter(r=>r.post&&!r.commitDate))){
          const {dates}=await api('modified?'+group.map(r=>'slug='+encodeURIComponent(r.slug)).join('&'));
          group.forEach((r,i)=>r.commitDate=dates[i]);
        }
        for(const r of rows)r.modified=Math.max(r.commitDate||0,r.draft?.modified||0);
        notice('');
      }catch(e){el('order').value='date';notice('修改时间不可用，已恢复按发布时间排序。'+e.message);}
    }
    ascending=val('order')==='title';render();
  });
  el('toggle-multi').onclick=()=>{multi=!multi;filter();};
  el('select-all').onclick=()=>{
    if(selected.size===visible.length)selected.clear();
    else visible.forEach(r=>selected.add(r));
    render();
  };
  const check='M4 4h16v16H4z M8 12l3 3 6-7';
  const sort='M3 6h10M3 12h7M3 18h4';
  const funnel='M3 4h18l-7 8v6l-4 2v-8Z';
  const tag='M3 3h9l9 9-9 9-9-9Z M8 8h.1';
  function icon(id,title,path){
    const b=el(id);
    b.title=title;
    if(b.tagName==='BUTTON'){
      b.setAttribute('aria-label',title);
      b.replaceChildren();
    }
    b.insertAdjacentHTML('afterbegin','<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+path+'"/></svg>');
  }
  icon('filter-icon','筛选类别',funnel);
  icon('manage-open','编辑文章列表','M13 5H4v15h15v-9M9 15l1-4L19 2l3 3-9 9-4 1ZM17 4l3 3');
  icon('manage-close','返回文章列表','M20 12H4m7-7-7 7 7 7');
  icon('clear-filters','重置筛选','M4 5v6h6M4 11a8 8 0 1 1 2 7');
  icon('order-icon','排序依据','M3 6h18M3 12h13M3 18h8');
  icon('select-all','全选当前结果',check+' M7 1h16v16');
  const paths=['M3 6h7l2 2h9v12H3z',tag+' M14 2h8M18 6V0',tag+' M14 2h8', 'M4 7h16l-4-4M20 17H4l4 4','M12 17V3m-5 5 5-5 5 5M4 15v6h16v-6','M9 4l-6 6 6 6M3 10h10q8 0 8 10','M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7m4-7v7'];
  Array.from(el('batch-op').options).forEach((opt,i)=>{
    const b=node('button','');
    b.id='do-'+opt.value;el('quick').append(b);
    icon(b.id,opt.text,paths[i]);
    b.onclick=()=>{
      if(!selected.size)return notice('请先选择文章。');
      el('batch-op').value=opt.value;batchControls();
      el('batch-fields').hidden=i>=4;
      if(i>=4)preview(false);
      else if(i!==2)el('batch-value').focus();
    };
  });
  const strip=el('chips');
  const syncArrow=horizontalStrip(strip,el('chip-arrow'));
  function chips(){
    const key=kind(),select=el('by-'+key);
    term=key==='state'?'':select.value;
    el('tax-panel').hidden=!term||multi;
    el('tax-actions').hidden=true;
    el('tax-edit').setAttribute('aria-expanded','false');
    el('tax-edit').textContent=key==='category'?'管理分类':'管理标签';
    el('tax-new').value='';
    el('tax-op').value='rename';
    const totals=new Map();
    if(key!=='state'){
      for(const row of rows){
        const values=new Set(row.versions.flatMap(doc=>labels(doc,key)));
        for(const v of values)totals.set(v,(totals.get(v)||0)+1);
      }
    }
    strip.replaceChildren(...Array.from(select.options).map(opt=>{
      const b=node('button',opt.text);
      if(key!=='state')b.append(node('span',opt.value?totals.get(opt.value):rows.length));
      b.setAttribute('aria-pressed',String(opt.selected));
      b.onclick=()=>{select.value=opt.value;filter();};
      return b;
    }));
    syncArrow();
    const active=strip.querySelector('[aria-pressed=true]');
    if(active)strip.scrollLeft=active.offsetLeft-20;
    syncArrow();
  }
  el('axis').onchange=chips;
  el('tax-edit').onclick=()=>{
    const show=el('tax-actions').hidden;
    el('tax-actions').hidden=!show;
    el('tax-edit').setAttribute('aria-expanded',String(show));
    if(show)taxControls();
  };


  function preview(tax){
    const key=kind(),mode=val('tax-op');
    const op=tax?(key==='category'?'category':mode==='remove'?'tag-remove':'tag-replace'):val('batch-op');
    const from=tax?term:el('batch-from').hidden?undefined:val('batch-from');
    const value=tax?(mode==='remove'?'未分类':val(mode==='merge'?'tax-target':'tax-new').trim()):val('batch-value').trim();
    const needsValue=['category','tag-add','tag-replace'].includes(op);
    if((from!==undefined&&!from)||(needsValue&&(!value||value===from)))return notice('请指定不同的有效名称。');
    if(tax&&mode==='rename'&&names[key].includes(value))return notice('名称已存在，请使用合并。');
    const scope=tax?rows.filter(r=>has(r,key,term)):[...selected];
    const targets=scope.filter(r=>{
      if(op==='publish')return r.draft;
      if(op==='withdraw')return r.post;
      if(op==='delete')return true;
      return r.versions.some(v=>op==='category'?(!from||v.category===from)&&v.category!==value:
        op==='tag-add'?!v.tags.includes(value):v.tags.includes(from));
    });
    if(!targets.length)return notice('没有符合操作条件的文章。');
    if(['publish','delete','withdraw'].includes(op)&&targets.some(r=>r.draft?.target))return notice('请先单独处理有路径变更的草稿。');
    const label=tax?el('tax-op').selectedOptions[0].text+(key==='tags'?'标签':'分类'):el('batch-op').selectedOptions[0].text;
    const tip={
      publish:'将公开所选草稿的正文与附件，已有文章会更新。',
      withdraw:'将从网站移除文章。已有草稿保留其修改，其余转为私有草稿。历史提交仍可访问。',
      delete:'已发布文章将从仓库删除，关联草稿保留。仅草稿的文章会被永久删除。'
    }[op]||'同步调整对应的仓库和草稿属性，不发布草稿正文。';
    el('impact-title').textContent=[label,from,needsValue?'→ '+value:''].filter(Boolean).join(' ');
    el('impact-info').textContent='影响 '+targets.length+' 篇，跳过 '+(scope.length-targets.length)+' 篇。\n'+tip+
      (targets.length>8?'\n每 8 篇一组，失败后停止后续分组。':'');
    el('impact-items').replaceChildren(...targets.map(r=>node('li',r.title+' · '+r.slug+
      (op==='delete'?(!r.post?'（永久删除草稿）':r.draft?'（保留草稿）':'（删除仓库文章）'):''))));
    plan={targets,op,from,value:needsValue?value:undefined};
    el('impact').showModal();
  }
  el('tax-apply').onclick=()=>preview(true);
  el('batch-apply').onclick=()=>preview(false);
  el('impact-cancel').onclick=()=>el('impact').close();
  el('impact-confirm').onclick=()=>{
    const {targets,op,from,value}=plan;
    if(['withdraw','delete'].includes(op)&&!confirm('再次确认'+(op==='delete'?'删除':'撤回')+' '+targets.length+' 篇？'))return;
    el('impact').close();
    action(async()=>{
      let done=0,changed=0;
      for(const group of chunks(targets)){
        notice('正在处理 '+(done+1)+'–'+(done+group.length)+' / '+targets.length);
        try{
          const result=await api('batch',{op,value,from,items:group.map(version),confirm:op,confirmCount:group.length});
          if(result.commitSha)trackDeployment(result.commitSha);
          if(result.partial)throw Error((result.commitSha?'仓库已提交，':'')+'草稿同步不完整，请核对两个版本。');
          done+=group.length;changed+=result.changed;
        }catch(e){
          const failure='已确认完成 '+done+' 篇，以下文章失败或结果待核对：'+group.map(r=>r.slug).join('、')+
            '。未执行 '+(targets.length-done-group.length)+' 篇。'+e.message;
          await library();notice(failure);return;
        }
      }
      notice('处理完成 · 已变更 '+changed+' 篇。');
      await library();
    });
  };
  return {reset};
}
