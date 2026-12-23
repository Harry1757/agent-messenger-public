import { bindSharing } from './sharing.js';
import { bindGithubPanel } from './github-panel.js';
import { bindAgentPanel } from './agent-panel.js';
import { $, el } from './dom.js';
import { bindAuth } from './auth.js';
import { bindComposer } from './composer.js';
import { createThreadReader, bindThreadActions } from './threads.js';
import { appendInline, renderBody } from './message-body.js';
import { createTaskRefresh, pendingInfo } from './pending.js';
import { createRealtime } from './realtime.js';
import { createWorkspaceLayout } from './workspace-layout.js?v=1';
const workspaceLayout = createWorkspaceLayout();

let token = localStorage.getItem('token') ?? '';
let threads = [];
const locallyHiddenThreads = new Set();
let current = null;
let messages = [];
let githubConnected = null;
let myName = ''; // 서버가 응답 헤더로 알려준 내 이름. 혼잣말 대상을 나 자신으로 지정할 때 쓴다.
let privateOn = false;
let members = [];
let agents = []; // 데몬들이 보고한 상태
const taskStatesByThread = new Map();
let settings = { tool: null, model: null }; // 내가 고른 도구·모델 (null = 데몬 설정 따름)

const GROUP_GAP_MS = 5 * 60 * 1000;
const SLOW_REPLY_MS = 120 * 1000;

/* ------------------------------------------------------------------ 통신 */

