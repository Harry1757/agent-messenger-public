import {createPublicKey} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

export const githubSetupHelp='GitHub 조회에는 팀 서버 전용 github-server.json이 필요합니다. 설치 안내에 따라 신뢰하는 운영자의 공개키와 서버 주소를 확인한 뒤 앱을 다시 시작하세요. 일반 대화는 계속 사용할 수 있습니다.';

// Trust comes from the local operator-provided file, never from a remote message or challenge.
export function githubServerKey(home:string,serverUrl:string){
 try{
  const origin=new URL(serverUrl);
  if(serverUrl!==origin.origin || !(origin.protocol==='https:' ||
    (origin.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(origin.hostname))))return null;
  const pin=JSON.parse(readFileSync(join(home,'github-server.json'),'utf8'));
  if(pin.serverUrl!==origin.origin||typeof pin.publicKey!=='string'||!pin.publicKey.startsWith('-----BEGIN PUBLIC KEY-----'))return null;
  const key=createPublicKey(pin.publicKey);
  if(key.asymmetricKeyType!=='rsa'||(key.asymmetricKeyDetails?.modulusLength??0)<2048)return null;
  return key;
 }catch{return null;}
}
