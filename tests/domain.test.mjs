import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,origin} from './helpers/editor-fixture.mjs';
import {route} from '../worker/index.mjs';
const oldBlog='https://liu-lujia.github.io',oldAPI='https://blog-api.liulujia.workers.dev';
test('domain migration permits only configured public origin and same-host private requests',async t=>{
  const f=fixture();t.after(()=>f.sql.close());
  for(const [api,blog] of [[origin,'https://liulujia.com'],[oldAPI,oldBlog]]){
    const env={...f.env,BLOG_URL:blog};
    const send=(path,init={})=>route(new Request(api+path,init),env,f.upstream);
    const login=await send('/v2/login',{method:'POST',headers:{Origin:blog},body:new URLSearchParams({display:crypto.randomUUID()})});
    assert.equal(login.status,303);
    assert.equal(new URL(login.headers.get('Location')).searchParams.get('redirect_uri'),api+'/auth/callback');
    assert.match(login.headers.get('Set-Cookie'),/HttpOnly; Secure; SameSite=Lax/);
    assert.equal((await send('/v2/session',{headers:{Cookie:f.session}})).status,200);
    assert.equal((await send('/v2/session',{headers:{Cookie:f.session,Origin:api===oldAPI?origin:oldAPI}})).status,403);
    assert.equal((await send('/v2/display',{method:'POST',headers:{Origin:blog===oldBlog?'https://liulujia.com':oldBlog},body:crypto.randomUUID()})).status,403);
  }
  const unknown=await route(new Request('https://evil.example/v2/session'),f.env,f.upstream);
  assert.equal(unknown.status,503);
  const invalid=await route(new Request(origin+'/v2/session'),{...f.env,BLOG_URL:'https://evil.example'},f.upstream);
  assert.equal(invalid.status,503);
});
