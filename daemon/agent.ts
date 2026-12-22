import {codexRuntime} from './codex-runtime.ts';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chatCodex,type RetryGuard} from './chat-codex.ts';
import {runCommand} from './process.ts';
import {getAdapter} from './adapters/index.ts';
import type { AdapterArgs, AdapterResult } from './adapters/index.ts';
export type { AdapterArgs, AdapterResult };
export interface RunOptions extends AdapterArgs {tool:string;command:string;cwd:string;retry?:RetryGuard;}
export function chatClaudeArgs(o:RunOptions):string[]{
 return ['--safe-mode','--restricted','--strict-mcp-config','--tools','','--no-session-persistence','--output-format','json',...(o.model?['--model',o.model]:[]),'--system-prompt',o.systemPrompt,'-p',o.prompt];
}
/** Fresh conversation-only process; never attach a user project or an old CLI session. */
async function runOnce(o:RunOptions):Promise<AdapterResult>{
 const cwd=await mkdtemp(join(tmpdir(),'messenger-chat-'));
 try{
  if(o.tool==='codex')return await chatCodex(codexRuntime(),cwd,`${o.systemPrompt}\n\n${o.prompt}`,o.model,o.retry);
  if(o.tool!=='claude')throw Error('지원하지 않는 대화 도구입니다');
  const r=await runCommand(o.command,chatClaudeArgs(o),{cwd,timeout:180000});
  const parsed=getAdapter('claude').parseOutput(r.stdout||r.stderr);
  if(r.error&&/not logged in|please run \/login/i.test(r.stdout+'\n'+r.stderr)){
   return {ok:false,text:'',costUsd:0,sessionId:null,error:'Claude 로그인이 필요합니다. 실행 환경의 USER를 확인하고 터미널에서 claude auth status 확인 후 claude auth login을 실행하세요.',failureKind:'authentication'};
  }
  if(r.error)return {ok:false,text:'',costUsd:0,sessionId:null,error:'Claude 대화 실행 실패. 안전한 대화 옵션을 지원하는 최신 CLI인지 확인해 주세요.'};
  return {...parsed,sessionId:null};
 }catch(e){return {ok:false,text:'',costUsd:0,sessionId:null,error:(e as Error).message};}
 finally{
  try{await rm(cwd,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
  catch{console.error('[정리 지연] 임시 작업 폴더 정리를 미뤘습니다. 답변 결과는 유지합니다');}
 }
}

function malformedCommand(text:string):boolean {
 const value=text.trim();
 const prefix=/^(FILE_OPERATION|ASK_AGENT)/.exec(value)?.[1];
 if(!prefix)return false;
 try{
  const data=JSON.parse(value.slice(prefix.length));
  if(!data||typeof data!=='object'||Array.isArray(data))return true;
  if(prefix==='ASK_AGENT')return typeof data.target!=='string'||!data.target.trim()||
    typeof data.question!=='string'||!data.question.trim()||data.question.length>2000;
  return typeof data.operation!=='string'||typeof data.project!=='string'||typeof data.path!=='string';
 }catch{return true;}
}

// Retry the model once, before dispatch. Never execute a prefix of a mixed response.
export async function runAgent(o:RunOptions, run=runOnce):Promise<AdapterResult>{
 const first=await run(o);
 if(!first.ok||!malformedCommand(first.text))return first;
 const correction='직전 명령 형식이 잘못되어 그 응답의 명령은 하나도 실행되지 않았습니다. 원래 질문을 유지하고 필요한 다음 명령 한 건만 JSON 객체 하나로 출력하세요. 다른 담당자의 확인이 아직 필요하면 ASK_AGENT 한 건을 먼저 요청하세요. 이미 받은 답변은 다시 요청하지 마세요.';
 const fixed=await run({...o,prompt:o.prompt+'\n'+correction});
 if(!fixed.ok||!malformedCommand(fixed.text))return fixed;
 return {...fixed,ok:false,text:'',error:'에이전트 명령 형식 오류입니다. 한 건씩 다시 요청했지만 형식이 맞지 않아 해당 명령을 실행하지 않았습니다.',failureKind:'command-format'};
}
