// Prefer per-task events. Older agents report only heartbeat and mention state.
export function pendingInfo(context) {
  const { current, taskStatesByThread, privateOn, messages, myName } = context;
  if (!current) return null;
  const tasks = taskStatesByThread?.get(current.id) ?? [];
  const latest = new Map();
  const privateScope = privateOn || messages[messages.length - 1]?.privateTo === myName;
  for (const task of tasks) {
    if (privateScope && task.owner !== myName) continue;
    const message = messages.find((message) => message.id === task.messageId);
    if (message?.privateTo && message.privateTo !== myName) continue;
    const previous = latest.get(task.owner);
    if (!previous || task.messageId >= previous.messageId) latest.set(task.owner, task);
  }
  const legacy = legacyPendingInfo(context);
  if (!latest.size) return legacy;
  const fallback = legacy
    ? (legacy.items ?? legacy.who.split(', ').map((who) => ({ ...legacy, who }))).filter(
        (item) => !latest.has(item.who),
      )
    : [];
  const items = [...latest.values()].map((task) => ({
    who: task.owner,
    state: task.state,
    reason: task.reason,
    running: task.state === 'running',
  }));
  items.push(...fallback);
  return { items, who: items.map((item) => item.who).join(', ') };
}

function legacyPendingInfo({ current, messages, myName, privateOn, agents, mentionedIn, agentOnline }) {
  if (current === null) return null;

  const last = messages[messages.length - 1];
  const request = messages.findLast((m) => m.authorType === 'human' && m.kind === 'text' && !m.direct);
  const outstanding =
    request && !request.direct && !current.paused && (!privateOn || request.privateTo === myName)
      ? [...new Set(request.privateTo ? [request.privateTo] : mentionedIn(request.body))].filter(
          (name) =>
            !messages.some(
              (m) =>
                m.id > request.id &&
                m.authorType === 'agent' &&
                m.author === name &&
                m.privateTo === request.privateTo,
            ),
        )
      : [];
  const offline = outstanding.filter((name) => !agentOnline(name));
  const privateScope = privateOn || last?.privateTo === myName;
  // 공개 대화의 작업 상태가 혼잣말 응답인 것처럼 표시되지 않게 한다.
  const busy = agents.filter(
    (a) => a.online && a.busyThreadId === current.id && (!privateScope || a.user === myName),
  );
  if (busy.length > 0) {
    return {
      who: busy.map((a) => a.user).join(', '),
      items: [
        ...busy.map((a) => ({ who: a.user, since: Date.parse(a.reportedAt), running: true })),
        ...offline.map((who) => ({ who, warn: true })),
      ],
      since: Math.min(...busy.map((a) => Date.parse(a.reportedAt))),
      warn: false,
      running: true,
      offline,
    };
  }

  // 2) 아직 아무도 시작하지 않았다 — 누구를 기다리는 중인지는 마지막 메시지가 안다.
  if (current.paused || messages.length === 0) return null;
  if (offline.length) return { who: offline.join(', '), since: null, warn: true };
  // Direct human messages do not cancel an earlier request to an agent.
  if (!request || outstanding.length === 0) return null;
  return {
    who: outstanding.join(', '),
    since: Date.parse(request.createdAt),
    warn: false,
    running: false,
  };
}

export function createTaskRefresh({ read, api, onTasks }) {
  let generation = 0;
  return async function refreshTaskStates() {
    const { current, token } = read();
    if (!current || !token) return;
    const sequence = ++generation;
    try {
      const tasks = await api('/threads/' + encodeURIComponent(current.id) + '/tasks');
      if (sequence === generation && token === read().token && current.id === read().current?.id)
        onTasks(current.id, tasks);
    } catch {
      /* Keep the last confirmed state until the next successful refresh. */
    }
  };
}
