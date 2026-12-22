// Pass a disposable copy of the built .app. No production server, account or AI calls.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {once} from 'node:events';
import {execFileSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as wait} from 'node:timers/promises';
import {_electron} from 'playwright';
import {openDb} from '../server/db.ts';
import {buildApp} from '../server/routes.ts';

assert.equal(process.platform,'darwin');
assert.ok(process.argv[2]?.endsWith('.app'));
const contents=resolve(process.argv[2],'Contents');
const executablePath=join(contents,'MacOS','Agent Messenger');
const unpacked=join(contents,'Resources','app.asar.unpacked');
assert.ok(fs.existsSync(join(contents,'Resources','app.asar')));
const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'messenger-package-')));
const project=join(home,'테스트 폴더');
const log=join(home,'desktop-daemon.log');
const env={PATH:'/usr/bin:/bin',HOME:home,ZDOTDIR:home,CFFIXED_USER_HOME:home,
 CODEX_HOME:home,GH_CONFIG_DIR:home,XDG_CONFIG_HOME:home,AGENT_MESSENGER_HOME:home};
const db=openDb(':memory:');
const server=buildApp(db,{securityLock:true}).listen(0,'127.0.0.1');
await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
async function until(check){
 for(let i=0;i<100;i++){if(await check())return;await wait(100);}
 throw Error('Timed out waiting for packaged daemon');
}
try{
 fs.writeFileSync(join(home,'.zlogin'),'export PATH=/usr/bin:/bin\n');
 fs.mkdirSync(project);
 fs.writeFileSync(join(project,'rule.txt'),'sample');
 const helper=join(unpacked,'desktop-dist/native/safe-files');
 const codex=join(unpacked,'node_modules/@openai/codex-darwin-arm64/vendor/aarch64-apple-darwin/bin/codex');
 assert.equal(execFileSync(helper,[project,'rule.txt','read','262144'],{env,encoding:'utf8'}),'sample');
 assert.match(execFileSync(codex,['--version'],{env,encoding:'utf8'}),/codex-cli/);
 console.log('PASS native read and bundled Codex');
 const account={name:'tester',password:'only-for-this-test'};
 const signup=await fetch(base+'/api/signup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(account)});
 const {token}=await signup.json();
 assert.ok(token);
 const online=async()=>{
  const res=await fetch(base+'/api/agents',{headers:{Authorization:'Bearer '+token}});
  const {agents}=await res.json();
  return agents.some(a=>a.user===account.name&&a.online&&a.availableTools.includes('codex')&&a.connections.resourceAccess&&a.connections.connected===1);
 };
 for(const first of [true,false]){
  const app=await _electron.launch({executablePath,args:['--user-data-dir='+join(home,'profile')],env,timeout:15000});
  try{
   await app.evaluate(({app,dialog,Notification},folder)=>{
    if(!app.isPackaged)throw Error('Expected packaged app');
    // Never clear the user's notification history or use an interactive file picker.
    Notification.removeAll=()=>{};
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[folder]});
    dialog.showMessageBox=async()=>({response:0,checkboxChecked:false});
   },project);
   let page=await app.firstWindow({timeout:10000});
   if(first){
    assert.equal(await page.locator('#server').inputValue(),'http://localhost:3000');
    assert.equal(await page.locator('#tool').inputValue(),'codex');
    await page.locator('#server').fill(base);
    await page.locator('#name').fill(account.name);
    await page.locator('#password').fill(account.password);
    await page.locator('#choose').click();
    await page.waitForFunction(folder=>document.querySelector('#folder').value===folder,project);
    const next=app.waitForEvent('window',{timeout:10000});
    await page.locator('#submit').click();
    page=await next;
   }
   await page.locator('#newThreadBtn').waitFor({timeout:10000});
   assert.equal(new URL(page.url()).origin,base);
   await until(online);
   const state=await page.evaluate(first=>first?window.desktopMessenger.sharingAdd({workFolder:true}):window.desktopMessenger.sharingList(),first);
   assert.equal(state.policies.length,1);
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());
   await wait(500);
   assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isVisible()),false);
   assert.ok(await online());
   console.log('PASS',first?'setup and sharing':'relaunch and saved settings','+ background daemon');
  }finally{await app.close();}
  await until(async()=>!await online());
 }
 assert.equal(fs.readFileSync(log,'utf8').split('구독 시작').length-1,2);
} catch(error){
 if(fs.existsSync(log))console.error(fs.readFileSync(log,'utf8').slice(-1200));
 throw error;
} finally{
 server.closeAllConnections();server.close();db.close();
 fs.rmSync(home,{recursive:true,force:true});
}
