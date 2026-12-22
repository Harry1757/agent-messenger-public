const platform = navigator.userAgentData?.platform || navigator.platform || '';
const mobile = /Android|iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (/^mac/i.test(platform) && navigator.maxTouchPoints > 1);
const preferred = mobile ? null : /^mac/i.test(platform) ? 'mac' : /^win/i.test(platform) ? 'windows' : null;

if (preferred) {
  const row = document.getElementById(preferred);
  document.getElementById('platforms').prepend(row);
  const hint = document.createElement('small');
  hint.textContent = '현재 운영체제';
  row.querySelector('strong').append(hint);
} else {
  document.getElementById('platforms').hidden = true;
  document.getElementById('otherPlatforms').hidden = false;
  document.getElementById('otherPlatforms').onclick = () => {
    document.getElementById('platforms').hidden = false;
    document.getElementById('otherPlatforms').hidden = true;
  };
  document.getElementById('fallback').textContent =
    '이 기기에서는 웹으로 시작하세요. 데스크톱 앱은 Apple Silicon Mac과 Windows x64 PC에서 사용할 수 있어요.';
}

function showFile(id, url, message) {
  const row = document.getElementById(id);
  const link = row.querySelector('a');
  const status = row.querySelector('span');
  if (url) link.href = url;
  else link.removeAttribute('href');
  link.hidden = !url;
  status.hidden = Boolean(url);
  status.textContent = message;
  if (id === 'zip') document.getElementById('zipGuide').hidden = !url;
}

async function refreshDownloads() {
  for (const id of ['mac', 'windows', 'zip']) showFile(id, null, '파일 확인 중…');
  try {
    const response = await fetch('/downloads/available.json', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error();
    const files = await response.json();
    for (const id of ['mac', 'windows']) showFile(id, files[id], '이 서버에 설치 파일이 없습니다');
    if (preferred) document.getElementById('fallback').hidden = Boolean(files[preferred]);
    showFile('zip', files.daemon, '이 서버에 데몬 ZIP이 없습니다.');
  } catch {
    for (const id of ['mac', 'windows', 'zip']) showFile(id, null, '파일을 확인할 수 없습니다. 새로고침해 주세요.');
  }
}

if (location.hash === '#daemon') document.getElementById('daemon').open = true;
refreshDownloads();
window.addEventListener('pageshow', event => {
  if (event.persisted) refreshDownloads();
});
