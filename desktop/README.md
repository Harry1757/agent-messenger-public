# 데스크톱 개발과 패키지

Node.js 22 LTS 최신 패치와 npm을 준비합니다. 저장소 루트에서 실행합니다.

```sh
npm ci
npm run desktop:build
npm run desktop
```

macOS·Linux에서는 파일 검사 도구 빌드에 `clang`이 필요합니다. 계정·서버 주소·작업 폴더는 앱 설정에서 지정합니다. 기본 서버 주소는 `http://localhost:3000`입니다.

## 설치 파일 만들기

대상 운영체제에서 실행합니다.

```sh
# macOS Apple Silicon
npm run package:app -- --mac dmg --arm64 --publish never

# Windows x64
npm run package:app -- --win nsis --x64 --publish never
```

결과는 `release/`에 생성됩니다. macOS는 임시 서명을 사용합니다. 공개 저장소에 완성된 설치 파일은 포함하지 않습니다. 운영자가 설치·삭제·로그인·알림을 대상 PC에서 확인한 뒤 서버의 `app-downloads/`에 배치해야 합니다.

Windows는 연결한 서버의 `/downloads/apps/`에서 업데이트를 확인합니다. 사용자가 재시작을 선택한 뒤 데몬 작업이 끝나면 설치합니다. Mac 공개판은 메뉴에서 [정식 릴리스](https://github.com/Harry1757/agent-messenger-public/releases/latest)를 직접 열며, 팀 서버에서 업데이트를 내려받지 않습니다.

공개 Mac ZIP은 로컬에서 만든 임시 서명 DMG와 별도로 배포합니다. 배포본에는 Developer ID 서명과 Apple 공증 티켓이 필요합니다. 대상은 macOS 15 이상을 쓰는 Apple Silicon Mac입니다. [설치 및 실행 요건](../docs/mac-install.md)을 확인하세요.

## 패키지 실행 확인

화면 코드와 설정 화면은 Electron의 앱 보관 파일(`app.asar`)에 넣습니다. 별도 프로세스가 실행하는 데몬과 파일 검사 도구, 운영체제별 Codex 실행 파일은 `app.asar.unpacked` 아래에 둡니다. 서버는 별도로 실행합니다.

Mac에서는 설치 이미지를 열어 테스트용 폴더로 앱을 복사한 뒤 저장소 루트에서 다음 명령을 실행하세요. 기존에 설치한 앱은 사용하지 마세요.

```sh
node --experimental-strip-types --experimental-sqlite test/packaged-mac.mjs "/테스트용 폴더/Agent Messenger.app"
```

테스트는 임시 사용자 폴더와 로컬 서버를 사용합니다. 폴더 선택과 확인 대화상자는 자동으로 처리합니다. 첫 로그인, 업무 폴더 등록, 내장 Codex 버전과 파일 읽기, 창을 닫은 뒤의 데몬 연결과 다시 열었을 때의 설정을 확인합니다. 실제 AI 로그인이나 Apple 공증은 검사하지 않습니다.

## 의존성 변경 시 확인할 사항

- 빌드에는 Node.js 22.12 이상이 필요합니다. 22 LTS 최신 패치를 권장합니다. `npm ci`, `npm ls --all`, `npm audit`, `npm audit --omit=dev`를 실행한 뒤 대상 운영체제에서 설치 파일을 빌드하세요.
- Windows에서는 electron-builder 기본 NSIS 실행 파일로 설치 프로그램을 만듭니다. 별도 도구 모음 1.2.1의 `makensis.cmd`를 지정하면 Windows에서 따옴표가 포함된 빌드 인수 해석에 실패했습니다. 빌드 도구의 간접 의존성인 `temp`는 종료할 때 `rimraf.sync`를 사용합니다. 다른 설치 형식에 과거의 비동기 콜백 방식이 필요하면 해당 경로를 다시 검증하세요.
- 업데이트 도구가 다운로드한 버전과 파일 정보를 비교하는 곳에만 `fast-deep-equal`을 사용합니다. `test/desktop-updates.test.ts`에서 같은 파일의 재사용과 버전·크기·체크섬·경로 변경을 확인합니다.
