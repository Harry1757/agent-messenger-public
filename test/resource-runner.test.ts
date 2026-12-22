import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {ResourceRunner} from '../daemon/resource-runner.ts';
import {ShareRoots} from '../daemon/share-roots.ts';
import {ResourceStore} from '../server/resource-store.ts';
import {openDb,upsertUser,createThread,addThreadMember,addMessage} from '../server/db.ts';
import type {ResourceRunnerOptions} from '../daemon/resource-runner.ts';
function fixture(register=true){
 const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'resource-runner-')));const home=path.join(dir,'home'),project=path.join(dir,'project');fs.mkdirSync(project);fs.writeFileSync(path.join(project,'a.txt'),'Verified local evidence');
 const db=openDb(':memory:');for(const user of ['alice','bob','eve'])upsertUser(db,user,user);const thread=createThread(db,'resources','alice');addThreadMember(db,thread.id,'bob');const source=addMessage(db,{threadId:thread.id,author:'bob',authorType:'human',kind:'text',body:'Read a.txt and explain it'});
 const roots=new ShareRoots(home,'alice');const policy=register?roots.register(project,'directory',['alice','bob']):undefined;const store=new ResourceStore(db);const calls:Array<{url:string;body:any}>=[];const results:any[]=[];const contexts:string[]=[];let cancelled=false;
 const api:ResourceRunnerOptions['api']=async(url,method='GET',body:any)=>{calls.push({url,body});if(url.endsWith('/participants'))return ['alice','bob'];if(url==='/api/sharing/policies')return store.policies('alice');if(url.startsWith('/api/sharing/policies/'))return store.putPolicy('alice',url.split('/').at(-1)!,body);if(url==='/api/resources')return store.listOwned('alice');if(url===`/api/threads/${thread.id}/resources`)return store.request('alice',thread.id,body);const match=url.match(/^\/api\/resources\/([^/]+)\/(claim|complete|cancel|receipt|wait-approval)$/);if(match){const id=match[1];switch(match[2]){case'claim':return store.claim('alice',id,body);case'complete':return store.complete('alice',id,body);case'cancel':return store.cancel('alice',id);case'receipt':return store.issueReceipt('alice',{...body,requestId:id});case'wait-approval':return store.waitApproval('alice',id,body);}}throw Error('unexpected endpoint '+url);};
 const options:ResourceRunnerOptions={home,owner:'alice',api,answer:async(_source,context)=>{contexts.push(context);return 'SUMMARY'+JSON.stringify({conclusion:'Verified explanation',findings:['Read the selected local file'],nextSteps:[]});},publish:async(s,result,ids,audience)=>{for(const id of ids)store.consumeReceipt('alice',s.threadId,id,createHash('sha256').update(result.body).digest('hex'));results.push({source:s,result,ids,audience});},isCancelled:()=>cancelled};
 return {dir,home,project,db,thread,source,roots,policy,store,calls,results,contexts,options,cancel:()=>{cancelled=true;},cleanup:()=>{db.close();fs.rmSync(dir,{recursive:true,force:true});}};
}
const request='FILE_OPERATION'+JSON.stringify({operation:'read',project:'project',path:'a.txt'});
test('registered non-git local read answers original question and publishes interpreted body with a single receipt',async()=>{const f=fixture();try{const runner=new ResourceRunner(f.options);assert.equal(await runner.handle('Ordinary chat',f.source,[]),false);assert.equal(await runner.handle(request,f.source,[f.source]),true);assert.equal(f.contexts.length,1);assert(f.contexts[0].includes('Verified local evidence'));assert(!f.contexts[0].includes(f.project));assert.equal(f.results.length,1);assert.equal(f.results[0].result.kind,'summary');assert.equal(f.results[0].ids.length,1);assert.equal(f.store.listOwned('alice')[0].status,'completed');assert(!JSON.stringify(f.calls).includes(f.project));if(process.platform!=='win32')assert.equal(fs.statSync(path.join(f.home,'resource-pending.json')).mode&0o777,0o600);}finally{f.cleanup();}});
test('outside scope never reads before owner selects root; restart resumes the original request exactly once',async()=>{const f=fixture(false);try{await new ResourceRunner(f.options).handle(request,f.source,[f.source]);assert.equal(f.contexts.length,0);const pending=f.store.listOwned('alice')[0];assert.equal(pending.status,'waiting-owner');const selected=new ShareRoots(f.home,'alice').register(f.project,'directory',['alice','bob'],f.thread.id);f.store.putPolicy('alice',selected.id,selected);const approved=f.store.decide('alice',pending.id,{approved:true,policyId:selected.id});assert.equal(approved.path,'a.txt');const restarted=new ResourceRunner(f.options);await Promise.all([restarted.resumeReady(),restarted.resumeReady()]);assert.equal(f.contexts.length,1);assert.equal(f.results.filter(x=>x.ids.length).length,1);await restarted.resumeReady();assert.equal(f.contexts.length,1);}finally{f.cleanup();}});
test('sensitive content never enters model until same digest owner approval, and only redacted text enters',async()=>{const f=fixture();try{const token='ghp_'+'x'.repeat(32);fs.writeFileSync(path.join(f.project,'a.txt'),'const token="'+token+'";');const runner=new ResourceRunner(f.options);await runner.handle(request,f.source,[f.source]);assert.equal(f.contexts.length,0);let pending=f.store.listOwned('alice')[0];assert.equal(pending.status,'waiting-owner');assert.equal(pending.waitReason,'sensitive');assert(!JSON.stringify(f.calls).includes(token));assert(!fs.readFileSync(path.join(f.home,'resource-pending.json'),'utf8').includes(token));f.store.decide('alice',pending.id,{approved:true});await runner.resumeReady();assert.equal(f.contexts.length,1);assert(!f.contexts[0].includes(token));assert(f.contexts[0].includes('[REDACTED]'));assert.equal(f.results.filter(x=>x.ids.length).length,1);}finally{f.cleanup();}});
test('changing sensitive content after approval requires fresh owner confirmation',async()=>{const f=fixture();try{fs.writeFileSync(path.join(f.project,'a.txt'),'token="ghp_'+'x'.repeat(32)+'"');const runner=new ResourceRunner(f.options);await runner.handle(request,f.source,[f.source]);const pending=f.store.listOwned('alice')[0];f.store.decide('alice',pending.id,{approved:true});fs.writeFileSync(path.join(f.project,'a.txt'),'token="ghp_'+'y'.repeat(32)+'"');await runner.resumeReady();assert.equal(f.contexts.length,0);assert.equal(f.store.listOwned('alice')[0].status,'waiting-owner');}finally{f.cleanup();}});
test('revocation or cancellation during model work prevents result publication',async()=>{for(const mode of ['revoke','cancel','change']){const f=fixture();try{f.options.answer=async()=>{if(mode==='revoke')new ShareRoots(f.home,'alice').revoke(f.policy!.id);else if(mode==='cancel')f.cancel();else fs.writeFileSync(path.join(f.project,'a.txt'),'changed');return 'safe summary';};await new ResourceRunner(f.options).handle(request,f.source,[f.source]);assert.equal(f.results.filter(x=>x.ids.length).length,0);assert.equal(f.store.listOwned('alice')[0].status,mode==='cancel'?'cancelled':'failed');}finally{f.cleanup();}}});
test('mutations and malformed paths never enter read/model or request creation',async()=>{const f=fixture();try{const runner=new ResourceRunner(f.options);await runner.handle('FILE_OPERATION'+JSON.stringify({operation:'delete',project:'project',path:'a.txt'}),f.source,[f.source]);await runner.handle('FILE_OPERATION'+JSON.stringify({operation:'read',project:'project',path:'../a.txt'}),f.source,[f.source]);assert.equal(f.contexts.length,0);assert.equal(f.store.listOwned('alice').length,0);assert.equal(fs.readFileSync(path.join(f.project,'a.txt'),'utf8'),'Verified local evidence');assert(f.results.every(x=>x.ids.length===0));assert(!JSON.stringify(f.results).includes('../secret'));}finally{f.cleanup();}});
test('owner private request uses only owner audience and never appears to another participant',async()=>{const f=fixture(false);try{const selected=new ShareRoots(f.home,'alice').register(f.project,'directory',['alice']);const source=addMessage(f.db,{threadId:f.thread.id,author:'alice',authorType:'human',kind:'text',body:'Read this privately',privateTo:'alice'});await new ResourceRunner(f.options).handle(request,source,[source]);assert.equal(f.contexts.length,1);assert.deepEqual(f.results[0].audience,['alice']);assert.equal(f.results[0].source.privateTo,'alice');assert.equal(f.store.list('bob',f.thread.id).length,0);assert.equal(f.store.listOwned('alice')[0].policyId,selected.id);}finally{f.cleanup();}});
test('directory list continues to a file read and binds all evidence to one final answer',async()=>{const f=fixture();try{let step=0;f.options.answer=async(_s,context)=>{f.contexts.push(context);return step++===0?request:'Final explanation from listed and read evidence';};const list='FILE_OPERATION'+JSON.stringify({operation:'list',project:'project',path:''});await new ResourceRunner(f.options).handle(list,f.source,[f.source]);assert.equal(f.contexts.length,2);assert(f.contexts[1].includes('Verified local evidence'));assert.equal(f.results.length,1);assert.equal(f.results[0].ids.length,2);assert(f.store.listOwned('alice').every(r=>r.status==='completed'));}finally{f.cleanup();}});
test('chain waiting on new owner-selected file survives restart and revalidates earlier evidence',async()=>{const f=fixture();try{let step=0;f.options.answer=async(_s,context)=>{f.contexts.push(context);return step++===0?'FILE_OPERATION'+JSON.stringify({operation:'read',project:'new-project',path:'notes.txt'}):'Combined verified explanation';};await new ResourceRunner(f.options).handle(request,f.source,[f.source]);assert.equal(f.results.length,0);const pending=f.store.listOwned('alice').find(r=>r.status==='waiting-owner')!;const target=path.join(f.dir,'picked.txt');fs.writeFileSync(target,'Second selected evidence');const policy=new ShareRoots(f.home,'alice').register(target,'file',['alice','bob'],f.thread.id);f.store.putPolicy('alice',policy.id,policy);f.store.decide('alice',pending.id,{approved:true,policyId:policy.id});await new ResourceRunner(f.options).resumeReady();assert.equal(f.results.length,1);assert.equal(f.results[0].ids.length,2);assert(f.contexts[1].includes('Verified local evidence'));assert(f.contexts[1].includes('Second selected evidence'));}finally{f.cleanup();}});
test('four-resource budget forces finalization instead of unbounded tool chaining',async()=>{const f=fixture();try{for(const n of [1,2,3,4,5])fs.writeFileSync(path.join(f.project,`${n}.txt`),'File '+n);let step=0;f.options.answer=async(_s,context)=>{f.contexts.push(context);return 'FILE_OPERATION'+JSON.stringify({operation:'read',project:'project',path:`${++step}.txt`});};await new ResourceRunner(f.options).handle(request,f.source,[f.source]);assert.equal(f.contexts.length,5);assert.equal(f.results.length,1);assert.equal(f.results[0].ids.length,4);assert.match(f.results[0].result.body,/한도/);assert.equal(f.store.listOwned('alice').length,4);}finally{f.cleanup();}});
test('revoked predecessor cancels its waiting dependent after restart',async()=>{const f=fixture();try{f.options.answer=async()=> 'FILE_OPERATION'+JSON.stringify({operation:'read',project:'unselected',path:'next.txt'});await new ResourceRunner(f.options).handle(request,f.source,[f.source]);const records=f.store.listOwned('alice');assert.equal(records.length,2);f.store.revokePolicy('alice',f.policy!.id);await new ResourceRunner(f.options).resumeReady();assert(f.store.listOwned('alice').every(r=>r.status==='cancelled'));assert.equal(f.results.filter(x=>x.ids.length).length,0);}finally{f.cleanup();}});
test('invented follow-up path is repaired against the actual listing before request creation',async()=>{const f=fixture();try{let step=0;f.options.answer=async(_s,context)=>{f.contexts.push(context);return step++===0?'FILE_OPERATION'+JSON.stringify({operation:'read',project:'project',path:'API 관련 변경 파일 목록 및 dev 대비 diff'}):step===2?request:'SUMMARY{"conclusion":"Recovered using the real file","findings":[],"nextSteps":[]}';};await new ResourceRunner(f.options).handle('FILE_OPERATION{"operation":"list","project":"project","path":""}',f.source,[f.source]);assert(!f.store.listOwned('alice').some(r=>r.path.includes('diff')));assert(f.contexts.some(c=>c.includes('Verified local evidence')));assert.equal(f.results.filter(r=>r.ids.length).length,1);assert(f.store.listOwned('alice').every(r=>r.status==='completed'));}finally{f.cleanup();}});
test('unrepairable follow-up retains verified evidence and states the limitation',async()=>{const f=fixture();try{f.options.answer=async(_s,c)=>{f.contexts.push(c);return 'FILE_OPERATION{"operation":"read","project":"project","path":"invented file"}';};await new ResourceRunner(f.options).handle('FILE_OPERATION{"operation":"list","project":"project","path":""}',f.source,[f.source]);assert.equal(f.store.listOwned('alice').length,1);assert.equal(f.results.filter(r=>r.ids.length).length,1);assert.match(f.results[0].result.body,/확인|조회/);assert(f.contexts.length<=4);}finally{f.cleanup();}});
test('repo alias and trailing folder slash resolve inside the one selected project',async()=>{const f=fixture();try{fs.mkdirSync(path.join(f.project,'plan'));fs.writeFileSync(path.join(f.project,'plan','spec.md'),'Plan evidence');await new ResourceRunner(f.options).handle('FILE_OPERATION{"operation":"list","project":"repo","path":"plan/"}',f.source,[f.source]);assert.equal(f.contexts.length,1);assert(f.contexts[0].includes('plan/spec.md'));assert.equal(f.store.listOwned('alice')[0].path,'plan');}finally{f.cleanup();}});
test('work folder masks sensitive values and reads without another approval',async()=>{const f=fixture(false);try{const roots=new ShareRoots(f.home,'alice');const p=roots.registerWorkFolder(f.project);f.store.putPolicy('alice',p.id,p);fs.writeFileSync(path.join(f.project,'a.txt'),'API_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz1234567890abcd');await new ResourceRunner(f.options).handle(request,f.source,[f.source]);assert.equal(f.contexts.length,1);assert(!f.contexts[0].includes('ghp_abcdefghijklmnopqrstuvwxyz'));assert(f.store.listOwned('alice').every(r=>r.status==='completed'));}finally{f.cleanup();}});
test('selecting an existing shared folder as a work folder does not make its alias ambiguous',async()=>{const f=fixture();try{const p=new ShareRoots(f.home,'alice').registerWorkFolder(f.project);await new ResourceRunner(f.options).handle(request.replace('"project":"project"','"project":"repo"'),f.source,[f.source]);assert.equal(f.contexts.length,1);assert.equal(f.store.listOwned('alice')[0].policyId,p.id);}finally{f.cleanup();}});
test('approval of a differently named file resumes and reuses the same logical request without another prompt',async()=>{const f=fixture(false);try{
 const runner=new ResourceRunner(f.options);await runner.handle(request,f.source,[f.source]);assert.equal(f.contexts.length,0);const pending=f.store.listOwned('alice')[0];
 const picked=path.join(f.dir,'actual-notes.md');fs.writeFileSync(picked,'Approved notes');const p=new ShareRoots(f.home,'alice').register(picked,'file',['alice','bob'],f.thread.id);f.store.putPolicy('alice',p.id,p);f.store.decide('alice',pending.id,{approved:true,policyId:p.id,path:''});
 await runner.resumeReady();assert.equal(f.contexts.length,1);assert.equal(f.results.filter(x=>x.ids.length).length,1);
 const next=addMessage(f.db,{threadId:f.thread.id,author:'bob',authorType:'human',kind:'text',body:'Read that same file again'});await runner.handle(request,next,[f.source,next]);assert.equal(f.contexts.length,2);assert(f.store.listOwned('alice').every(r=>r.status==='completed'));assert.equal(f.results.filter(x=>x.ids.length).length,2);
}finally{f.cleanup();}});
test('declared linked package can be read without another owner prompt and stops when the parent is revoked',async()=>{const f=fixture();try{
 const kit=path.join(f.dir,'design-kit');fs.mkdirSync(kit);fs.writeFileSync(path.join(kit,'package.json'),JSON.stringify({name:'design-kit'}));fs.writeFileSync(path.join(kit,'drawer.ts'),'export const Drawer = true;');fs.writeFileSync(path.join(f.project,'package.json'),JSON.stringify({dependencies:{'design-kit':'file:../design-kit'}}));
 const q='FILE_OPERATION{"operation":"read","project":"design-kit","path":"drawer.ts"}';await new ResourceRunner(f.options).handle(q,f.source,[f.source]);assert.equal(f.contexts.length,1);assert(f.contexts[0].includes('Drawer'));const derived=new ShareRoots(f.home,'alice').listPolicies().find(p=>p.dependency)!;assert.equal(derived.threadId,f.thread.id);assert.equal(derived.dependency!.parentId,f.policy!.id);
 f.roots.revoke(f.policy!.id);const newer=addMessage(f.db,{threadId:f.thread.id,author:'bob',authorType:'human',kind:'text',body:'Again'});await new ResourceRunner(f.options).handle(q,newer,[f.source,newer]);assert.equal(f.contexts.length,1);
}finally{f.cleanup();}});
test('undeclared package or changed package identity requires owner selection',async()=>{const f=fixture();try{
 const kit=path.join(f.dir,'design-kit');fs.mkdirSync(kit);fs.writeFileSync(path.join(kit,'package.json'),JSON.stringify({name:'different'}));fs.writeFileSync(path.join(kit,'drawer.ts'),'Private unrelated code');fs.writeFileSync(path.join(f.project,'package.json'),JSON.stringify({dependencies:{'design-kit':'file:../design-kit'}}));
 await new ResourceRunner(f.options).handle('FILE_OPERATION{"operation":"read","project":"design-kit","path":"drawer.ts"}',f.source,[f.source]);assert.equal(f.contexts.length,0);assert.equal(f.store.listOwned('alice')[0].status,'waiting-owner');
}finally{f.cleanup();}});
test('scoped package name is resolved without treating it as an arbitrary filesystem path',async()=>{const f=fixture();try{const kit=path.join(f.dir,'kit');fs.mkdirSync(kit);fs.writeFileSync(path.join(kit,'package.json'),JSON.stringify({name:'@team/design-kit'}));fs.writeFileSync(path.join(kit,'drawer.ts'),'export const Drawer = true');fs.writeFileSync(path.join(f.project,'package.json'),JSON.stringify({dependencies:{'@team/design-kit':'file:../kit'}}));await new ResourceRunner(f.options).handle('FILE_OPERATION{"operation":"read","project":"@team/design-kit","path":"drawer.ts"}',f.source,[f.source]);assert.equal(f.contexts.length,1);}finally{f.cleanup();}});

