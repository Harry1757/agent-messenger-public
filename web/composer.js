import { $ } from './dom.js';
import { mentions as routingMentions } from './routing.js?v=direct-2';
import { attachMentions } from './mentions.js';
import { bindTargets } from './targets.js';

export function createSubmission({
  input,
  button,
  read,
  currentRoute,
  routeKey,
  sendMessage,
  showError,
  onRouteReset,
}) {
  let sending = false;
  async function submit() {
    const { current, privateOn, myName } = read();
    const raw = input.value;
    if (sending || !current || !raw.trim()) return;
    const route = currentRoute();
    if (route.blocked) {
      showError(route.label);
      return;
    }
    const explicit = routingMentions(raw);
    const body =
      explicit.length || !route.targets.length
        ? raw
        : route.targets.map((n) => '@' + n).join(' ') + ' ' + raw;
    const key = routeKey();
    sending = true;
    button.disabled = true;
    try {
      const sent = await sendMessage(
        body,
        'text',
        privateOn ? myName : null,
        undefined,
        !privateOn && route.direct === true,
      );
      if (sent && explicit.length && !privateOn && !route.direct && key === routeKey())
        onRouteReset(key);
    } finally {
      sending = false;
      button.disabled = false;
    }
  }
  return { submit, isSending: () => sending };
}

export function bindComposer({ read, api, acceptMessage, onPrivate }) {
  const { currentRoute, routeKey, renderMentionTarget } = bindTargets(read, showComposerError);
  const mentions = attachMentions({ read, resizeInput });
  function showComposerError(text, info = false) {
    $('composerError').className = info ? 'hint' : 'error';
    $('composerError').setAttribute('role', info ? 'status' : 'alert');
    $('composerError').textContent = text;
    $('composerError').hidden = text === '';
  }

  // 혼잣말 토글. 눌렀는지가 보내기 전에 분명해야 한다 — 버튼 자체와 입력창 전체를
  // 함께 물들여, 공개로 쓸 말이 혼잣말로 나가는 것보다 훨씬 나쁜 사고(혼잣말이
  // 공개로 새는 것)를 막는다.
  function setPrivate(on) {
    onPrivate(on);
    renderMentionTarget();
    $('privateToggle').setAttribute('aria-pressed', String(on));
    $('privateToggle').textContent = on ? '🔒 혼잣말 켜짐' : '🔒 혼잣말';
    $('composer').classList.toggle('private', on);
    $('composerHint').classList.toggle('private', on);
    $('publicHint').hidden = on;
    $('privateHint').hidden = !on;
    mentions.hide();
  }

  $('privateToggle').addEventListener('click', () => setPrivate(!read().privateOn));

  async function sendMessage(
    body,
    kind = 'text',
    privateTo = null,
    decisionRequestId = undefined,
    direct = false,
  ) {
    const { current, token } = read();
    if (!current || !body.trim()) return;
    showComposerError('');
    const threadId = current.id;
    const active = () => read().token === token && read().current?.id === threadId;
    const raw = $('input').value;
    try {
      const sent = await api('/threads/' + threadId + '/messages', {
        method: 'POST',
        body: JSON.stringify({
          authorType: 'human',
          kind,
          body,
          privateTo,
          decisionRequestId,
          direct,
          deliveryMode: direct ? 'direct' : 'auto',
        }),
      });
      if (!active()) return;
      acceptMessage(sent);
      // A new draft may have been typed while waiting for the server.
      if (kind === 'text' && $('input').value === raw) {
        $('input').value = '';
        resizeInput();
        renderMentionTarget();
      }
      return sent;
    } catch (err) {
      if (active()) showComposerError('보내지 못했습니다: ' + err.message);
    }
  }
  const { submit, isSending } = createSubmission({
    input: $('input'),
    button: $('send'),
    read,
    currentRoute,
    routeKey,
    sendMessage,
    showError(label) {
      showComposerError(label);
      document.querySelector('[data-route-mode=agents]').focus();
    },
    onRouteReset(key) {
      localStorage.setItem(key, 'auto');
      renderMentionTarget();
    },
  });
  function resizeInput() {
    const box = $('input');
    box.style.height = 'auto';
    box.style.height = `${Math.min(box.scrollHeight, Math.max(48, Math.min(160, innerHeight * 0.2)))}px`;
  }
  window.addEventListener('resize', resizeInput);

  $('composer').addEventListener('submit', (e) => {
    e.preventDefault();
    void submit();
  });

  $('input').addEventListener('input', resizeInput);
  $('input').addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;

    if (mentions.handleKey(e)) return;
    if (e.key !== 'Enter' || e.shiftKey) return;
    e.preventDefault();
    void submit();
  });
  return { sendMessage, renderMentionTarget, showComposerError, setPrivate, resizeInput, isSending };
}
