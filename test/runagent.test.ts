import {test} from 'node:test';import assert from 'node:assert/strict';
import {chatClaudeArgs,runAgent} from '../daemon/agent.ts';
test('Claude chat removes tools, customizations and old session/workspace inheritance',()=>{
 const args=chatClaudeArgs({tool:'claude',command:'claude',cwd:'/private',sessionId:'old',threadId:'t',prompt:'p',systemPrompt:'s',addDirs:['/'],model:'sonnet'});
 assert.equal(args[args.indexOf('--tools')+1],'');for(const flag of ['--safe-mode','--restricted','--strict-mcp-config','--no-session-persistence'])assert(args.includes(flag));assert(!args.includes('--resume'));assert(!args.includes('--add-dir'));
});
test('unsupported agent fails closed',async()=>{const r=await runAgent({tool:'other',command:'other',cwd:'/',sessionId:null,threadId:'t',prompt:'p',systemPrompt:'s',addDirs:[]});assert.equal(r.ok,false);assert.equal(r.text,'');});

const opts={tool:'codex',command:'codex',cwd:'',sessionId:null,threadId:'test',prompt:'compare both',systemPrompt:'rules',addDirs:[]};
const file='FILE_OPERATION{"operation":"list","project":"pricing","path":""}';
const ask='ASK_AGENT{"target":"민지","question":"catalog 금액은?"}';
const output=(text:string)=>({ok:true,text,costUsd:0,sessionId:null,error:null});
test('corrects mixed commands in either order before routing and does not replay rejected content',async()=>{
 for(const mixed of [file+'\n'+ask,ask+'\r\n'+file]){
  const prompts:string[]=[];
  const result=await runAgent(opts,async options=>{
   prompts.push(options.prompt);
   return output(prompts.length===1?mixed:ask);
  });
  assert.equal(result.text,ask);
  assert.equal(prompts.length,2);
  assert.match(prompts[1],/compare both.*\n.*한 건/);
  assert(!prompts[1].includes('pricing'));
 }
});
test('failed command repair stops without returning executable text or retrying a rate limit',async()=>{
 let calls=0;
 const result=await runAgent(opts,async()=>{calls++;return output(file+'\n'+ask);});
 assert.equal(calls,2);
 assert.equal(result.failureKind,'command-format');
 assert.equal(result.text,'');
 const limited=await runAgent(opts,async()=>{calls++;return {...output(''),ok:false,failureKind:'codex-limit',error:'Codex 제한'};});
 assert.equal(limited.failureKind,'codex-limit');
 assert.equal(calls,3);
});

test('Claude 로그인 실패는 안전 옵션 오류와 분리하고 원문을 노출하지 않는다',async t=>{
 const child=await import('node:child_process');
 const {syncBuiltinESMExports}=await import('node:module');
 const fake=t.mock.method(child.default,'execFile',(_cmd,_args,_options,done)=>{
  done(Error('exit 1'),'Not logged in · Please run /login','private-test-value');
  return {};
 });
 syncBuiltinESMExports();
 try{
  const result=await runAgent({tool:'claude',command:'mock-claude',cwd:process.cwd(),sessionId:null,threadId:'test',prompt:'hello',systemPrompt:'',addDirs:[]});
  assert.equal(result.failureKind,'authentication');
  assert.match(result.error!,/USER.*claude auth status.*claude auth login/);
  assert.doesNotMatch(result.error!,/private-test-value/);
  assert.equal(fake.mock.callCount(),1);
 }finally{t.mock.restoreAll();syncBuiltinESMExports();}
});
