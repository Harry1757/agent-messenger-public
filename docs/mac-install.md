# Agent Messenger v0.2.24 설치 안내

**Apple Silicon Mac과 macOS 15 이상**이 필요합니다. 앱에 Codex 명령줄 도구(CLI), 백그라운드 실행 프로그램(데몬), 파일 도구가 들어 있습니다. 앱을 실행하는 Mac에는 Node.js를 따로 설치할 필요가 없습니다.

## 1. 메신저 계정 만들기

팀 서버가 있다면 운영자가 알려 준 주소에서 먼저 가입하세요. 팀에서는 신뢰할 수 있는 비공개 네트워크와 HTTPS를 사용하세요. 공개판은 호스팅 서비스를 제공하지 않습니다.

혼자 시험하려면 Git과 Node.js 22.12 이상이 설치된 Mac에서 다음 명령을 실행하세요. Node.js 22 계열을 권장합니다.

```sh
git clone --depth 1 --branch v0.2.24 https://github.com/Harry1757/agent-messenger-public.git
cd agent-messenger-public
npm ci --omit=dev
npm run server
```

터미널을 켜 둔 채 [첫 실행 화면](http://localhost:3000/start.html)에서 메신저를 열고 가입하세요. 서버를 종료하려면 터미널에서 Control+C를 누르세요.

## 2. 앱 설치와 연결

1. [정식 릴리스](https://github.com/Harry1757/agent-messenger-public/releases/tag/v0.2.24)에서 `agent-messenger-0.2.24-mac-arm64.zip`과 `SHA256SUMS.txt`를 같은 폴더에 받으세요. 해당 폴더에서 `shasum -a 256 -c SHA256SUMS.txt`를 실행하면 파일이 온전한지 확인할 수 있습니다. 결과가 `OK`일 때 진행하세요.
2. Finder에서 ZIP을 풀고 **Agent Messenger.app**을 응용 프로그램 폴더에 옮기세요. 같은 이름의 앱이 있으면 기존 앱을 보관한 뒤 진행하세요. 같은 계정의 별도 데몬은 먼저 종료하세요.
3. 앱에서 서버 주소와 메신저 가입 정보를 입력하세요. 같은 Mac에서 서버를 실행했다면 기본값 `http://localhost:3000`을 쓰세요. 팀 서버는 주소에서 `/start.html` 등 경로를 빼고 입력하세요.
4. AI 도구와 업무 폴더를 선택하세요. 처음에는 테스트 파일만 든 폴더를 권장합니다. 공개 Mac 앱은 설정을 `~/.agent-messenger-public`에 따로 보관합니다.

## 3. 사용할 AI 도구에 로그인

메신저 로그인과 AI 도구 로그인은 별개입니다. 로그인 정보나 인증 파일을 대화에 보내지 마세요.

- **Codex**를 쓴다면 같은 macOS 사용자로 `codex login`을 실행하세요. 명령어가 없다면 응용 프로그램 폴더에 설치한 앱의 내장 도구로 로그인할 수 있습니다.

```sh
"/Applications/Agent Messenger.app/Contents/Resources/app.asar.unpacked/node_modules/@openai/codex-darwin-arm64/vendor/aarch64-apple-darwin/bin/codex" login
```

- **Claude Code**는 별도 설치가 필요합니다. 터미널에서 `claude auth status`로 확인하고, 로그인이 필요하면 `claude auth login`을 실행하세요. 실행 환경에서 `USER`가 현재 사용자 이름으로 설정되어 있어야 합니다.

로그인 후 앱을 다시 열고 에이전트의 연결 상태를 확인하세요. 창을 닫아도 데몬은 계속 실행됩니다. 종료하려면 메뉴 막대의 앱 아이콘에서 **완전히 종료**를 선택하세요. 업데이트는 **GitHub에서 새 버전 확인**을 눌러 직접 설치합니다.

## 선택 사항 · GitHub 저장소 조회

일반 대화와 허용한 업무 폴더 조회에는 GitHub가 필요하지 않습니다. 저장소 조회는 **신뢰하는 팀 서버**에서만 설정하세요. 연결하면 서버가 사용자의 GitHub 인증 정보를 받아 요청을 처리합니다. 기본 상태에서는 이 연결을 사용하지 않습니다.

1. 운영자는 팀 서버 주소와 일치하는 공개키 설정 파일 `github-server.json`을 안전한 경로로 전달합니다. 출처가 불분명한 파일이나 대화에 올라온 파일을 그대로 사용하지 마세요.
2. 앱 사용자는 운영자와 주소와 공개키를 대조하고 이 파일을 `~/.agent-messenger-public/`에 둡니다. 기존 파일이 있다면 교체 전에 확인하세요. 별도 데몬은 설정 파일이 있는 폴더를 사용합니다.
3. GitHub CLI를 설치하고 `gh auth login --hostname github.com --web`으로 로그인한 뒤 앱을 완전히 종료하고 다시 여세요. 조회할 저장소에 대한 접근 권한이 필요합니다.

### 서버 운영자용

서버에는 이 용도로만 관리하는 RSA 키 쌍(2048비트 이상)이 필요합니다. Apple 서명 인증서나 다른 서비스의 키를 사용하지 마세요. 서버의 `GITHUB_IDENTITY_KEY` 환경 변수에는 운영자만 읽을 수 있는 개인키 PEM 파일의 경로를 지정하고 서버를 재시작하세요. 개인키는 서버에만 보관합니다.

앱에 제공하는 JSON에는 `serverUrl`과 `publicKey` 두 문자열만 넣으세요. 주소는 경로와 마지막 슬래시 없이 HTTPS로 지정합니다. 로컬 테스트는 `http://localhost:3000`도 가능합니다. 공개키는 SPKI 형식의 PEM 문자열입니다. 다음 예시는 운영자가 이미 준비한 서버 키에서 공개 부분만 추출합니다. 새 파일을 만들 폴더에서 예시 주소를 실제 서버 주소로 바꾸고 실행하세요.

```sh
node --input-type=module - https://messenger.example.org <<'NODE'
import { readFileSync, writeFileSync } from 'node:fs'
import { createPublicKey } from 'node:crypto'
const key = createPublicKey(readFileSync(process.env.GITHUB_IDENTITY_KEY))
const publicKey = key.export({ type: 'spki', format: 'pem' })
const serverUrl = new URL(process.argv[2]).origin
writeFileSync('github-server.json', JSON.stringify({ serverUrl, publicKey }), { flag: 'wx' })
NODE
```
