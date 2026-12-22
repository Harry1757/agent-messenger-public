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

// Only return known categories and validated times. Error details may contain private data.
export function codexLimitNotice(error:any, snapshot?:LimitSnapshot, now=Date.now()):string|undefined {
  const info=error?.codexErrorInfo??error?.data?.codexErrorInfo;
  const message=typeof error==='string'?error:String(error?.message??'');
  const status=error?.httpStatusCode??error?.data?.httpStatusCode;
  const details=[message,error?.additionalDetails].filter(x=>typeof x==='string').join(' ');
  const http429=status===429||error?.code===429||
    (info&&typeof info==='object'&&Object.values(info).some((v:any)=>v?.httpStatusCode===429))||
    /\b429\s+too many requests\b|\b(?:status(?: code)?|http)\s*[:=]?\s*429\b/i.test(details);
  const category=info==='usageLimitExceeded'?'사용량 한도 도달':info==='rateLimitExceeded'?'요청 한도 도달':undefined;
  if(!http429&&!category)return;
  const limits=snapshot?.limitId && snapshot.limitId!=='codex'?undefined:snapshot;
  const reason=reasons.get(limits?.rateLimitReachedType??'')??category??'세부 제한 종류 미제공';
  const header=/\bretry-after\s*:\s*(\d+)(?=\s|$|[.,;](?!\d))/i.exec(details);
  const delay=/\b(?:try again|retry) in\s+(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|seconds?|m|minutes?|h|hours?)\b/i.exec(details);
  const unit=delay?.[2].toLowerCase()??'';
  const factor=unit==='ms'||unit.startsWith('milli')?0.001:unit.startsWith('m')?60:unit.startsWith('h')?3600:1;
  const seconds=Number(error?.retryAfterSeconds??error?.data?.retryAfterSeconds??header?.[1]??(Number(delay?.[1])*factor));
  const windows=[limits?.primary,limits?.secondary].filter((w):w is WindowInfo=>!!w&&w.usedPercent>=100);
  const resets=windows.flatMap(w=>{
    const at=Number(w.resetsAt)*1000;
    if(!Number.isSafeInteger(at)||at<=now||at>8640000000000000)return [];
    const label=w.windowDurationMins===10080?'주간':w.windowDurationMins===300?'5시간':'사용량';
    return [label+' 한도 초기화 예정 '+new Date(at).toISOString().replace('T',' ').replace('.000Z',' UTC')];
  });
  const retry=Number.isFinite(seconds)&&seconds>0&&seconds<=31536000?
    Math.ceil(seconds)+'초 후 다시 요청해 주세요.':
    resets.length?resets.join(', ')+'. 초기화 후 다시 확인해 주세요.':
    '재시도 가능 시각이 제공되지 않았습니다. Codex 사용 한도를 확인한 뒤 다시 요청해 주세요.';
  return 'Codex 제한'+(http429?' (429)':'')+' · '+reason+'. '+retry+' 메신저의 자동 대화·자료 요청 제한과는 별개입니다.';
}
