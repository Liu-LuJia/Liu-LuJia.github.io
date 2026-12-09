import test from 'node:test';
import assert from 'node:assert/strict';
import {transferReader} from '../worker/ui/media-transfer.js';

test('clipboard fallback reads JPEG only for a user paste and preserves ordinary text',async t=>{
  let reads=0;
  t.mock.getter(globalThis,'navigator',()=>({clipboard:{async read(){
    reads++;
    return [{types:['image/jpeg'],getType:async()=>new Blob([Uint8Array.of(255,216,255,217)],{type:'image/jpeg'})}];
  }}}));
  const transfer={types:['text/plain'],getData:type=>type==='text/plain'?'[图片]':''};
  const read=transferReader({type:'paste',isTrusted:true,clipboardData:transfer});
  const [file]=await read();
  assert.equal(file.type,'image/jpeg');
  assert.equal(file.size,4);
  for(const event of [{type:'drop',isTrusted:true,dataTransfer:transfer},{type:'paste',isTrusted:false,clipboardData:transfer}]){
    await assert.rejects(transferReader(event),/另存/);
  }
  assert.equal(transferReader({type:'paste',isTrusted:true,clipboardData:{types:['text/plain'],getData:t=>t==='text/plain'?'正文':''}}),null);
  assert.equal(reads,1);
});
