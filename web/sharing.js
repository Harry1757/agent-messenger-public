import { $, el } from './dom.js';
import { createResourceCards } from './resource-card.js';

export function bindSharing({ read, api }) {
  /* --------------------------------------------------------- 소유자 자료 공유 */

  let sharingBusy = false;
  function renderSharingAudience() {
    const { myName, members } = read();
    const chosen = new Set(
      [...$('sharingAudience').querySelectorAll('input:checked')].map((input) => input.value),
    );
    $('sharingAudience').replaceChildren();
    for (const name of [...new Set([myName, ...members.map((member) => member.name)])].filter(Boolean)) {
      const label = el('label', 'sharing-check');
      const input = el('input');
      input.type = 'checkbox';
      input.name = 'audience';
      input.value = name;
      input.checked = chosen.has(name);
      label.append(input, el('span', null, `${name}${name === myName ? ' (나)' : ''}`));
      $('sharingAudience').append(label);
    }
  }
  function sharingAvailable() {
    return typeof window.desktopMessenger?.sharingList === 'function';
  }
  function renderSharingPolicies(result) {
    const { threads } = read();
    const sharingPolicies = result.policies ?? [];
    $('workFolderAdd').hidden = result.workFolders !== true;
    $('sharingForm').hidden = true;
    $('sharingPolicies').replaceChildren();
    const active = sharingPolicies.filter((policy) => !policy.revoked);
    if (!active.length)
      $('sharingPolicies').append(el('p', 'panel-note', '허용한 파일·폴더가 없습니다.'));
    for (const policy of active) {
      const card = el('article', 'sharing-policy');
      card.append(
        el('strong', null, `${policy.kind === 'directory' ? '폴더' : '파일'} · ${policy.label}`),
      );
      card.append(
        el(
          'p',
          'panel-note',
          policy.dependency
            ? '관련 패키지 · 현재 대화에서 읽기 가능 · 원래 프로젝트의 허용에 연결됨'
            : policy.workFolder
              ? '사내 대화에서 읽기 가능 · 추가 승인 없음 · 수정·삭제 불가'
              : `기존 개별 공유: ${policy.audience.join(', ')} · ${policy.threadId ? threads.find((thread) => thread.id === policy.threadId)?.title || '지정한 대화' : '선택한 사람과의 모든 대화'}`,
        ),
      );
      if (policy.kind === 'directory') {
        const details = el('details');
        details.append(el('summary', null, `제외 항목 ${policy.excluded?.length ?? 0}개`));
        const form = el('form');
        const label = el('label', 'panel-label', '공유 폴더 안의 상대 경로 · 한 줄에 하나');
        const input = el('textarea', 'field');
        input.id = `exclude-${policy.id}`;
        input.name = 'excluded';
        label.htmlFor = input.id;
        input.rows = 3;
        input.value = (policy.excluded ?? []).join('\n');
        const save = el('button', 'btn-quiet', '제외 목록 저장');
        save.type = 'submit';
        form.append(label, input, save);
        form.addEventListener('submit', (event) => {
          event.preventDefault();
          void sharingAction(
            () =>
              window.desktopMessenger.sharingExclude({
                id: policy.id,
                excluded: input.value
                  .split('\n')
                  .map((value) => value.trim())
                  .filter(Boolean),
              }),
            '제외 목록을 저장했습니다.',
          );
        });
        details.append(form);
        card.append(details);
      }
      const revoke = el('button', 'btn-quiet', '공유 철회');
      revoke.type = 'button';
      revoke.addEventListener(
        'click',
        () =>
          void sharingAction(
            () => window.desktopMessenger.sharingRevoke({ id: policy.id }),
            '공유를 철회했습니다. 이후 읽기는 허용하지 않습니다.',
          ),
      );
      card.append(revoke);
      $('sharingPolicies').append(card);
    }
  }
  async function refreshSharing() {
    renderSharingAudience();
    $('sharingForm').hidden = true;
    if (!sharingAvailable()) {
      $('sharingStatus').textContent =
        '자료를 소유한 PC의 최신 데스크톱 앱에서 파일·폴더를 선택해 주세요.';
      return;
    }
    try {
      const snapshot = await window.desktopMessenger.sharingList();
      renderSharingPolicies(snapshot);
      $('sharingStatus').textContent = snapshot.workFolders
        ? ''
        : '현재 앱은 기존 공유 설정을 사용 중입니다. 업무 폴더 기능은 통합 업데이트에 포함됩니다.';
    } catch {
      $('sharingStatus').textContent = '공유 목록을 불러오지 못했습니다. 다시 시도해 주세요.';
    }
  }
  async function sharingAction(action, success) {
    if (sharingBusy) return;
    sharingBusy = true;
    const controls = [...$('sharingSettings').querySelectorAll('button')];
    controls.forEach((button) => (button.disabled = true));
    try {
      renderSharingPolicies(await action());
      $('sharingStatus').textContent = success;
    } catch {
      $('sharingStatus').textContent =
        '공유 설정을 변경하지 못했습니다. 대상과 연결 상태를 확인한 뒤 다시 시도해 주세요.';
    } finally {
      sharingBusy = false;
      controls.forEach((button) => (button.disabled = false));
    }
  }
  $('sharingSettings').addEventListener('toggle', () => {
    if ($('sharingSettings').open) void refreshSharing();
  });
  $('workFolderAdd').addEventListener(
    'click',
    () =>
      void sharingAction(
        () =>
          window.desktopMessenger.sharingAdd({
            workFolder: true,
            kind: 'directory',
            audience: [],
            threadId: null,
          }),
        '업무 폴더 목록을 확인했습니다.',
      ),
  );
  $('sharingRefresh').addEventListener('click', () => void refreshSharing());
  $('sharingForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const audience = [...$('sharingAudience').querySelectorAll('input:checked')].map(
      (input) => input.value,
    );
    if (!audience.length) {
      $('sharingStatus').textContent = '읽기를 허용할 사람을 한 명 이상 직접 선택해 주세요.';
      return;
    }
    const threadId = $('sharingScope').value === 'thread' ? read().current?.id : null;
    if (threadId === undefined) {
      $('sharingStatus').textContent = '현재 대화를 먼저 선택해 주세요.';
      return;
    }
    if (!$('sharingConfirm').checked || !sharingAvailable()) return;
    const kind = event.submitter?.value;
    if (!['file', 'directory'].includes(kind)) return;
    void sharingAction(async () => {
      const result = await window.desktopMessenger.sharingAdd({ kind, audience, threadId });
      $('sharingConfirm').checked = false;
      return result;
    }, '공유 목록을 확인했습니다. 선택을 취소한 경우에는 바뀌지 않습니다.');
  });

  /* Structured resource requests are fetched separately; chat prose cannot grant access. */
  let resourceRefreshGeneration = 0;
  const resourceDisclosureState = new Map();
  const terminalResourceStates = new Set(['completed', 'failed', 'denied', 'cancelled']);
  const { renderResourceCard, resourceStatusLabel } = createResourceCards({
    el,
    api,
    refreshResourceRequests,
    sharingAvailable,
    getOwner: () => read().myName,
    desktop: window.desktopMessenger,
  });
  async function refreshResourceRequests() {
    const { current, token: session, myName } = read();
    const id = current?.id;
    if (!id || !session) {
      $('resourceRequests').hidden = true;
      return;
    }
    const generation = ++resourceRefreshGeneration;
    try {
      const requests = await api(`/threads/${encodeURIComponent(id)}/resources`);
      if (
        read().current?.id !== id ||
        read().token !== session ||
        generation !== resourceRefreshGeneration
      )
        return;
      const active = requests.filter((request) => !terminalResourceStates.has(request.status));
      const history = requests.filter((request) => terminalResourceStates.has(request.status));
      const groups = [];
      for (const [kind, items] of [
        ['active', active],
        ['history', history],
      ]) {
        if (!items.length) continue;
        const key = `${id}:${kind}`;
        const group = el('details', 'resource-group');
        group.dataset.resourceGroup = kind;
        group.open = resourceDisclosureState.get(key) ?? kind === 'active';
        const summary = el('summary');
        const needsMe = items.filter(
          (request) => request.owner === myName && request.status === 'waiting-owner',
        ).length;
        summary.textContent =
          kind === 'active'
            ? `진행 중인 자료 요청 ${items.length}건${needsMe ? ` · 내 확인 필요 ${needsMe}건` : ''}`
            : `지난 자료 요청 ${items.length}건`;
        if (kind === 'history') {
          for (const [status, label] of [
            ['completed', '완료'],
            ['failed', '실패'],
            ['denied', '거절'],
            ['cancelled', '취소'],
          ]) {
            const count = items.filter((request) => request.status === status).length;
            if (count)
              summary.append(
                document.createTextNode(' · '),
                resourceStatusLabel(status, `${label} ${count}건`),
              );
          }
        }
        group.append(summary);
        group.append(...(kind === 'history' ? [...items].reverse() : items).map(renderResourceCard));
        group.addEventListener('toggle', () => {
          if (group.isConnected) resourceDisclosureState.set(key, group.open);
        });
        groups.push(group);
      }
      $('resourceRequests').replaceChildren(...groups);
      $('resourceRequests').hidden = !requests.length;
    } catch {
      /* Existing connection status reports transport failures. */
    }
  }

  return { refreshResourceRequests, renderSharingAudience };
}
