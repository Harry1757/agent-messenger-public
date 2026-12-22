import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import child from 'node:child_process';
import fs from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {codexLimitNotice} from '../daemon/codex-limit.ts';
import {chatCodex} from '../daemon/chat-codex.ts';

test('unknown 429 never infers a weekly limit from a partially used window',()=>{
 const msg=codexLimitNotice('exceeded retry limit, last status: 429 Too Many Requests',
   {primary:{usedPercent:27,resetsAt:1999000000,windowDurationMins:10080}},0)!;
 assert.match(msg,/Codex.*429.*종류 미제공.*시각이 제공되지.*메신저/);
 assert.doesNotMatch(msg,/주간|UTC/);
 assert.equal(codexLimitNotice('network timeout'),undefined);
 assert.equal(codexLimitNotice('file 429.txt'),undefined);
});
test('explicit retry delay and exhausted window use only supplied information',()=>{
 const error={codexErrorInfo:{responseTooManyFailedAttempts:{httpStatusCode:429}},additionalDetails:'Retry-After: 45 private-data'};
 const msg=codexLimitNotice(error,{rateLimitReachedType:'workspace_member_usage_limit_reached'})!;
 assert.match(msg,/구성원 사용량.*45초/);
 assert.doesNotMatch(msg,/private-data/);
 assert.match(codexLimitNotice({message:'HTTP 429. Try again in 2 minutes'})!,/120초/);
 assert.match(codexLimitNotice({message:'HTTP 429. Try again in 500ms'})!,/1초/);
 const usage={codexErrorInfo:'usageLimitExceeded'};
 assert.match(codexLimitNotice(usage,{primary:{usedPercent:100,windowDurationMins:10080,resetsAt:3600}},0)!,/주간.*01:00:00 UTC/);
 assert.doesNotMatch(codexLimitNotice(usage,{primary:{usedPercent:100,resetsAt:3600}},4000000)!,/UTC/);
 assert.match(codexLimitNotice({codexErrorInfo:'rateLimitExceeded',message:'Try again in 1.5 seconds'})!,/2초/);
});

test('mock Codex protocol handles transient, terminal and RPC limits without resubmitting',async t=>{
 let mode='retry',starts=0;
 // No real credentials or model process in this test.
 t.mock.method(fs,'copyFile',async (_from:string,to:string)=>fs.writeFile(to,'{}'));
 t.mock.method(child,'spawn',()=>{
  const proc=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),kill(){this.emit('close');}});
  const send=(m:unknown)=>proc.stdout.write(JSON.stringify(m)+'\n');
  proc.stdin.on('data',line=>{
   const {id,method}=JSON.parse(String(line));
   if(method==='turn/start'){
    starts++;
    if(mode==='rpc'){send({id,error:{code:429,message:'private',data:{retryAfterSeconds:19}}});return;}
    send({id,result:{}});
    send({method:'error',params:{willRetry:true,error:{message:'HTTP 429'}}});
    if(mode==='retry'){
     send({method:'item/completed',params:{item:{type:'agentMessage',text:'recovered'}}});
     send({method:'turn/completed',params:{turn:{status:'completed'}}});
    }else{
     send({method:'account/rateLimits/updated',params:{rateLimits:{limitId:'codex',rateLimitReachedType:'workspace_owner_credits_depleted'}}});
     send({method:'error',params:{willRetry:false,error:{message:'HTTP 429 private'}}});
     send({method:'turn/completed',params:{turn:{status:'failed',error:{message:'generic'}}}});
    }
   }else send({id,result:{userAgent:'codex/0.153.4 mock',config:{},thread:{id:'test'},model:'test'}});
  });
  return proc;
 });
 syncBuiltinESMExports();
 try{
  for(mode of ['retry','failure','rpc']){
   const result=await chatCodex(process.execPath,process.cwd(),'mock');
   if(mode==='retry'){assert.equal(result.text,'recovered');assert.equal(result.ok,true);}
   else{
    assert.equal(result.failureKind,'codex-limit');
    assert.match(result.error!,mode==='rpc'?/19초/:/소유자 크레딧 소진/);
    assert.doesNotMatch(result.error!,/private/);
   }
  }
  assert.equal(starts,3);
 }finally{t.mock.restoreAll();syncBuiltinESMExports();}
});
