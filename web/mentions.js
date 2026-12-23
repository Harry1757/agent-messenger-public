import { $, el } from './dom.js';
export function attachMentions({ read, resizeInput }) {
  let mentionChoices = [];
  let mentionIndex = 0;
  let mentionRange = null;
  function hideMentions() {
    $('mentionMenu').hidden = true;
    $('input').removeAttribute('aria-activedescendant');
    mentionRange = null;
  }
  function updateMentions() {
    const { members, privateOn, myName } = read();
    const input = $('input');
    const prefix = input.value.slice(0, input.selectionStart);
    const match = prefix.match(/(?:^|\s)@([\p{L}\p{N}_-]*)$/u);
    if (!match || input.selectionStart !== input.selectionEnd) {
      hideMentions();
      return;
    }
    mentionRange = { start: input.selectionStart - match[1].length - 1, end: input.selectionStart };
    mentionChoices = members.filter(
      (m) =>
        (!privateOn || m.name === myName) &&
        m.name.toLocaleLowerCase().startsWith(match[1].toLocaleLowerCase()),
    );
    if (!mentionChoices.length) {
      hideMentions();
      return;
    }
    mentionIndex = 0;
    renderMentionChoices();
  }
  function renderMentionChoices() {
    const { myName } = read();
    const menu = $('mentionMenu');
    menu.replaceChildren();
    mentionChoices.forEach((m, i) => {
      const option = el('button', 'mention-option', `@${m.name}${m.name === myName ? ' (나)' : ''}`);
      option.type = 'button';
      option.tabIndex = -1;
      option.id = `mention-option-${i}`;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(i === mentionIndex));
      option.addEventListener('pointerdown', (e) => e.preventDefault());
      option.addEventListener('click', () => chooseMention(i));
      menu.appendChild(option);
    });
    menu.hidden = false;
    $('input').setAttribute('aria-activedescendant', `mention-option-${mentionIndex}`);
    menu.children[mentionIndex]?.scrollIntoView({ block: 'nearest' });
  }
  function chooseMention(index) {
    if (!mentionRange) return;
    const input = $('input');
    input.setRangeText(`@${mentionChoices[index].name} `, mentionRange.start, mentionRange.end, 'end');
    hideMentions();
    resizeInput();
    input.focus();
  }
  $('input').addEventListener('input', (e) => {
    if (!e.isComposing) updateMentions();
  });
  $('input').addEventListener('compositionend', updateMentions);
  $('input').addEventListener('click', updateMentions);
  $('input').addEventListener('blur', hideMentions);
  $('input').addEventListener('keyup', (e) => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) updateMentions();
  });

  function handleKey(e) {
    if ($('mentionMenu').hidden) return false;
    if (e.key === 'Escape') hideMentions();
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      mentionIndex =
        (mentionIndex + (e.key === 'ArrowDown' ? 1 : -1) + mentionChoices.length) %
        mentionChoices.length;
      renderMentionChoices();
    } else if (e.key === 'Enter' && !e.shiftKey) chooseMention(mentionIndex);
    else return false;
    e.preventDefault();
    return true;
  }
  return { hide: hideMentions, handleKey };
}
