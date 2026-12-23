import { $ } from './dom.js';
// The fetch can finish after a live event, a room change or a reconnect.
export function mergeMessages(snapshot, live) {
  return [...new Map([...snapshot, ...live].map((message) => [message.id, message])).values()].sort(
    (a, b) => a.id - b.id,
  );
}

export function createThreadReader({ api, read, apply }) {
  let revision = 0;
  async function reload() {
    const { current, token } = read();
    if (!current) return false;
    const id = current.id,
      request = ++revision;
    const active = () => request === revision && read().current?.id === id && read().token === token;
    try {
      const rows = await api('/threads/' + id + '/messages');
      if (!active()) return false;
      apply(mergeMessages(rows, read().messages));
      return true;
    } catch (error) {
      if (!active()) return false;
      throw error;
    }
  }
  return {
    reload,
    invalidate() {
      revision++;
    },
  };
}

export function bindThreadActions({
  api,
  read,
  openThread,
  refreshThreads,
  hide,
  restore,
  setStatus,
  workspaceLayout,
}) {
  function startNewThread() {
    workspaceLayout.openNavigation();
    $('newThreadBtn').hidden = true;
    $('newThreadForm').hidden = false;
    $('newThreadError').hidden = true;
    $('newThreadTitle').focus();
  }

  function closeNewThread() {
    $('newThreadForm').hidden = true;
    $('newThreadBtn').hidden = false;
    $('newThreadTitle').value = '';
    $('newThreadError').hidden = true;
  }

  $('newThreadBtn').addEventListener('click', startNewThread);
  $('newThreadCancel').addEventListener('click', closeNewThread);
  $('newThreadTitle').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeNewThread();
  });

  $('newThreadForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = $('newThreadTitle').value.trim();
    if (title === '') {
      $('newThreadError').textContent = '제목을 입력하세요';
      $('newThreadError').hidden = false;
      return;
    }
    const { token } = read();
    try {
      const t = await api('/threads', { method: 'POST', body: JSON.stringify({ title }) });
      if (read().token !== token) return;
      closeNewThread();
      await refreshThreads();
      if (read().token === token) await openThread(t.id);
    } catch (err) {
      if (read().token !== token) return;
      $('newThreadError').textContent = err.message;
      $('newThreadError').hidden = false;
    }
  });

  $('resumeBtn').addEventListener('click', async () => {
    const { current } = read();
    if (!current) return;
    try {
      await api(`/threads/${current.id}/resume`, { method: 'POST' });
    } catch (err) {
      setStatus('err', err.message);
    }
  });

  // 내 목록에서 먼저 숨기고 삭제에 실패하면 같은 계정에서만 복구한다.
  $('deleteThreadBtn').addEventListener('click', async () => {
    const { current, token } = read();
    if (!current || $('deleteThreadBtn').disabled) return;
    const removed = current;
    if (
      !confirm(
        `“${removed.title}” 대화를 내 목록에서 삭제할까요? 내 미처리 결정 요청도 취소됩니다. 다른 참여자의 기록은 유지됩니다.`,
      )
    )
      return;
    const button = $('deleteThreadBtn');
    button.disabled = true;

    hide(removed);
    try {
      await api('/threads/' + removed.id, { method: 'DELETE' });
    } catch (error) {
      if (read().token !== token) return;
      restore(removed);
      setStatus('err', '삭제하지 못해 목록에 복구했습니다: ' + error.message);
    } finally {
      button.disabled = false;
    }
  });
  $('resolveBtn').addEventListener('click', async () => {
    const { current } = read();
    if (!current) return;
    try {
      await api(`/threads/${current.id}/resolve`, {
        method: 'POST',
        body: JSON.stringify({ resolved: !current.resolved }),
      });
    } catch (err) {
      setStatus('err', err.message);
    }
  });

  return { startNewThread };
}
