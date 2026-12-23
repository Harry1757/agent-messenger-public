import { $ } from './dom.js';
export function bindGithubPanel({ api, read, onConnection }) {
  let githubCheckTimer;
  async function refreshGithubConnection() {
    const { token } = read();
    if (!token) return false;
    try {
      const connection = await api('/github/status');
      const connected = Boolean(connection?.login && connection.expiresAt > Date.now());
      if (read().token !== token) return false;
      onConnection(connected);
      document.querySelectorAll('.github-login-action').forEach((action) => {
        action.hidden = connected;
      });
      $('githubStatusDot').className = connected ? 'dot ok' : 'dot';
      $('githubStatusText').textContent = connected ? 'GitHub 연결됨' : 'GitHub 미연결';
      $('githubStatusButton').title = connected
        ? `GitHub · ${connection.login} · 설정 열기`
        : 'GitHub 연결하기';
      $('githubNextStep').hidden = true;
      await refreshGithubRequest();
      $('githubConnect').textContent = connected ? 'GitHub 계정 변경' : 'GitHub 연결하기';
      $('githubConnectionStatus').textContent = connected
        ? `✓ GitHub 로그인 확인 · ${connection.login}\n이슈·변경 요청(PR)·변경 이력 연동에 사용합니다.`
        : 'GitHub 연결이 아직 확인되지 않았습니다. 로그인 후 연결 상태 확인을 눌러 주세요. 일반 대화와 내 PC 자료 공유에는 연결이 필요하지 않습니다.';
      if (connected) clearInterval(githubCheckTimer);
      return connected;
    } catch {
      $('githubStatusDot').className = 'dot';
      $('githubStatusText').textContent = 'GitHub 확인 실패';
      $('githubConnectionStatus').textContent =
        '연결 상태를 확인하지 못했습니다. 잠시 후 다시 확인해 주세요.';
      $('githubNextStep').hidden = true;
      return null;
    }
  }
  $('githubRefresh').addEventListener('click', () => void checkGithubWithFeedback($('githubRefresh')));
  $('accountSettings').addEventListener('toggle', () => {
    if ($('accountSettings').open) void refreshGithubConnection();
  });
  $('githubConnect').addEventListener('click', async () => {
    const status = $('githubConnectionStatus');
    if (!window.desktopMessenger?.connectGithub) {
      status.textContent =
        '앱 트레이에서 GitHub 연결을 선택하거나 터미널에서 gh auth login --hostname github.com --web 을 실행한 뒤, 연결 상태 확인을 눌러 주세요.';
      return;
    }
    try {
      await window.desktopMessenger.connectGithub();
      if (await refreshGithubConnection()) return;
      status.textContent = window.desktopMessenger?.refreshGithub
        ? '로그인 완료를 기다리고 있습니다. 완료 후 연결 상태 확인을 누르면 즉시 확인합니다.'
        : '현재 앱은 로그인 결과가 반영되는 데 최대 5분이 걸릴 수 있습니다. 즉시 확인 기능에는 앱 업데이트가 필요합니다.';
      clearInterval(githubCheckTimer);
      const deadline = Date.now() + 5 * 60 * 1000;
      githubCheckTimer = setInterval(async () => {
        if (Date.now() > deadline) {
          clearInterval(githubCheckTimer);
          return;
        }
        try {
          await window.desktopMessenger?.refreshGithub?.();
        } catch {}
        void refreshGithubConnection();
      }, 5000);
    } catch {
      status.textContent = '연결 창을 열지 못했습니다. 앱 트레이의 GitHub 연결 메뉴를 이용해 주세요.';
    }
  });

  async function refreshGithubRequest() {
    // Local files use owner-selected sharing policies, never GitHub readiness.
    $('githubRequestStatus').hidden = true;
  }
  async function checkGithubWithFeedback(button) {
    if (button.disabled) return;
    button.disabled = true;
    button.textContent = '연결 상태 확인 중…';
    try {
      if (window.desktopMessenger?.refreshGithub) {
        const result = await window.desktopMessenger.refreshGithub();
        if (!result.ok) {
          await refreshGithubConnection();
          button.textContent = '연결 확인 실패 · 다시 시도';
          $('githubConnectionStatus').textContent =
            'GitHub 로그인 상태를 확인하지 못했습니다. GitHub 연결하기에서 로그인을 완료한 뒤 다시 확인해 주세요. 앱을 다시 시작할 필요는 없습니다.';
          return;
        }
      }
      const connected = await refreshGithubConnection();
      if (connected === null) {
        button.textContent = '확인 실패 · 다시 시도';
        return;
      }
      button.textContent = connected ? '✓ 내 GitHub 연결 확인됨' : '아직 미연결 · 다시 확인';
      if (!connected) {
        $('githubConnectionStatus').textContent =
          '아직 메신저에 연결이 반영되지 않았습니다. 로그인 완료 후 최대 5분이 걸릴 수 있습니다. 이 버튼은 메신저에 반영된 상태를 확인합니다.';
        clearInterval(githubCheckTimer);
        const deadline = Date.now() + 5 * 60 * 1000;
        githubCheckTimer = setInterval(async () => {
          if (Date.now() > deadline) {
            clearInterval(githubCheckTimer);
            return;
          }
          try {
            await window.desktopMessenger?.refreshGithub?.();
          } catch {}
          if (await refreshGithubConnection()) button.textContent = '✓ 내 GitHub 연결 확인됨';
        }, 5000);
      }
    } catch (error) {
      button.textContent = '확인 실패 · 다시 시도';
      $('githubConnectionStatus').textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }
  $('githubRequestRefresh').addEventListener(
    'click',
    () => void checkGithubWithFeedback($('githubRequestRefresh')),
  );
  $('githubRequestConnect').addEventListener('click', () => {
    $('accountSettings').open = true;
    $('githubConnect').click();
  });
  setInterval(() => {
    if (!document.hidden && read().current && !$('githubRequestStatus').hidden)
      void refreshGithubRequest();
  }, 10000);

  $('githubStatusButton').addEventListener('click', () => {
    $('accountSettings').open = true;
    if ($('githubStatusText').textContent === 'GitHub 미연결') $('githubConnect').click();
    else void refreshGithubConnection();
  });
  if (read().token) void refreshGithubConnection();
  setInterval(() => {
    if (read().token && !document.hidden) void refreshGithubConnection();
  }, 15000);

  $('closeSettings').addEventListener('click', () => {
    $('accountSettings').open = false;
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') $('accountSettings').open = false;
  });
  return { refreshGithubRequest };
}
