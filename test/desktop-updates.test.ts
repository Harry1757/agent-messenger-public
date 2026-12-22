import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DownloadedUpdateHelper} from 'electron-updater/out/DownloadedUpdateHelper.js';
import {runInNewContext} from 'node:vm';
import {EventEmitter} from 'node:events';
import {transformSync} from 'esbuild';
const code=transformSync(readFileSync('desktop/updates.ts','utf8'),{loader:'ts',format:'cjs'}).code;
function fixture(ready:boolean){
 let installed=0,checks=0;const labels:string[]=[];
 const updater=Object.assign(new EventEmitter(),{setFeedURL:()=>{},checkForUpdates:async()=>{checks++;return {updateInfo:{version:'0.2.0'}};},quitAndInstall:()=>installed++});
 const module={exports:{} as any};
 runInNewContext(code,{module,exports:module.exports,process:{platform:'win32',env:{}},URL,console,
  require:(name:string)=>name==='electron-updater'?{autoUpdater:updater}:{
   app:{getVersion:()=> '0.2.0',isPackaged:false},
   dialog:{showMessageBox:async()=>({response:0})},Notification:class extends EventEmitter{show(){}},shell:{}
  }});
 const controller=module.exports.startUpdates({serverUrl:'http://localhost:3000',prepare:async()=>ready,changed:(s:string)=>labels.push(s)});
 return {controller,updater,labels,get installed(){return installed;},get checks(){return checks;}};
}
test('새 버전을 자동 다운로드하되 종료 시 자동 설치하지 않는다',async()=>{
 const f=fixture(false);await f.controller.check();assert.equal(f.checks,1);
 assert.equal((f.updater as any).autoDownload,true);assert.equal((f.updater as any).autoInstallOnAppQuit,false);
});
test('작업 중에는 업데이트 설치를 막고, 작업이 없을 때만 재시작한다',async()=>{
 for(const ready of [false,true]){
  const f=fixture(ready);f.updater.emit('update-downloaded');await f.controller.check();
  assert.equal(f.installed,ready?1:0);assert.equal(f.labels.at(-1),'업데이트 후 다시 시작');
 }
});
test('다운로드 진행과 실패가 메뉴에 표시된다',()=>{
 const f=fixture(false);f.updater.emit('download-progress',{percent:42.2});assert.match(f.labels.at(-1)!,/42%/);
 f.updater.emit('error',new Error('offline'));assert.match(f.labels.at(-1)!,/다시 시도/);
});

test('같은 업데이트만 캐시에서 재사용하고 버전·파일·체크섬 변경은 거절한다',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'messenger-update-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const helper=new DownloadedUpdateHelper(dir);
 const file=join(dir,'test.exe');
 const info={url:'test.exe',sha512:'sample',size:10};
 const version={version:'1.0.1',files:[info],releaseDate:'2026-01-01'};
 writeFileSync(file,'test');
 await helper.setDownloadedFile(file,null,version,{info},'test.exe',false);
 const verify=(release=structuredClone(version),candidate=structuredClone(info))=>
  helper.validateDownloadedPath(file,release,{info:candidate},console);
 assert.equal(await verify(),file);
 assert.equal(await verify({...version,version:'1.0.2'}),null);
 assert.equal(await verify({...version,files:[{...info,size:11}]}),null);
 assert.equal(await verify(version,{...info,sha512:'other'}),null);
 assert.equal(await verify(version,{...info,url:'other.exe'}),null);
 rmSync(file);
 assert.equal(await verify(),null);
});

test('공개 Mac 앱은 로컬 업데이트 서버를 조회하지 않고 요청 시 공개 릴리스만 연다', async()=>{
 const opened:string[]=[];
 const module={exports:{} as any};
 runInNewContext(code,{module,exports:module.exports,process:{platform:'darwin',env:{}},URL,console,
  require:(name:string)=>name==='electron-updater'?{}:{app:{isPackaged:true},shell:{openExternal:(url:string)=>opened.push(url)}}});
 const updates=module.exports.startUpdates({serverUrl:'http://localhost:3000'});
 assert.deepEqual(opened,[]);
 await updates.check();
 assert.deepEqual(opened,['https://github.com/Harry1757/agent-messenger-public/releases/latest']);
});
