const reasons = new Map<string,string>([
  ['rate_limit_reached', '요청 한도 도달'],
  ['workspace_owner_credits_depleted', '워크스페이스 소유자 크레딧 소진'],
  ['workspace_member_credits_depleted', '워크스페이스 구성원 크레딧 소진'],
  ['workspace_owner_usage_limit_reached', '워크스페이스 소유자 사용량 한도 도달'],
  ['workspace_member_usage_limit_reached', '워크스페이스 구성원 사용량 한도 도달'],
]);

interface WindowInfo { usedPercent:number; resetsAt?:number|null; windowDurationMins?:number|null }
export interface LimitSnapshot {
  limitId?:string|null;
  primary?:WindowInfo|null;
  secondary?:WindowInfo|null;
  rateLimitReachedType?:string|null;
}

export interface CodexLimit {
  notice: string;
  // Missing means the caller must not retry automatically.
  waitMs?: number;
}

// An unrecognised wait instruction is not permission to fall back to a shorter delay.
function waitHint(error:any, details:string, now:number) {
  const waits:number[]=[];
  const add=(value:unknown, factor=1000)=>{
    const raw=String(value).trim();
    waits.push(/^\d+(?:\.\d+)?$/.test(raw)?Math.ceil(Number(raw)*factor):NaN);
  };
  for(const source of [error,error?.data]){
    if(source?.retryAfterSeconds!=null)add(source.retryAfterSeconds);
    if(source?.retry_after_seconds!=null)add(source.retry_after_seconds);
    if(source?.retry_after_ms!=null)add(source.retry_after_ms,1);
    if(source?.retry_after!=null)details+='\nRetry-After: '+source.retry_after;
    if(source?.retryAfterMs!=null)add(source.retryAfterMs,1);
    if(source?.retryAfter!=null)details+='\nRetry-After: '+source.retryAfter;
    if(source?.retryAt!=null||source?.retryAtMs!=null||source?.reset_at!=null||source?.resets_at!=null||source?.retry_at!=null||source?.resetAt!=null)waits.push(NaN);
    const header=source?.headers?.['retry-after']??source?.headers?.['Retry-After'];
    if(header!=null)details+='\nRetry-After: '+header;
  }
  for(const match of details.matchAll(/\bretry-after\s*:\s*([^\r\n]*)/gi)){
    const value=match[1];
    const date=/^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT/i.exec(value);
    if(date)waits.push(Math.max(0,Date.parse(date[0])-now));
    else add(/^(\d+(?:\.\d+)?)(?=\s|$|[,;]|\.(?!\d))/.exec(value)?.[1]);
  }
  for(const match of details.matchAll(/\b(?:try again|retry) in\s+([^\r\n]*)/gi)){
    const value=/^(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|seconds?|m|minutes?|h|hours?)\b(?!\s*(?:and\s+)?\d)/i.exec(match[1]);
    const unit=value?.[2].toLowerCase()??'';
    add(value?.[1],unit==='ms'||unit.startsWith('milli')?1:unit.startsWith('m')?60000:unit.startsWith('h')?3600000:1000);
  }
  if(/\b(?:try again|retry) (?:at|after|on)\b/i.test(details))waits.push(NaN);
  return waits.length?Math.max(...waits):undefined;
}

// Never return raw error details. They may contain paths, account data or prompts.
export function codexLimit(error:any, snapshot?:LimitSnapshot, now=Date.now()):CodexLimit|undefined {
  const info=error?.codexErrorInfo??error?.data?.codexErrorInfo;
  const message=typeof error==='string'?error:String(error?.message??'');
  const status=error?.httpStatusCode??error?.data?.httpStatusCode;
  const details=[message,error?.additionalDetails,error?.data?.message,error?.data?.additionalDetails].filter(x=>typeof x==='string').join('\n');
  const http429=Number(status)===429||Number(error?.code)===429||Number(error?.status)===429||
    (info&&typeof info==='object'&&Object.values(info).some((v:any)=>v?.httpStatusCode===429))||
    /\b429\s+too many requests\b|\b(?:status(?: code)?|http)\s*[:=]?\s*429\b/i.test(details);
  const limits=snapshot?.limitId && snapshot.limitId!=='codex'?undefined:snapshot;
  const type=error?.rateLimitReachedType??error?.data?.rateLimitReachedType??limits?.rateLimitReachedType??
    [error?.code,error?.data?.code,error?.type,error?.data?.type].find(code=>reasons.has(code));
  const codes=[type,error?.code,error?.data?.code,error?.type,error?.data?.type,info,details].join(' ');
  const hard=/insufficient[_ ]quota|quota[_ ](?:exceeded|exhausted)|credits?[_ ](?:depleted|exhausted)|(?:out of|insufficient|no remaining)[_ ]credits?|credit[_ ]balance[_ ]too[_ ]low|usage[_ ]?limit|(?:weekly|monthly|daily|billing|plan|spending|credit)[_ ]limit|limit (?:has been )?(?:reached|exceeded)|billing[_ ]hard[_ ]limit|(?:hit|reached|exceeded) (?:your |the )?(?:weekly |monthly |daily )?limit|한도 (?:소진|초과)|크레딧 소진/i.test(codes);
  const category=info==='usageLimitExceeded'?'사용량 한도 도달':info==='rateLimitExceeded'?'요청 한도 도달':undefined;
  if(!http429&&!category&&!hard&&!reasons.has(error?.code)&&!reasons.has(error?.data?.code))return;
  const windows=[limits?.primary,limits?.secondary].filter((w):w is WindowInfo=>!!w&&w.usedPercent>=100);
  const rate=/rate[_ ]limit[_ ](?:reached|exceeded)/i.test(codes);
  const reason=reasons.get(type)??category??(rate?'요청 한도 도달':hard?'사용량 또는 크레딧 제한':windows.length?'사용량 한도 도달':'세부 제한 종류 미제공');
  const wait=waitHint(error,details,now);
  const resets=windows.flatMap(w=>{
    const at=Number(w.resetsAt)*1000;
    if(!Number.isSafeInteger(at)||at<=now||at>8640000000000000)return [];
    const label=w.windowDurationMins===10080?'주간':w.windowDurationMins===300?'5시간':'사용량';
    return [label+' 한도 초기화 예정 '+new Date(at).toISOString().replace('T',' ').replace('.000Z',' UTC')];
  });
  const retry=resets.length?resets.join(', ')+'. 초기화 후 다시 확인해 주세요.':
    wait!==undefined&&Number.isFinite(wait)&&wait>0&&wait<=31536000000?
    Math.ceil(wait/1000)+'초 후 다시 요청해 주세요.':
    wait!==undefined?'대기 시간을 정확히 확인할 수 없습니다. Codex 안내를 확인한 뒤 다시 요청해 주세요.':
    '재시도 가능 시각이 제공되지 않았습니다. Codex 사용 한도를 확인한 뒤 다시 요청해 주세요.';
  const notice='Codex 제한'+(http429?' (429)':'')+' · '+reason+'. '+retry+' 메신저의 자동 대화·자료 요청 제한과는 별개입니다.';
  if(!http429||type||category||hard||rate||windows.length||/do not retry|cancelled|canceled|interrupted/i.test(codes)||
    (wait!==undefined&&(!Number.isFinite(wait)||wait>30000)))return {notice};
  return {notice,waitMs:Math.max(1000,wait??10000)};
}

export function codexLimitNotice(error:any,snapshot?:LimitSnapshot,now=Date.now()){
  return codexLimit(error,snapshot,now)?.notice;
}
