import { articleBytes } from './editor-limits.mjs';
import { wordCount } from './editor-pages.mjs';

const sha=/^[a-f0-9]{40}$/;
const bytes=s=>new TextEncoder().encode(s).length;
const revision=()=>crypto.getRandomValues(new Uint32Array(1))[0]+1;
const path=id=>'src/content/blog/'+id+'.md';

// Metadata changes run separately on the repository and private versions.
// Only an explicit publish may use a private body to create a Git blob.
function transform({op,from,value},fail){
  function label(s){
    if(typeof s!=='string'||!s.trim()||s.length>40||/[/\\%?#<>:"|*\x00-\x1f]/.test(s)||/^\.{1,2}$/.test(s.trim()))fail(400,'invalid_taxonomy');
    return s.trim();
  }
  if(['publish','withdraw','delete'].includes(op))return null;
  if(!['category','tag-add','tag-remove','tag-replace'].includes(op))fail(400,'invalid_request');
  if(from!==undefined)from=label(from);
  if(op==='tag-remove'||op==='tag-replace'){
    if(!from)fail(400,'invalid_request');
  }
  if(op!=='tag-remove')value=label(value);
  return doc=>{
    if(op==='category'){
      if(from && from!==doc.category)return false;
      if(doc.category===value)return false;
      doc.category=value;
    }else{
      const tags=doc.tags;
      const next=[...new Set(op==='tag-add'?[...tags,value]:op==='tag-remove'
        ?tags.filter(t=>t!==from):tags.map(t=>t===from?value:t))];
      if(JSON.stringify(tags)===JSON.stringify(next))return false;
      if(next.length>40)fail(400,'invalid_tags');
      doc.tags=next;
    }
    return true;
  };
}

export async function applyBatch({input,owner,db,get,github,fail,checkSlug,fields,fromFile,splitFile,toSource}){
  const {op,items}=input;
  if(!Array.isArray(items)||!items.length||items.length>8)fail(400,'invalid_request');
  if(input.confirm!==op || (['delete','withdraw'].includes(op)&&input.confirmCount!==items.length))fail(400,'confirmation_required');
  const change=transform(input,fail);
  const seen=new Set();
  for(const {slug,baseSha,revision:rev} of items){
    checkSlug(slug);
    if(seen.has(slug)||!Number.isSafeInteger(rev)||rev<0||
      (baseSha!==null&&(typeof baseSha!=='string'||!sha.test(baseSha))))fail(400,'invalid_request');
    if(op==='publish'&&!rev || op==='withdraw'&&!baseSha || !baseSha&&!rev)fail(400,'invalid_request');
    seen.add(slug);
  }
  const gh=await github();
  const parent=(await gh.git('ref/heads/main')).object?.sha;
  if(!sha.test(parent??''))fail(503,'repository_unavailable');
  const bind=(sql,...args)=>db.prepare(sql).bind(...args);
  const tree=[],plans=[],locks=[];
  const until=Date.now()+180000;
  let commitSha,updating=false;
  try{
    for(const {slug,revision:rev,baseSha} of items){
      const row=await get('SELECT data,revision,base_sha,busy_until FROM article_draft WHERE owner=? AND slug=?',owner,slug);
      if((row?.revision??0)!==rev || row && (row.busy_until>Date.now()||row.base_sha!==baseSha))fail(409,'draft_conflict');
      const file=await gh(slug,'GET',undefined,parent);
      if((file?.sha??null)!==baseSha)fail(409,'repository_conflict');
      let draft=row?JSON.parse(row.data):null;
      let nextSha=baseSha,source,dirty=false;
      if(change){
        if(file){
          const meta=fromFile(file,false);
          if(change(meta)){
            const {doc,body}=splitFile(file);
            const key=op==='category'?'category':'tags';
            doc.set(key,meta[key]);
            source='---\n'+doc.toString()+'---\n'+body;
          }
        }
        if(draft)dirty=change(draft);
      }else if(op==='publish'){
        if(draft._target)fail(409,'pending_rename');
        source=toSource(fields(draft,true),file,draft._head);
      }else if(file){
        if(op==='withdraw'&&!draft){
          draft=fields(fromFile(file,false));
          draft._count=wordCount(draft.body);
        }
        if(draft)draft._head=splitFile(file).doc.toString();
        if(draft?._target)fail(409,'pending_rename');
        nextSha=null;
        tree.push({path:path(slug),mode:'100644',type:'blob',sha:null});
      }
      if(source!==undefined){
        if(bytes(source)>articleBytes)fail(413,'too_large');
        nextSha=(await gh.git('blobs','POST',{content:source,encoding:'utf-8'})).sha;
        if(!sha.test(nextSha??''))fail(503,'repository_unavailable');
        if(nextSha!==baseSha)tree.push({path:path(slug),mode:'100644',type:'blob',sha:nextSha});
      }
      const remove=op==='publish'||(op==='delete'&&!file);
      if(nextSha===baseSha&&!dirty&&!remove)continue;
      const data=draft&&!remove?JSON.stringify(draft):null;
      if(data && bytes(data)>articleBytes)fail(413,'too_large');
      plans.push({slug,rev,baseSha,nextSha,data,remove});
    }
    if(!plans.length)return {changed:0};
    let next;
    if(tree.length){
      const commit=await gh.git('commits/'+parent);
      const root=await gh.git('trees','POST',{base_tree:commit.tree.sha,tree});
      next=await gh.git('commits','POST',{message:'Batch '+op+' ('+tree.length+')',tree:root.sha,parents:[parent]});
      if(!sha.test(next.sha??''))fail(503,'repository_unavailable');
    }

    // Acquire revision leases only after validation. A withdrawal without a
    // draft must have its private copy in D1 before the public ref can move.
    const writes=[];
    for(const p of plans){
      const {slug,rev,baseSha,data,nextSha,remove}=p;
      if(!rev&&!data)continue;
      const key=rev||revision();
      const lock=rev
        ?bind('UPDATE article_draft SET busy_until=? WHERE owner=? AND slug=? AND revision=? AND busy_until<=?',until,owner,slug,rev,Date.now())
        :bind('INSERT OR IGNORE INTO article_draft(owner,slug,data,revision,modified,base_sha,busy_until) VALUES(?,?,?,?,?,?,?)',owner,slug,data,key,Date.now(),baseSha,until);
      const result=await lock.run();
      if((result.meta?.changes??result.changes)!==1)fail(409,'draft_conflict');
      const where=' WHERE owner=? AND slug=? AND revision=? AND busy_until=?';
      const args=[owner,slug,key,until];
      locks.push(bind('UPDATE article_draft SET busy_until=0'+where,...args));
      writes.push(remove?bind('DELETE FROM article_draft'+where,...args)
        :bind('UPDATE article_draft SET data=?,base_sha=?,modified=?,revision=?,busy_until=0'+where,data,nextSha,Date.now(),revision(),...args));
    }
    // An editor may have saved its first revision while the tree was built.
    for(const p of plans){
      if(!p.rev&&!p.data&&await get('SELECT 1 FROM article_draft WHERE owner=? AND slug=?',owner,p.slug))fail(409,'draft_conflict');
    }
    if(Date.now()>until-30000)fail(409,'draft_conflict');
    if(next){
      updating=true;
      await gh.git('refs/heads/main','PATCH',{sha:next.sha,force:false});
      commitSha=next.sha;
    }
    if(writes.length){
      const results=await db.batch(writes);
      if(results.some(r=>(r.meta?.changes??r.changes)!==1))return {partial:true,commitSha};
    }
    locks.length=0;
    return {changed:plans.length,commitSha};
  }catch(e){
    if(commitSha)return {partial:true,commitSha};
    if(updating && e.status!==409)fail(503,'batch_uncertain');
    throw e;
  }finally{
    if(locks.length)try{await db.batch(locks);}catch{/* leases expire automatically */}
  }
}
