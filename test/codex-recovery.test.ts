import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import child from 'node:child_process';
import fs from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {codexLimit} from '../daemon/codex-limit.ts';
import {chatCodex} from '../daemon/chat-codex.ts';

test('only transient Codex 429s with a bounded, understood wait are eligible',()=>{
 const error={code:429};
 assert.equal(codexLimit(error,{secondary:{usedPercent:33}})?.waitMs,10000);
 assert.equal(codexLimit({...error,data:{retryAfterSeconds:4}})?.waitMs,4000);
 assert.equal(codexLimit({...error,headers:{'Retry-After':'Wed, 21 Oct 2015 07:28:00 GMT'}},undefined,Date.parse('2015-10-21T07:27:47Z'))?.waitMs,13000);
 assert.equal(codexLimit({...error,message:'Retry-After: 5',retryAfterMs:12000})?.waitMs,12000);
 assert.equal(codexLimit({...error,data:{retry_after_ms:3500}})?.waitMs,3500);
 for(const e of [
  {...error,data:{retry_after:61}},{...error,data:{code:'insufficient_credits'}},
  {...error,data:{retry_after_seconds:42}},
  {code:503},{...error,code:403},{...error,retryAfterSeconds:31},
  {...error,message:'Retry-After: unknown'}, {...error,message:'Try again in 2 days'},
  {...error,message:'Try again at 11:00'}, {...error,message:'insufficient_quota'},
  {...error,data:{code:'workspace_member_credits_depleted'}},
  {...error,codexErrorInfo:'usageLimitExceeded'}, {...error,codexErrorInfo:'rateLimitExceeded'},
  {...error,message:'Your weekly limit has been reached'},
 ])assert.equal(codexLimit(e)?.waitMs,undefined,JSON.stringify(e));
 for(const snapshot of [{primary:{usedPercent:100}},{rateLimitReachedType:'workspace_owner_credits_depleted'},
  {rateLimitReachedType:'workspace_member_usage_limit_reached'}]){
  assert.equal(codexLimit(error,snapshot)?.waitMs,undefined);
 }
});

test('simulated Codex sessions retry generation once, never re-dispatch partial output or switch runtimes',async t=>{
 let mode='',turns:string[]=[],models:string[]=[],spawns=0,stopped=false;
 t.mock.method(fs,'copyFile',async (_from:string,to:string)=>fs.writeFile(to,'{}'));
 t.mock.method(child,'spawn',()=>{
  spawns++;
  const proc=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),kill(){this.emit('close');}});
  const send=(m:unknown)=>proc.stdout.write(JSON.stringify(m)+'\n');
  proc.stdin.on('data',line=>{
   const {id,method,params}=JSON.parse(String(line));
   if(method==='thread/start'){
    models.push(params.model);
    send({id,result:{thread:{id:String(models.length)},model:mode==='switch'&&models.length>1?'other':'same'}});
   }else if(method==='turn/start'){
    turns.push(params.input[0].text);
    if(mode==='rpc'&&turns.length===1){send({id,error:{code:429,retryAfterSeconds:1}});return;}
    send({id,result:{}});
    const event=(method:string,data:object)=>send({method,params:{threadId:params.threadId,...data}});
    if(turns.length===1||mode==='repeat'){
     event('item/completed',{item:{type:'agentMessage',text:'ASK_AGENT{"target":"wrong","question":"never send"}'}});
     const error={message:'HTTP 429 private-data',retryAfterSeconds:mode==='long'?90:1};
     if(mode==='credit')send({method:'account/rateLimits/updated',params:{rateLimits:{rateLimitReachedType:'workspace_owner_credits_depleted'}}});
     if(mode==='early')event('error',{willRetry:true,error:{message:'HTTP 429',retryAfterSeconds:90}});
     event('error',{willRetry:false,error});
     event('turn/completed',{turn:{status:mode==='interrupted'?'interrupted':'failed',error:{message:'failed'}}});
     if(mode==='stop')setTimeout(()=>{stopped=true;},25);
    }else{
     send({method:'item/completed',params:{threadId:'1',item:{type:'agentMessage',text:'old'}}});
     send({method:'turn/completed',params:{threadId:'1',turn:{status:'completed'}}});
     event('item/completed',{item:{type:'agentMessage',text:'verified answer'}});
     event('turn/completed',{turn:{status:'completed'}});
    }
   }else send({id,result:{userAgent:'codex/0.153.4 mock',config:{}}});
  });
  return proc;
 });
 syncBuiltinESMExports();
 try{
  for(mode of ['first','rpc','repeat','long','early','credit','stop','interrupted','cancelledResource','switch','used']){
   turns=[];models=[];spawns=0;stopped=false;
   const prompt=mode==='first'?'이 폴더의 내용을 설명해 주세요':'쿠폰 두 파일의 확인 결과로 최종 금액을 계산해 주세요';
   const guard={used:mode==='used',stopped:()=>stopped,validate:async()=>mode!=='cancelledResource'};
   const start=Date.now();
   const result=await chatCodex(process.execPath,process.cwd(),prompt,'same',guard);
   assert.equal(spawns,1);
   assert.ok(models.every(m=>m==='same'));
   const twice=['first','rpc','repeat'].includes(mode);
   assert.deepEqual(turns,twice?[prompt,prompt]:[prompt],mode);
   if(twice)assert.ok(Date.now()-start>=990);
   if(mode==='first'||mode==='rpc')assert.equal(result.text,'verified answer');
   else{
    assert.equal(result.text,'');
    assert.equal(result.failureKind,['stop','interrupted'].includes(mode)?'cancelled':'codex-limit');
    assert.doesNotMatch(result.error!,/private-data|ASK_AGENT/);
    if(mode==='repeat')assert.match(result.error!,/재시도 1회/);
    if(mode==='long'||mode==='early')assert.match(result.error!,/90초/);
   }
  }
 }finally{t.mock.restoreAll();syncBuiltinESMExports();}
});