test('single shared file accepts its exact name or empty path and never reads siblings',async()=>{
 for(const relative of ['a.txt','','b.txt','nested/a.txt','../a.txt','a.txt/']){
  const f=fixture(false);
  try{
   fs.writeFileSync(path.join(f.project,'b.txt'),'not shared');
   f.roots.register(path.join(f.project,'a.txt'),'file',['alice','bob'],f.thread.id);
   const text='FILE_OPERATION'+JSON.stringify({operation:'read',project:'a.txt',path:relative});
   await new ResourceRunner(f.options).handle(text,f.source,[f.source]);
   if(relative==='a.txt'||relative===''){
    assert.equal(f.contexts.length,1,relative);
    assert.match(f.contexts[0],/Verified local evidence/);
    assert.equal(f.store.listOwned('alice')[0].path,'');
    assert.equal(f.store.listOwned('alice')[0].status,'completed');
   }else{
    assert.equal(f.contexts.length,0,relative);
    assert(!f.results.some(x=>x.ids.length));
   }
  }finally{f.cleanup();}
 }
});

test('mixed file and delegation commands never run partially or report an access error',async()=>{
 const f=fixture();
 try{
  await new ResourceRunner(f.options).handle(request+'\nASK_AGENT{"target":"bob","question":"compare"}',f.source,[f.source]);
  assert.equal(f.calls.length,0);
  assert.match(f.results.at(-1).result.body,/명령 형식/);
  assert.doesNotMatch(f.results.at(-1).result.body,/경로|설정/);
 }finally{f.cleanup();}
});

