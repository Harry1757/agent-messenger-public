import { $, el } from './dom.js';
// ``` 로 감싼 코드 블록.
const FENCE = /```[\w+-]*\n?([\s\S]*?)```/g;

// 인라인: `코드` | 파일 경로(예: src/payment/approve.ts:42, /payments/approve) | @멘션.
// 경로는 앞에 \w / : . - @ 가 오면 잡지 않는다 — URL 안쪽을 잘라 먹지 않기 위해서다.
const INLINE =
  /(`[^`\n]+`)|((?<![\w/:.@-])[\w.~@-]*(?:\/[\w.@-]+)+(?::\d+)?)|((?<![^\s])@[\p{L}\p{N}_-]+)/gu;

export function appendInline(parent, text) {
  if (text === '') return;
  INLINE.lastIndex = 0;
  let last = 0;
  let m;
  while ((m = INLINE.exec(text)) !== null) {
    if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
    last = INLINE.lastIndex;

    if (m[1]) {
      parent.appendChild(el('code', null, m[0].slice(1, -1)));
      continue;
    }
    if (m[3]) {
      parent.appendChild(el('span', 'mention', m[0]));
      continue;
    }
    // 문장 끝 구두점은 경로에서 떼어 낸다.
    let tok = m[0];
    const trail = tok.match(/[.,;:)\]]+$/);
    if (trail) tok = tok.slice(0, -trail[0].length);
    if (tok.includes('/')) parent.appendChild(el('code', 'path', tok));
    else parent.appendChild(document.createTextNode(tok));
    if (trail) parent.appendChild(document.createTextNode(trail[0]));
  }
  if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
}

export function renderBody(text, githubConnected) {
  const box = el('div', 'body');
  FENCE.lastIndex = 0;
  let last = 0;
  let m;
  while ((m = FENCE.exec(text)) !== null) {
    appendInline(box, text.slice(last, m.index).replace(/\n$/, ''));
    const pre = el('pre');
    pre.appendChild(el('code', null, m[1].replace(/\n$/, '')));
    box.appendChild(pre);
    last = FENCE.lastIndex;
  }
  appendInline(box, text.slice(last).replace(/^\n/, ''));
  if (/github/i.test(text) && /연결|로그인/.test(text)) {
    const actions = el('div', 'message-actions github-login-action');
    actions.hidden = githubConnected !== false;
    const connect = el('button', 'btn-quiet', 'GitHub 연결하기');
    connect.type = 'button';
    connect.addEventListener('click', () => {
      $('accountSettings').open = true;
      $('githubConnect').click();
    });
    actions.appendChild(connect);
    box.appendChild(actions);
  }
  return box;
}
