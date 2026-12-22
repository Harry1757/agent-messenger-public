// Run with node --experimental-strip-types --experimental-sqlite test/codex-recovery-browser.mjs
// Real local server, isolated daemon processes and browser. Only model output is scripted.
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {chromium} from 'playwright';
import {openDb,upsertUser,createThread,addMessage,addThreadMember,listMessages} from '../server/db.ts';
import {TopicTasks} from '../server/topic-tasks.ts';
import {buildApp} from '../server/routes.ts';
import {ShareRoots} from '../daemon/share-roots.ts';

const root=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'messenger-limit-test-')));
const db=openDb(':memory:');
const server=buildApp(db,{securityLock:true}).listen(0,'127.0.0.1');
await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({channel:'chrome'});
const children=[];
const users=['alice','bob'];
const errors=[];
async function until(check){
 for(let i=0;i<180;i++){
  const value=await check();
  if(value)return value;
  await wait(100);
 }
 throw Error('Test timed out');
}
try{
 const page=await browser.newPage({viewport:{width:1080,height:800}});
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(base+'/start.html');
 await page.getByText('웹에서 메신저 열기').click();
 await page.locator('#signupName').fill('reader');
 await page.locator('#signupPassword').fill('only-a-test-password');
 await page.locator('#signupForm button').click();
 await page.locator('#tokenReveal').waitFor();
 const token=await page.locator('#revealedToken').innerText();
 await page.locator('#continueBtn').click();
 await page.locator('#newThreadBtn').waitFor();
 console.log('PASS fresh signup and inbox');
 for(const name of users){
  upsertUser(db,name,'test-'+name);
  const home=join(root,name);
  const project=join(home,'pricing');
  fs.mkdirSync(project,{recursive:true});
  fs.writeFileSync(join(project,'rule.txt'),name==='alice'?'amount=10000':'discount=20');
  new ShareRoots(home,name).register(project,'directory',['alice','bob','reader']);
  fs.writeFileSync(join(home,'auth.json'),'{}');
  fs.writeFileSync(join(home,'config.json'),JSON.stringify({
   serverUrl:base,token:'test-'+name,agentName:name,workspace:project,command:'codex',tool:'codex',model:'mock'
  }));
  const child=fork(resolve('daemon/main.ts'),[],{
   execArgv:['--experimental-strip-types','--import',new URL('./fixtures/codex-recovery.mjs',import.meta.url).href],
   env:{HOME:home,USERPROFILE:home,PATH:home,CODEX_HOME:home,AGENT_MESSENGER_HOME:home},
   silent:true
  });
  children.push(child);
  child.stderr.on('data',data=>process.stderr.write(data));
  await until(()=>child.stdout.read()?.toString().includes('구독 시작'));
 }
 const api=async(path,body)=>{
  const r=await fetch(base+'/api/'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
  assert.equal(r.ok,true,path+' '+r.status);
  return r.json();
 };
 for(const scenario of ['folder','coupon','persistent']){
  const thread=createThread(db,scenario,'reader');
  for(const name of users)addThreadMember(db,thread.id,name);
  const path='threads/'+thread.id;
  const body='@alice '+scenario+' '+(scenario==='folder'?'이 폴더의 금액을 알려 주세요':'쿠폰 할인 후 결제 금액을 비교해 주세요');
  await api(path+'/messages',{authorType:'human',kind:'text',body});
  const history=()=>listMessages(db,thread.id,'reader');
  const expected=scenario==='folder'?'10000원':scenario==='coupon'?'8000원':'Codex 제한 (429)';
  try{
   await until(()=>history().at(-1)?.body.includes(expected));
  }catch(error){console.error(scenario,history().map(m=>m.body.slice(0,120)));throw error;}
  await wait(250);
  const rows=history();
  assert.equal(rows.filter(m=>m.authorType==='human').length,1);
  assert.equal(rows.filter(m=>m.agentAction==='request').length,scenario==='folder'?0:1);
  assert.equal(rows.filter(m=>m.agentAction==='reply').length,scenario==='folder'?0:1);
  assert.equal(rows.filter(m=>m.kind==='decision_request').length,0);
  assert.equal(rows.filter(m=>m.body.includes('⚠️')).length,scenario==='persistent'?1:0);
  const tasks=await api(path+'/tasks');
  assert.ok(tasks.every(t=>t.attempts===1&&['completed','failed'].includes(t.state)));
  const resources=await api(path+'/resources');
  assert.equal(resources.length,2);
  assert.ok(resources.every(r=>['completed','failed'].includes(r.status)));
  if(scenario==='persistent'){
   await page.goto(base+'/#thread='+thread.id);
   await page.reload();
   const button=page.getByRole('button',{name:'내 원래 질문 불러오기'});
   await button.waitFor({timeout:5000});
   await page.locator('#input').fill('draft');
   await button.click();
   await page.getByText(/작성 중인 내용을 먼저/).waitFor();
   assert.equal(await page.locator('#input').inputValue(),'draft');
   await page.locator('#input').fill('');
   await button.click();
   await page.getByText(/아직 전송하지 않았습니다/).waitFor();
   assert.equal(await page.locator('#input').inputValue(),body);
   assert.equal(history().length,rows.length);
  }
  console.log('PASS',scenario,rows.length,'messages',resources.length,'resources',tasks.map(t=>t.state));
 }
 const privateThread=createThread(db,'private','reader');
 const own={threadId:privateThread.id,author:'reader',privateTo:'reader',kind:'text'};
 const question=addMessage(db,{...own,authorType:'human',body:'@reader 비공개 질문'});
 const store=new TopicTasks(db);
 const proof=store.begin('reader',privateThread.id,question.id).task;
 const failure=addMessage(db,{...own,authorType:'agent',body:'⚠️ 에이전트 실행 실패: Codex 제한 (429)'});
 store.finish('reader',privateThread.id,proof,'failed',failure.id);
 await page.goto(base+'/#thread='+privateThread.id);
 await page.reload();
 await page.getByRole('button',{name:'내 원래 질문 불러오기'}).click({timeout:5000});
 await page.getByText(/아직 전송하지 않았습니다/).waitFor();
 assert.equal(await page.locator('#privateToggle').getAttribute('aria-pressed'),'true');
 assert.equal(await page.locator('#input').inputValue(),question.body);
 assert.equal(listMessages(db,privateThread.id,'reader').length,2);
 console.log('PASS private draft without resending');
 assert.deepEqual(errors,[]);
}finally{
 for(const child of children)if(child.exitCode===null)child.kill();
 await browser.close();
 server.closeAllConnections();server.close();db.close();
 fs.rmSync(root,{recursive:true,force:true});
}
