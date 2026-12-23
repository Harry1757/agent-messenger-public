// Only the current stream may apply events after a reconnect or a sign-out.
export function createRealtime({ onSync, onEvent, onStatus, open = (url) => new EventSource(url) }) {
  let source = null;
  function disconnect() {
    const old = source;
    source = null;
    old?.close();
  }
  function connect(token) {
    disconnect();
    const stream = open('/api/events?token=' + encodeURIComponent(token));
    source = stream;
    const active = () => source === stream;
    stream.onopen = async () => {
      if (!active()) return;
      try {
        await onSync(active);
        if (active()) onStatus('ok', '연결됨');
      } catch (err) {
        if (active()) onStatus('err', '동기화 실패 — ' + err.message);
      }
    };
    stream.onerror = () => {
      if (active()) onStatus('err', '연결 끊김 — 다시 연결하는 중');
    };
    stream.onmessage = async (event) => {
      if (!active()) return;
      try {
        await onEvent(JSON.parse(event.data), active);
      } catch (err) {
        if (active()) onStatus('err', '동기화 실패 — ' + err.message);
      }
    };
  }
  return { connect, disconnect };
}
