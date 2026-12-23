import { $, el } from './dom.js';
import { routeMessage, previousTargets, conversationMembers } from './routing.js?v=direct-2';

export function bindTargets(read, showComposerError) {
  function routeKey() {
    const { myName, current } = read();
    return 'message-route-v1:' + myName + ':' + current?.id;
  }
  function currentRoute() {
    const { messages, myName, members, privateOn } = read();
    return routeMessage({
      text: $('input').value,
      history: messages,
      me: myName,
      members: members.map((m) => m.name),
      mode: localStorage.getItem(routeKey()) || 'auto',
      privateOn,
    });
  }
  function renderMentionTarget() {
    const { current, messages, myName, members, privateOn } = read();
    $('mentionTarget').hidden = !current;
    if (!current) return;
    let saved = localStorage.getItem(routeKey()) || 'auto';
    const participants = conversationMembers(
      messages,
      myName,
      members.map((m) => m.name),
    );
    let selected = [];
    if (saved.startsWith('targets:')) {
      try {
        selected = JSON.parse(saved.slice(8));
      } catch {}
    }
    if (!Array.isArray(selected)) selected = [];
    if (messages.length && selected.some((n) => !participants.includes(n))) {
      selected = selected.filter((n) => participants.includes(n));
      saved = 'targets:' + JSON.stringify(selected);
      localStorage.setItem(routeKey(), saved);
    }
    const mode = saved.startsWith('targets:') ? 'agents' : saved;
    for (const button of document.querySelectorAll('[data-route-mode]')) {
      button.setAttribute('aria-pressed', String(button.dataset.routeMode === mode));
      button.disabled = privateOn;
    }
    const people = $('routePeople');
    people.hidden = mode !== 'agents' || privateOn;
    const signature = JSON.stringify(participants);
    if (people.dataset.people !== signature) {
      people.replaceChildren(
        ...participants.map((name) => {
          const label = el('label', 'route-person');
          const input = document.createElement('input');
          input.type = 'checkbox';
          input.value = name;
          input.addEventListener('change', () => {
            const names = [...people.querySelectorAll('input:checked')].map((i) => i.value);
            localStorage.setItem(routeKey(), 'targets:' + JSON.stringify(names));
            renderMentionTarget();
            showComposerError('');
          });
          label.append(input, document.createTextNode(name));
          return label;
        }),
      );
      people.dataset.people = signature;
    }
    for (const input of people.querySelectorAll('input')) input.checked = selected.includes(input.value);
    $('mentionTargetText').textContent = privateOn
      ? '내 에이전트 · 나에게만 보임'
      : currentRoute().label;
  }
  for (const button of document.querySelectorAll('[data-route-mode]'))
    button.addEventListener('click', () => {
      const { messages, myName, members } = read();
      let mode = button.dataset.routeMode;
      if (mode === 'agents') {
        const previous = localStorage.getItem(routeKey());
        mode = previous?.startsWith('targets:')
          ? previous
          : 'targets:' +
            JSON.stringify(
              previousTargets(
                messages,
                myName,
                members.map((m) => m.name),
              ),
            );
      }
      localStorage.setItem(routeKey(), mode);
      renderMentionTarget();
      showComposerError('');
    });
  $('input').addEventListener('input', renderMentionTarget);

  return { currentRoute, routeKey, renderMentionTarget };
}