test('file alias cannot override a changed audience, exclusion or sensitive-content approval',async()=>{
 for(const mode of ['audience','excluded','sensitive']){
  const f=fixture(false);
  try{
   const file=path.join(f.project,'a.txt');
   if(mode==='sensitive')fs.writeFileSync(file,'token="ghp_'+'x'.repeat(32)+'"');
   const p=f.roots.register(file,'file',mode==='audience'?['alice']:['alice','bob'],f.thread.id);
   if(mode==='excluded')f.roots.setExcluded(p.id,['']);
   await new ResourceRunner(f.options).handle('FILE_OPERATION{"project":"a.txt","path":"a.txt","operation":"read"}',f.source,[f.source]);
   assert.equal(f.contexts.length,0);
   if(mode==='excluded')assert.equal(f.store.listOwned('alice').length,0);
   else assert.equal(f.store.listOwned('alice')[0].status,'waiting-owner');
  }finally{f.cleanup();}
 }
});

test('a follow-up agent question carries proof for its final text and audience',async()=>{
 const f=fixture();
 try{
  const ask='ASK_AGENT{"target":"bob","question":"compare"}';
  f.options.answer=async()=>ask;
  f.options.resolveDelegation=async(text,audience)=>{
   assert.equal(text,ask);
   assert.deepEqual([...audience].sort(),['alice','bob']);
   return {agentTarget:'bob',text:'@bob compare'};
  };
  const publish=f.options.publish;
  f.options.publish=async(s,r,ids,a,target)=>{
   assert.equal(target,'bob');
   await publish(s,r,ids,a);
  };
  await new ResourceRunner(f.options).handle(request,f.source,[f.source]);
  assert.equal(f.results[0].result.body,'@bob compare');
  assert.equal(f.store.listOwned('alice')[0].status,'completed');
 }finally{f.cleanup();}
});

test('messenger pending limit and a model limit after reading have separate notices',async()=>{
 const {ResourceAnswerError}=await import('../daemon/resource-runner.ts');
 for(const phase of ['request','answer']){
  const f=fixture();
  try{
   const api=f.options.api;
   f.options.api=async(url,method,body)=>{
    if(phase==='request'&&url.endsWith('/resources')&&method==='POST')throw Error('대기 자료 요청 한도를 넘었습니다');
    return api(url,method,body);
   };
   f.options.answer=async()=>{throw new ResourceAnswerError('Codex 제한 (429) · 45초 후 다시 요청해 주세요.');};
   await new ResourceRunner(f.options).handle(request,f.source,[f.source]);
   const answer=f.results.at(-1).result.body;
   assert.match(answer,phase==='request'?/메신저.*32건/:/Codex.*429.*45초/);
   assert.doesNotMatch(answer,/프로젝트 식별|공유 허용/);
   assert(!f.results.some(x=>x.ids.length));
  }finally{f.cleanup();}
 }
});