function headers() {
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

async function api(path, options = {}) {
  const session = token;
  const res = await fetch(`/api${path}`, { ...options, headers: headers() });
  if (!res.ok) {
    if (res.status === 401) throw new Error('토큰이 올바르지 않습니다');
    throw new Error(await res.text());
  }
  // 서버가 매 응답에 내 이름을 인코딩해 실어 준다 — 혼잣말 토글이 자기 이름을 알아야 한다.
  const encoded = res.headers.get('X-User');
  if (encoded && session === token) myName = decodeURIComponent(encoded);
  return res.json();
}

function setStatus(kind, text) {
  $('statusDot').className = `dot ${kind}`;
  $('statusText').textContent = text;
}

function readConversation() {
  return { current, messages, token, myName, members, privateOn, settings, threads };
}
const { refreshResourceRequests, renderSharingAudience } = bindSharing({ api, read: readConversation });
const { renderMembers, renderAgentPanel, setSettingsNote } = bindAgentPanel({
  read: readConversation,
  agentOf,
  api,
  renderSharingAudience,
  onSettings(value) {
    settings = value;
  },
});
const { refreshGithubRequest } = bindGithubPanel({
  api,
  read: readConversation,
  onConnection(value) {
    githubConnected = value;
  },
});

const reader = createThreadReader({
  api,
  read: readConversation,
  apply(rows) {
    messages = rows;
  },
});
const realtime = createRealtime({ onSync: syncConversation, onEvent: handleEvent, onStatus: setStatus });
const auth = bindAuth({
  getToken: () => token,
  saveToken(value) {
    token = value;
    localStorage.setItem('token', token);
  },
  enter: start,
  logout,
  workspaceLayout,
});
function acceptMessage(message) {
  if (messages.some((m) => m.id === message.id)) return false;
  messages.push(message);
  return true;
}
const { sendMessage, renderMentionTarget, showComposerError, resizeInput, setPrivate, isSending } =
  bindComposer({
    read: readConversation,
    api,
    acceptMessage,
    onPrivate(on) {
      privateOn = on;
      updatePending();
    },
  });
const { startNewThread } = bindThreadActions({
  workspaceLayout,
  api,
  read: readConversation,
  refreshThreads,
  openThread,
  setStatus,
  hide(removed) {
    reader.invalidate();
    locallyHiddenThreads.add(removed.id);
    threads = threads.filter((t) => t.id !== removed.id);
    current = null;
    messages = [];
    history.replaceState(history.state, '', location.pathname);
    $('githubRequestStatus').hidden = true;
    $('input').value = '';
    renderThreads();
    renderThreadState();
    renderMessages();
    updatePending();
  },
  restore(removed) {
    locallyHiddenThreads.delete(removed.id);
    if (!threads.some((t) => t.id === removed.id)) threads.unshift(removed);
    renderThreads();
  },
});
function logout(message) {
  locallyHiddenThreads.clear();
  taskStatesByThread.clear();
  $('sharingPolicies').replaceChildren();
  $('sharingAudience').replaceChildren();
  $('sharingConfirm').checked = false;
  $('resourceRequests').replaceChildren();
  $('resourceRequests').hidden = true;

  realtime.disconnect();
  reader.invalidate();
  localStorage.removeItem('token');
  token = '';
  githubConnected = null;
  $('input').value = '';
  threads = [];
  current = null;
  messages = [];
  myName = '';
  agents = [];
  members = [];
  settings = { tool: null, model: null };
  setSettingsNote('');
  setPrivate(false);

  auth.reset(message);
}
/* ------------------------------------------------------------ 시간 표시 */

function timeOf(iso) {
  return new Date(iso).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
}

function dayOf(iso) {
  return new Date(iso).toLocaleDateString('ko-KR', {
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  });
}

/* -------------------------------------------------------------- 스레드 */

// 해결된 스레드는 지우지 않는다 — 흐리게 표시하고 목록 아래로 모은다.
function readKey(id) {
  return `readReply:${myName}:${id}`;
}
function markCurrentRead() {
  if (!current || document.hidden || !document.hasFocus()) return;
  const last = messages.findLast(
    (m) => m.authorType === 'agent' && ['text', 'summary'].includes(m.kind),
  );
  if (last) localStorage.setItem(readKey(current.id), String(last.id));
}
window.addEventListener('focus', () => {
  markCurrentRead();
  renderThreads();
});
document.addEventListener('visibilitychange', () => {
  markCurrentRead();
  renderThreads();
});
window.addEventListener('storage', (e) => {
  if (e.key?.startsWith('readReply:')) renderThreads();
});

function renderThreadRow(list, t) {
  const btn = el('button', `thread${t.resolved ? ' resolved' : ''}`);
  btn.type = 'button';
  if (t.id === current?.id) btn.setAttribute('aria-current', 'true');
  btn.appendChild(el('span', 'title', t.title));
  const deciding = t.activity?.decisionCount || 0;
  const tasks = latestThreadTasks(t.id);
  const busy =
    tasks.some((task) => task.state === 'running') ||
    agents.some(
      (a) => a.online && a.busyThreadId === t.id && !tasks.some((task) => task.owner === a.user),
    );
  const waiting = tasks.some((task) => task.state.startsWith('waiting-'));
  const unread = (t.activity?.lastReplyId || 0) > Number(localStorage.getItem(readKey(t.id)) || 0);
  const state = waiting
    ? ['needs-decision', '에이전트 확인 또는 연결 대기', '!']
    : deciding
      ? ['needs-decision', `내 결정 필요 ${deciding}건`, '!']
      : busy
        ? ['working', '에이전트 작업 중', '']
        : unread
          ? ['unread', '새 답변 도착 · 아직 확인하지 않음', '✓']
          : null;
  if (state) {
    const icon = el('span', `thread-activity ${state[0]}`, state[2]);
    icon.setAttribute('aria-hidden', 'true');
    btn.title = state[1];
    btn.setAttribute('aria-label', `${t.title} · ${state[1]}${t.resolved ? ' · 해결됨' : ''}`);
    btn.appendChild(icon);
  }
  if (t.resolved && !waiting && !busy) btn.appendChild(el('span', 'flag muted', '해결됨'));
  else if (t.paused) btn.appendChild(el('span', 'flag', '확인 필요'));
  btn.addEventListener('click', () => openThread(t.id));
  list.appendChild(btn);
}

function renderThreads() {
  const list = $('threads');
  list.textContent = '';

  if (threads.length === 0) {
    list.appendChild(el('p', 'list-empty', '아직 대화가 없습니다'));
    return;
  }

  const active = threads.filter((t) => !t.resolved);
  const resolved = threads.filter((t) => t.resolved);

  for (const t of active) renderThreadRow(list, t);

  if (resolved.length > 0) {
    list.appendChild(el('p', 'thread-group-label', '해결됨'));
    for (const t of resolved) renderThreadRow(list, t);
  }
}

function renderThreadState() {
  const header = $('threadHeader');
  header.hidden = current === null;
  $('composer').hidden = current === null;
  renderMentionTarget();
  if (current === null) {
    $('banner').hidden = true;
    return;
  }

  $('threadTitle').textContent = current.title;
  $('threadTitle').title = current.title;
  $('threadMeta').textContent = current.autoTurns > 0 ? `자동 진행 ${current.autoTurns}/20턴` : '';
  $('resolveBtn').textContent = current.resolved ? '다시 열기' : '해결됨';

  $('banner').hidden = !current.paused;
  if (current.paused) {
    $('bannerText').textContent =
      `에이전트가 ${current.autoTurns}턴 동안 사람 확인 없이 주고받았습니다. 계속할까요?`;
  }
}

/* --------------------------------------------------------- 결정 요청 */

function renderDecision(m) {
  const box = el('div', 'decision');
  let parsed;
  try {
    parsed = JSON.parse(m.body);
  } catch {
    return renderBody(m.body, githubConnected);
  }

  box.appendChild(el('p', 'question', String(parsed.question ?? '')));
  if (typeof parsed.summary === 'string' && parsed.summary)
    box.appendChild(el('p', 'decision-summary', parsed.summary));
  if (typeof parsed.recommendation === 'string' && parsed.recommendation)
    box.appendChild(el('p', 'decision-summary', `추천: ${parsed.recommendation}`));

  // 이 요청 뒤에 이미 답이 있으면 버튼 대신 고른 값을 보여 준다.
  const answer = messages.find((x) => x.kind === 'decision_result' && x.decisionRequestId === m.id);
  if (answer) {
    box.appendChild(
      el('p', 'chosen', `✓ 결정됨 · ${answer.author}님: ${answer.body.replace(/^@[^\s]+\s*/, '')}`),
    );
    return box;
  }

  if (m.author !== myName) {
    box.appendChild(el('p', 'chosen', `${m.author}님 답변 대기 중`));
    return box;
  }

  if (parsed.fileAccess && /GitHub/.test(parsed.summary || '')) {
    const connect = el('button', 'btn-quiet', 'GitHub 연결 확인하기');
    connect.type = 'button';
    connect.addEventListener('click', () => {
      $('accountSettings').open = true;
      $('githubConnect').click();
    });
    const connectionActions = el('div', 'decision-connection github-login-action');
    connectionActions.hidden = githubConnected !== false;
    connectionActions.appendChild(connect);
    box.appendChild(connectionActions);
  }

  const options = el('div', 'options');
  for (const opt of Array.isArray(parsed.options) ? parsed.options : []) {
    const btn = el('button', 'btn-quiet', String(opt));
    btn.type = 'button';
    // 요청이 혼잣말이었으면 답도 같은 대상에게만 — 공개로 새면 맥락 없는 답만 보인다.
    btn.addEventListener('click', () => sendMessage(String(opt), 'decision_result', m.privateTo, m.id));
    options.appendChild(btn);
  }
  box.appendChild(options);
  const custom = el('form', 'decision-custom');
  const input = el('input', 'field');
  input.placeholder = '다른 답변을 직접 입력하세요';
  input.setAttribute('aria-label', '결정 요청에 직접 답변');
  input.required = true;
  const submit = el('button', 'btn', '답변 보내기');
  submit.type = 'submit';
  custom.append(input, submit);
  custom.addEventListener('submit', (e) => {
    e.preventDefault();
    if (input.value.trim()) sendMessage(input.value.trim(), 'decision_result', m.privateTo, m.id);
  });
  box.appendChild(custom);
  return box;
}

/* ------------------------------------------------------------ 메시지 */

function nearBottom() {
  const s = $('scroll');
  return s.scrollHeight - s.scrollTop - s.clientHeight < 80;
}

let unseenMessages = 0;
let summaryScrollTop = 0;
function updateLatestMessage() {
  const bottom = nearBottom();
  if (bottom) unseenMessages = 0;
  $('latestMessage').hidden = !current || bottom || !messages.length;
  $('latestMessage').textContent = unseenMessages
    ? `새 메시지 ${unseenMessages}개 · 최신 대화로 이동 ↓`
    : '최신 대화로 이동 ↓';
}
$('summaryToggle').addEventListener('click', () => {
  const expanded = $('summaryToggle').getAttribute('aria-expanded') !== 'true';
  if (expanded) summaryScrollTop = $('scroll').scrollTop;
  $('summaryToggle').setAttribute('aria-expanded', String(expanded));
  $('sharedSummary').hidden = !expanded;
  $('scroll').scrollTop = expanded ? 0 : summaryScrollTop;
  updateLatestMessage();
});
$('scroll').addEventListener('scroll', updateLatestMessage, { passive: true });
$('latestMessage').addEventListener('click', scrollToBottom);
function scrollToBottom() {
  $('scroll').scrollTop = $('scroll').scrollHeight;
  unseenMessages = 0;
  updateLatestMessage();
}

function showEmpty(title, lines, actionLabel, onAction) {
  const box = el('div', 'empty');
  box.appendChild(el('h2', null, title));
  for (const line of lines) {
    const p = el('p');
    appendInline(p, line);
    box.appendChild(p);
  }
  if (actionLabel) {
    const btn = el('button', 'btn', actionLabel);
    btn.type = 'button';
    btn.addEventListener('click', onAction);
    box.appendChild(btn);
  }
  $('messages').appendChild(box);
}

// Only restore the author's own text. Never resubmit a task, decision or tool output.
function recoveryQuestion(failure) {
  const tasks = taskStatesByThread.get(failure.threadId) ?? [];
  let task = tasks.find(
    (t) => t.resultId === failure.id && t.owner === failure.author && t.state === 'failed',
  );
  const visited = new Set();
  while (task && !visited.has(task.id)) {
    visited.add(task.id);
    const source = messages.find((m) => m.id === task.messageId);
    if (!source || source.privateTo !== failure.privateTo) return null;
    if (source.authorType === 'human') {
      return source.author === myName && source.kind === 'text' && !source.direct ? source : null;
    }
    task = tasks.find((t) => t.resultId === (source.replyTo ?? source.id));
  }
  return null;
}

function recoveryButton(failure) {
  const actions = el('div', 'message-actions');
  const button = el('button', 'btn-quiet', '내 원래 질문 불러오기');
  button.type = 'button';
  button.addEventListener('click', async () => {
    button.disabled = true;
    await refreshTaskStates();
    button.disabled = false;
    if (current?.id !== failure.threadId) return;
    const question = recoveryQuestion(failure);
    if (!question) return showComposerError('내가 직접 작성한 원래 질문만 불러올 수 있습니다.');
    const input = $('input');
    if (isSending() || input.value)
      return showComposerError('작성 중인 내용을 먼저 확인해 주세요. 기존 입력은 그대로 두었습니다.');
    setPrivate(question.privateTo !== null);
    input.value = question.body;
    resizeInput();
    renderMentionTarget();
    input.focus();
    showComposerError(
      '아직 전송하지 않았습니다. 기존 답변과 수신 대상을 확인하고, 필요한 부분만 다시 요청하세요.',
      true,
    );
  });
  actions.append(button);
  return actions;
}

function renderMessages() {
  renderMentionTarget();
  markCurrentRead();
  renderThreads();
  const publicMessages = messages.filter((m) => m.privateTo === null);
  const latestSummary = publicMessages.findLast((m) => m.kind === 'summary');
  const decisions = publicMessages.filter(
    (m) =>
      m.kind === 'decision_result' &&
      publicMessages.some((r) => r.id === m.decisionRequestId && r.kind === 'decision_request'),
  );
  const hasSummary = Boolean(latestSummary || decisions.length);
  $('summaryToggle').hidden = !hasSummary;
  $('sharedSummary').hidden = !hasSummary || $('summaryToggle').getAttribute('aria-expanded') !== 'true';
  $('sharedDecisions').replaceChildren();
  for (const answer of decisions) {
    const request = publicMessages.find((r) => r.id === answer.decisionRequestId);
    let question = '';
    try {
      question = JSON.parse(request.body).question || '';
    } catch {}
    const item = el('div', 'agreed-decision');
    item.append(
      el('span', 'decision-badge', '✓ 결정됨'),
      el('p', null, question),
      el('p', 'decision-answer', `${answer.author}님: ${answer.body.replace(/^@[^\s]+\s*/, '')}`),
    );
    $('sharedDecisions').append(item);
  }
  $('sharedSummaryBody').textContent = '';
  $('sharedSummaryTitle').textContent = decisions.length
    ? `결정된 내용 ${decisions.length}건 · 대화 정리`
    : '대화 정리';
  if (latestSummary) {
    if (!decisions.length)
      $('sharedSummaryTitle').textContent =
        publicMessages.at(-1)?.id === latestSummary.id
          ? '대화 정리'
          : '이전 대화 정리 · 이후 대화가 이어졌어요';
    $('sharedSummaryBody').textContent = latestSummary.body;
  }

  const stick = nearBottom();
  const previousTop = $('scroll').scrollTop;
  $('messages').textContent = '';

  if (current === null) {
    showEmpty(
      threads.length === 0 ? '첫 대화를 시작해 보세요' : '대화를 선택해 주세요',
      threads.length === 0
        ? [
            '궁금한 주제로 새 대화를 시작할 수 있습니다.',
            '질문에 @예제동료 처럼 상대 이름을 붙이면 그 사람의 에이전트가 코드를 읽고 답합니다.',
          ]
        : ['대화 목록에서 기존 대화를 선택하거나 새 대화를 시작해 보세요.'],
      '새 대화 시작',
      startNewThread,
    );
    updatePending();
    return;
  }

  if (messages.length === 0) {
    showEmpty(
      '아직 대화가 없습니다',
      [
        '@예제동료 처럼 상대 이름을 부르며 질문하면 그 사람의 에이전트가 허용된 자료를 읽고 답합니다.',
        '파일 경로와 코드는 그대로 붙여 넣어도 됩니다.',
      ],
      null,
      null,
    );
    $('input').focus();
    updatePending();
    return;
  }

  let prev = null;
  for (const m of messages) {
    if (prev === null || dayOf(prev.createdAt) !== dayOf(m.createdAt)) {
      $('messages').appendChild(el('div', 'day', dayOf(m.createdAt)));
      prev = null;
    }

    const grouped =
      prev !== null &&
      prev.author === m.author &&
      prev.authorType === m.authorType &&
      prev.privateTo === m.privateTo &&
      prev.kind === 'text' &&
      m.kind === 'text' &&
      Date.parse(m.createdAt) - Date.parse(prev.createdAt) < GROUP_GAP_MS;

    const art = el(
      'article',
      `msg ${m.authorType}${m.privateTo ? ' private' : ''}${grouped ? ' cont' : ''}`,
    );
    if (!grouped) {
      const meta = el('div', 'meta');
      const avatar = el('span', 'message-avatar', m.authorType === 'agent' ? 'AI' : [...m.author][0]);
      avatar.setAttribute('aria-hidden', 'true');
      meta.appendChild(avatar);
      meta.appendChild(el('span', 'name', m.author));
      if (m.authorType === 'agent') meta.appendChild(el('span', 'role', '에이전트'));
      if (m.privateTo) meta.appendChild(el('span', 'role lock-badge', '🔒 나만 보임'));
      const t = el('time', 'time', timeOf(m.createdAt));
      t.dateTime = m.createdAt;
      meta.appendChild(t);
      art.appendChild(meta);
    }

    if (m.authorType === 'agent' && m.execution) {
      const info = m.execution;
      const observed = info.observedModels.join(', ');
      const evidence =
        info.source === 'response'
          ? `응답에서 확인: ${observed || '미제공'}`
          : info.source === 'session'
            ? `CLI 실행 기록: ${observed || '미제공'} (서버 응답 모델 정보 없음)`
            : '실행 결과의 모델 정보 없음';
      const audit = el('p', 'model-evidence', `요청: ${info.requestedModel ?? '미기록'} · ${evidence}`);
      if (observed && !info.observedModels.includes(info.requestedModel)) {
        audit.classList.add('warn');
        audit.appendChild(document.createTextNode(' · 요청 모델과 확인된 모델이 다릅니다'));
      }
      art.appendChild(audit);
    }
    if (m.kind === 'summary')
      art.appendChild(
        el(
          'p',
          'summary-label',
          m.privateTo ? '혼잣말 요약 · 나만 볼 수 있어요' : '대화 요약 · 함께 볼 수 있어요',
        ),
      );
    art.appendChild(
      m.kind === 'decision_request' ? renderDecision(m) : renderBody(m.body, githubConnected),
    );
    if (
      m.authorType === 'agent' &&
      m.kind === 'text' &&
      m.body.startsWith('⚠️ 에이전트 실행 실패: Codex 제한')
    ) {
      const actions = recoveryButton(m);
      actions.dataset.recovery = String(m.id);
      actions.hidden = !recoveryQuestion(m);
      art.append(actions);
    }
    $('messages').appendChild(art);
    prev = m;
  }

  updatePending();
  if (stick) scrollToBottom();
  else {
    $('scroll').scrollTop = previousTop;
    updateLatestMessage();
  }
}

/* --------------------------------------------------- 에이전트 실행 중 */

const MENTION = /(?<![^\s])@([\p{L}\p{N}_-]+)/gu;

function agentOf(name) {
  return agents.find((a) => a.user === name) ?? null;
}

/** 그 사람의 데몬이 지금 돌고 있는가. 보고가 없으면 꺼진 것으로 본다. */
function agentOnline(name) {
  return agentOf(name)?.online === true;
}

function mentionedIn(text) {
  MENTION.lastIndex = 0;
  return [...text.matchAll(MENTION)].map((m) => m[1]);
}

function updatePending() {
  const pending = pendingInfo({
    current,
    taskStatesByThread,
    privateOn,
    messages,
    myName,
    agents,
    mentionedIn,
    agentOnline,
  });
  $('pending').hidden = pending === null;
  if (pending === null) {
    $('pendingText').replaceChildren();
    return;
  }
  const items = pending.items || pending.who.split(', ').map((who) => ({ ...pending, who }));
  const rows = items.map((p) => {
    const row = el('div', 'pending-agent' + (p.warn ? ' warn' : ''));
    row.appendChild(el('span', p.state && p.state !== 'running' ? 'task-state-dot' : 'pulse'));
    if (p.state) {
      const labels = {
        running: '작업 중',
        'waiting-owner': '소유자 확인 대기',
        'waiting-connection': 'PC 연결 대기',
        'waiting-agent': '다른 에이전트 대기',
        completed: '작업 완료',
        failed: '작업 실패',
        cancelled: '요청 취소됨',
      };
      row.dataset.taskState = p.state;
      row.appendChild(
        el(
          'span',
          '',
          `${p.who} 에이전트 · ${labels[p.state] || '상태 확인 중'}${p.reason ? ` · ${p.reason}` : ''}`,
        ),
      );
      return row;
    }
    const secs = Math.max(0, Math.round((Date.now() - p.since) / 1000));
    const text = p.warn
      ? `${p.who} · 오프라인 — 앱을 켜서 연결해 주세요`
      : p.running
        ? `${p.who} 에이전트 · ${secs * 1000 > SLOW_REPLY_MS ? '답변이 지연되고 있습니다' : '답변 중'} (${secs}초)`
        : `${p.who} 에이전트 · ${secs >= 120 ? '실행 지연 · 연결 상태를 확인해 주세요' : '실행 대기 중'} (${secs}초)`;
    row.appendChild(el('span', '', text));
    return row;
  });
  $('pendingText').replaceChildren(...rows);
}

setInterval(updatePending, 1000);

async function refreshAgents() {
  const session = token;
  const data = await api('/agents');
  if (token !== session) return;
  members = data.members ?? [];
  agents = data.agents;
  renderThreads();
  settings = data.settings;
  renderAgentPanel();
  updatePending();
  renderMentionTarget();
}

async function openThread(id) {
  $('summaryToggle').setAttribute('aria-expanded', 'false');
  $('sharedSummary').hidden = true;
  workspaceLayout.closeNavigation();
  $('resourceRequests').replaceChildren();
  $('resourceRequests').hidden = true;
  $('sharingConfirm').checked = false;
  unseenMessages = 0;
  $('latestMessage').hidden = true;
  current = threads.find((t) => t.id === id) ?? null;
  if (current) {
    // Keep refresh and notification links aligned with the visible conversation.
    const url = new URL(location.href);
    const hash = new URLSearchParams(url.hash.slice(1));
    hash.set('thread', current.id);
    url.hash = hash.toString();
    history.replaceState(history.state, '', url);
  }
  messages = [];
  renderThreads();
  renderThreadState();
  renderMessages();

  try {
    if (!(await reader.reload())) return;
  } catch (err) {
    setStatus('err', err.message);
  }
  renderMessages();
  renderMentionTarget();
  scrollToBottom();
  $('input').focus();
  void refreshGithubRequest();
  void refreshResourceRequests();
  void refreshTaskStates();
}

async function refreshThreads() {
  const session = token;
  const fetched = await api('/threads');
  if (session !== token) return;
  threads = fetched.filter((t) => !locallyHiddenThreads.has(t.id));
  if (current && !threads.some((t) => t.id === current.id)) {
    reader.invalidate();
    current = null;
    messages = [];
    history.replaceState(history.state, '', location.pathname);
    $('githubRequestStatus').hidden = true;
    $('input').value = '';
    renderThreadState();
    renderMessages();
    updatePending();
  }
  renderThreads();
}

async function refreshDecisionCount() {
  if (!token) return;
  const session = token;
  try {
    const pending = await api('/decisions');
    if (session === token) $('decisionCount').textContent = pending.length ? ` (${pending.length})` : '';
  } catch {
    /* 연결 상태는 기존 연결 표시가 담당한다. */
  }
}
setInterval(refreshDecisionCount, 15000);
async function openLinkedThread() {
  const id = new URLSearchParams(location.hash.slice(1)).get('thread');
  if (id && threads.some((t) => t.id === id)) await openThread(id);
}
window.addEventListener('hashchange', () =>
  openLinkedThread().catch((err) => setStatus('err', err.message)),
);

async function start() {
  realtime.disconnect();
  const session = token;
  try {
    await refreshThreads();
    if (session !== token) return;
    await refreshAgents();
  } catch (err) {
    if (session === token) logout(err.message);
    return;
  }

  if (session !== token) return;
  await refreshDecisionCount();
  if (session !== token) return;
  await openLinkedThread();
  if (session !== token) return;
  setStatus('ok', '연결됨');
  renderThreadState();
  renderMessages();
  realtime.connect(token);
}
async function syncConversation(active) {
  await refreshAgents();
  if (!active()) return;
  await refreshThreads();
  if (!active() || !current) return;
  if (!(await reader.reload()) || !active()) return;
  current = threads.find((t) => t.id === current.id) ?? current;
  renderThreadState();
  renderMessages();
}
async function handleEvent(data, active) {
  if (data.type === 'message' && ['decision_request', 'decision_result'].includes(data.message.kind))
    refreshDecisionCount();

  if (data.type === 'tasks-changed') {
    void refreshTaskStates();
    return;
  }
  if (data.type === 'resources-changed') {
    void refreshResourceRequests();
    return;
  }
  if (data.type === 'threads-changed') {
    await refreshThreads();
    if (active()) await refreshDecisionCount();
    return;
  }
  if (data.type === 'members') {
    members = data.members;
    renderMembers();
  }

  if (data.type === 'thread') {
    await refreshThreads();
    if (!active()) return;
    if (current?.id === data.thread.id) current = data.thread;
    markCurrentRead();
    renderThreads();
    renderThreadState();
    updatePending();
    if (current === null) renderMessages();
  }

  if (data.type === 'message' && data.message.threadId === current?.id) {
    if (acceptMessage(data.message) && !nearBottom()) unseenMessages++;
    renderMessages();
    void refreshGithubRequest();
  }

  // 데몬 상태는 전원이 받는다 — 남의 에이전트가 도는지도 이 화면이 보여야 한다.
  if (data.type === 'agent') {
    const i = agents.findIndex((a) => a.user === data.state.user);
    if (i >= 0) agents[i] = data.state;
    else agents.push(data.state);
    renderAgentPanel();
    renderThreads();
    updatePending();
  }

  // 설정은 내 것만 온다 (서버가 onlyFor 로 거른다) — 다른 탭에서 바꿔도 따라온다.
  if (data.type === 'settings') {
    settings = data.settings;
    renderAgentPanel();
  }
}
setInterval(() => {
  if (!document.hidden) {
    void refreshResourceRequests();
    void refreshTaskStates();
  }
}, 15000);

function latestThreadTasks(threadId) {
  const latest = new Map();
  for (const task of taskStatesByThread.get(threadId) ?? []) {
    const previous = latest.get(task.owner);
    if (!previous || task.messageId >= previous.messageId) latest.set(task.owner, task);
  }
  return [...latest.values()];
}

const refreshTaskStates = createTaskRefresh({
  read: readConversation,
  api,
  onTasks(id, tasks) {
    taskStatesByThread.set(id, tasks);
    for (const actions of document.querySelectorAll('[data-recovery]')) {
      const failure = messages.find((m) => m.id === Number(actions.dataset.recovery));
      actions.hidden = !failure || !recoveryQuestion(failure);
    }
    updatePending();
    renderThreads();
  },
});

if (token) {
  auth.showApp();
  start();
} else {
  auth.showStart();
}
