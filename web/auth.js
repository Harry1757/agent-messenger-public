import { $ } from './dom.js';
export function bindAuth({ getToken, saveToken, enter, logout, workspaceLayout }) {
  function showStart(message) {
    workspaceLayout.closeNavigation();
    $('accountSettings').open = false;
    $('settingsDialog').close();
    $('startScreen').hidden = false;
    $('sidebar').hidden = true;
    $('main').hidden = true;
    $('startError').textContent = message ?? '';
    $('startError').hidden = !message;
  }

  function showApp() {
    $('startScreen').hidden = true;
    $('sidebar').hidden = false;
    $('main').hidden = false;
  }

  function selectTab(name) {
    $('tabSignup').setAttribute('aria-selected', String(name === 'signup'));
    $('tabLogin').setAttribute('aria-selected', String(name === 'login'));
    $('tabToken').setAttribute('aria-selected', String(name === 'token'));
    $('signupForm').hidden = name !== 'signup';
    $('loginForm').hidden = name !== 'login';
    $('tokenForm').hidden = name !== 'token';
  }

  $('tabSignup').addEventListener('click', () => selectTab('signup'));
  $('tabLogin').addEventListener('click', () => selectTab('login'));
  $('tabToken').addEventListener('click', () => selectTab('token'));

  function setFieldError(id, text) {
    $(id).textContent = text;
    $(id).hidden = text === '';
  }

  async function postAuth(path, body, failLabel) {
    let res;
    try {
      res = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      throw new Error('서버에 연결하지 못했습니다. 네트워크 상태를 확인하세요.');
    }
    let data = {};
    try {
      data = await res.json();
    } catch {
      // 본문이 JSON 이 아니면 아래에서 상태 코드로만 메시지를 만든다.
    }
    if (!res.ok) throw new Error(data.error || `${failLabel} (${res.status})`);
    return data;
  }

  function signup(name, password) {
    return postAuth('/api/signup', { name, password }, '가입에 실패했습니다');
  }

  function login(name, password) {
    return postAuth('/api/login', { name, password }, '로그인에 실패했습니다');
  }

  $('signupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('signupName').value.trim();
    const password = $('signupPassword').value;
    setFieldError('signupError', '');
    if (name === '') {
      setFieldError('signupError', '이름을 입력하세요');
      return;
    }
    try {
      const user = await signup(name, password);
      saveToken(user.token);
      $('startAuth').hidden = true;
      $('revealedToken').textContent = user.token;
      $('copyStatus').textContent = '';
      $('tokenReveal').hidden = false;
    } catch (err) {
      setFieldError('signupError', err.message);
    }
  });

  // navigator.clipboard 는 보안 컨텍스트(HTTPS 또는 localhost)에서만 존재한다.
  // LAN 의 평범한 HTTP 배포([예: 192.168.x.x:3000])에서는 아예 없다 — 그럴 때는
  // 토큰 텍스트를 선택 상태로 만들어 사용자가 바로 ⌘C/Ctrl+C 를 누르게 한다.
  // 선택은 어떤 브라우저·컨텍스트에서도 동작하는 유일한 보장이다.
  function selectText(node) {
    const range = document.createRange();
    range.selectNodeContents(node);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  async function copyToken(tokenEl, statusEl) {
    if (navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(tokenEl.textContent);
        statusEl.textContent = '복사했습니다';
        return;
      } catch {
        // 클립보드 API 가 있어도 권한 등으로 실패할 수 있다 — 아래 선택 방식으로 넘어간다.
      }
    }
    selectText(tokenEl);
    let copied = false;
    try {
      copied = typeof document.execCommand === 'function' && document.execCommand('copy');
    } catch {
      copied = false;
    }
    statusEl.textContent = copied
      ? '복사했습니다'
      : '토큰을 선택해 두었습니다. ⌘C(또는 Ctrl+C)로 복사하세요.';
  }

  $('copyTokenBtn').addEventListener('click', () => copyToken($('revealedToken'), $('copyStatus')));

  $('continueBtn').addEventListener('click', () => {
    $('tokenReveal').hidden = true;
    $('startAuth').hidden = false;
    showApp();
    enter();
  });

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('loginName').value.trim();
    const password = $('loginPassword').value;
    setFieldError('loginError', '');
    if (name === '' || password === '') {
      setFieldError('loginError', '이름과 비밀번호를 입력하세요');
      return;
    }
    try {
      const user = await login(name, password);
      saveToken(user.token);
      showApp();
      enter();
    } catch (err) {
      setFieldError('loginError', err.message);
    }
  });

  $('tokenForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const value = $('tokenValue').value.trim();
    setFieldError('tokenError', '');
    if (value === '') {
      setFieldError('tokenError', '토큰을 입력하세요');
      return;
    }
    saveToken(value);
    showApp();
    enter();
  });

  function reset(message) {
    $('tokenValue').value = '';
    $('signupName').value = '';
    $('signupPassword').value = '';
    $('loginName').value = '';
    $('loginPassword').value = '';
    $('sidebarTokenBox').hidden = true;
    $('showTokenBtn').textContent = '데몬 토큰 보기';
    $('sidebarCopyStatus').textContent = '';
    selectTab('signup');
    showStart(message);
  }
  $('logoutBtn').addEventListener('click', () => logout());

  // 가입 때 토큰을 놓쳐도 여기서 다시 볼 수 있다 — 비밀번호로 로그인하면
  // 언제든 열 수 있다. 이 화면이 토큰 분실 문제를 없애는 지점이다.
  $('showTokenBtn').addEventListener('click', () => {
    const box = $('sidebarTokenBox');
    box.hidden = !box.hidden;
    $('showTokenBtn').textContent = box.hidden ? '데몬 토큰 보기' : '숨기기';
    if (!box.hidden) {
      $('sidebarToken').textContent = getToken();
      $('sidebarCopyStatus').textContent = '';
    }
  });

  $('sidebarCopyBtn').addEventListener('click', () =>
    copyToken($('sidebarToken'), $('sidebarCopyStatus')),
  );

  return { showStart, showApp, reset };
}
