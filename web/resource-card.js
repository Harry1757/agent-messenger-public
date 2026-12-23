const resourceLabels = {
  'waiting-owner': '소유자 확인 필요',
  'waiting-connection': '소유자 PC 연결 대기',
  running: '자료 읽는 중',
  reading: '자료 읽는 중',
  completed: '자료 읽기 완료',
  denied: '소유자가 거절함',
  failed: '자료 읽기 실패',
  cancelled: '요청 취소됨',
};

export function createResourceCards({
  el,
  api,
  refreshResourceRequests,
  sharingAvailable,
  getOwner,
  desktop,
}) {
  function resourceStatusLabel(status, text) {
    const label = el('span', 'resource-status', text);
    label.dataset.resourceStatus = status;
    return label;
  }
  function renderResourceCard(request) {
    const myName = getOwner();
    const card = el('article', 'resource-card');
    card.dataset.resourceId = request.id;
    card.dataset.resourceStatus = request.status;
    const heading = el('div', 'resource-card-heading');
    heading.append(
      el('strong', null, `${request.owner}님의 자료`),
      resourceStatusLabel(request.status, resourceLabels[request.status] || '상태 확인 중'),
    );
    card.append(heading);
    card.append(
      el(
        'p',
        'panel-note',
        `${request.action === 'list' ? '폴더 목록' : '파일 읽기'} · ${request.path || '선택한 폴더'}`,
      ),
    );
    card.append(
      el(
        'p',
        'panel-note',
        `요청한 사람: ${request.requester} · 읽을 사람: ${request.audience.join(', ')} · 현재 대화`,
      ),
    );
    const note = el('p', 'panel-note');
    note.setAttribute('role', 'status');
    card.append(note);
    if (request.status === 'denied')
      note.textContent = '소유자가 읽기를 거절했습니다. 이 요청은 다시 실행하지 않습니다.';
    else if (request.status === 'waiting-connection')
      note.textContent = '읽기는 허용됐습니다. 소유자 앱이 연결되면 원래 요청을 이어갑니다.';
    else if (request.status === 'failed')
      note.textContent =
        '읽기 또는 답변 처리에 실패했습니다. 권한 거절과는 다릅니다. 현재 앱이 상세 원인을 제공하지 않아 경로·연결 중 어느 문제인지는 확정할 수 없습니다.';
    else if (request.status === 'waiting-owner')
      note.textContent = '실패가 아니라 소유자의 읽기 허용을 기다리는 중입니다.';
    async function decide(body) {
      await api(`/resources/${encodeURIComponent(request.id)}/decision`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    }
    async function act(action) {
      const controls = [...card.querySelectorAll('button')];
      controls.forEach((button) => (button.disabled = true));
      try {
        await action();
        await refreshResourceRequests();
      } catch {
        note.textContent =
          '처리하지 못했습니다. 요청 상태와 소유자 PC 연결을 확인한 뒤 다시 시도해 주세요.';
      } finally {
        controls.forEach((button) => (button.disabled = false));
      }
    }
    if (request.owner === myName && request.status === 'waiting-owner') {
      if (request.waitReason === 'sensitive') {
        card.append(
          el(
            'p',
            'panel-note',
            '민감정보가 감지되어 읽기를 멈췄습니다. 값을 가린 내용만 표시된 사람에게 공유할 수 있습니다.',
          ),
        );
        if (request.preview) card.append(el('pre', 'resource-preview', request.preview));
        const approve = el('button', 'btn-quiet', '민감한 값을 가린 내용만 공유 승인');
        approve.type = 'button';
        approve.addEventListener(
          'click',
          () => void act(() => decide({ approved: true, policyId: request.policyId })),
        );
        card.append(approve);
      } else {
        card.append(
          el(
            'p',
            'panel-note',
            '이 자료를 읽어 현재 대화에 공유해도 될까요? 선택한 파일 또는 요청한 폴더를 이 대화에서 계속 허용합니다. 사내 전체 공유로 바뀌지 않으며 수정·삭제는 실행하지 않습니다.',
          ),
        );
        for (const kind of request.action === 'list' ? ['directory'] : ['file']) {
          const button = el(
            'button',
            'btn-quiet',
            kind === 'file' ? '이 대화에 허용할 파일 선택' : '요청한 폴더 선택 · 이 대화에 허용',
          );
          button.type = 'button';
          button.disabled = !sharingAvailable();
          button.addEventListener(
            'click',
            () =>
              void act(async () => {
                const before = await desktop.sharingList();
                const result = await desktop.sharingAdd({
                  kind,
                  audience: request.audience,
                  threadId: request.threadId,
                });
                const policy = result.policies.find(
                  (item) => !item.revoked && !before.policies.some((old) => old.id === item.id),
                );
                if (!policy) {
                  note.textContent = '선택을 취소했습니다. 읽기를 승인하지 않았습니다.';
                  return;
                }
                await decide({ approved: true, policyId: policy.id, path: policy.prefix || '' });
                note.textContent =
                  '승인했습니다. 원래 질문을 이어서 처리하며, 같은 대화에서 이 범위는 다시 묻지 않습니다.';
              }),
          );
          card.append(button);
        }
        if (!sharingAvailable())
          card.append(el('p', 'panel-note', '자료를 소유한 PC의 최신 데스크톱 앱에서 선택해 주세요.'));
      }
      const reject = el('button', 'btn-quiet', '거절');
      reject.type = 'button';
      reject.addEventListener('click', () => void act(() => decide({ approved: false })));
      card.append(reject);
    }
    if (
      request.requester === myName &&
      ['waiting-owner', 'waiting-connection', 'running'].includes(request.status)
    ) {
      const cancel = el('button', 'btn-quiet', '요청 취소');
      cancel.type = 'button';
      cancel.addEventListener(
        'click',
        () =>
          void act(() => api(`/resources/${encodeURIComponent(request.id)}/cancel`, { method: 'POST' })),
      );
      card.append(cancel);
    }
    return card;
  }
  return { renderResourceCard, resourceStatusLabel };
}
