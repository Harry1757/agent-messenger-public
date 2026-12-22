// Isolated preload for codex-recovery-browser.mjs. Never start an external model.
import child from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {PassThrough} from 'node:stream';
import {EventEmitter} from 'node:events';
import assert from 'node:assert/strict';
import {basename} from 'node:path';

const owner=basename(process.env.AGENT_MESSENGER_HOME);
const failures=new Set();
child.spawn=(_command,args)=>{
 assert.equal(args[0],'app-server');
 const p=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),kill(){this.emit('close');}});
 const send=m=>p.stdout.write(JSON.stringify(m)+'\n');
 let generation=0;
 p.stdin.on('data',line=>{
  const {id,method,params}=JSON.parse(String(line));
  if(method!=='turn/start'){
   if(method==='thread/start')assert.equal(params.model,'mock');
   return send({id,result:{userAgent:'codex/0.153.4 mock',config:{},thread:{id:'test'},model:'mock'}});
  }
  generation++;
  assert.ok(generation<=2);
  send({id,result:{}});
  const prompt=params.input[0].text;
  const folder=prompt.includes('@alice folder ');
  const final=owner==='alice'&&prompt.includes('20퍼센트');
  const fail=folder&&!prompt.includes('로컬 자료: pricing')||final&&prompt.includes('amount=10000');
  if(fail&&(!failures.has(prompt)||prompt.includes('@alice persistent '))){
   failures.add(prompt);
   send({method:'turn/completed',params:{turn:{status:'failed',error:{message:'last status: 429 Too Many Requests',retryAfterSeconds:1}}}});
   return;
  }
  const file=(operation,path)=>'FILE_OPERATION'+JSON.stringify({operation,project:'pricing',path});
  const summary=conclusion=>'SUMMARY'+JSON.stringify({conclusion,findings:[],nextSteps:[]});
  const text=folder?prompt.includes('amount=10000')?summary('10000원'):prompt.includes('rule.txt')?file('read','rule.txt'):file('list',''):
    owner==='bob'?prompt.includes('discount=20')?summary('할인율 20퍼센트'):file('read','rule.txt'):
    !final?'ASK_AGENT{"target":"bob","question":"쿠폰 할인율은 얼마인가요?"}':
    prompt.includes('amount=10000')?summary('8000원'):file('read','rule.txt');
  send({method:'item/completed',params:{item:{type:'agentMessage',text}}});
  send({method:'turn/completed',params:{turn:{status:'completed'}}});
 });
 return p;
};
syncBuiltinESMExports();
