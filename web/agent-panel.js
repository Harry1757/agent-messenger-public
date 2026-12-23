import { $, el } from './dom.js';
import { createSelectMenu } from './select-menu.js?v=2';

export function bindAgentPanel({ read, agentOf, api, onSettings, renderSharingAudience }) {
  const selectMenus = ['toolSelect', 'modelSelect'].map((id) => createSelectMenu($(id)));
  // 어댑터가 있는 도구 전부 — daemon/adapters/index.ts 의 ADAPTERS 와 같아야 한다.
  // 설치되지 않은 것도 보여 주되 고를 수 없게 한다. 목록에 아예 없으면 "왜 없지" 가 된다.
  const TOOLS = ['claude', 'codex'];

  // 도구별 모델 후보. 도구가 알려주는 목록이 없어 여기에 적는다 — 여기 없는 값이
  // 이미 설정돼 있으면 그 값도 함께 보여 준다(아래 optionsFor).
  // Codex는 이 기기에서 실제 호출한 모델을 후보로 제공한다.
  const MODELS = {
    claude: ['claude-fable-5-1', 'claude-opus-5', 'claude-sonnet-5', 'claude-haiku-4-5-20251001'],
    codex: [
      'gpt-6-astra',
      'gpt-5.6-sol',
      'gpt-5.6-terra',
      'gpt-5.6-luna',
      'gpt-5.5',
      'gpt-5.3-codex-spark',
    ],
  };
  const MODEL_LABELS = {
    'claude-fable-5-1': 'Claude Fable 5.1',
    'claude-opus-5': 'Claude Opus 5',
    'claude-sonnet-5': 'Claude Sonnet 5',
    'claude-haiku-4-5-20251001': 'Claude Haiku 4.5 (2025-10-01)',
  };

  function optionsFor(select, options, value) {
    select.textContent = '';
    const all = options.some((o) => o.value === value)
      ? options
      : [...options, { value, label: `${value} (직접 설정한 값)` }];
    for (const o of all) {
      const node = el('option', null, o.label);
      node.value = o.value;
      if (o.disabled) node.disabled = true;
      select.appendChild(node);
    }
    select.value = value;
  }

  function renderMembers() {
    const { members, myName } = read();
    renderSharingAudience();
    $('memberCount').textContent = String(members.length);
    $('members').replaceChildren();
    for (const member of [...members].sort((a, b) => a.name.localeCompare(b.name, 'ko'))) {
      const row = el('li', 'member-row');
      const state = agentOf(member.name);
      const online = state?.online && state.toolOk;
      const dot = el('span', `dot${online ? ' ok' : ''}`);
      dot.setAttribute('aria-hidden', 'true');
      row.append(
        dot,
        el('span', 'member-name', member.name + (member.name === myName ? ' (나)' : '')),
        el('span', 'member-state', online ? 'AI 연결됨' : 'AI 미연결'),
      );
      $('members').appendChild(row);
    }
  }

  function renderAgentPanel() {
    const { myName, settings } = read();
    renderMembers();
    $('accountName').textContent = myName || '내 계정';
    const mine = agentOf(myName);
    const dot = $('daemonDot');
    const text = $('daemonText');
    const help = $('daemonHelp');

    if (mine === null) {
      dot.className = 'dot';
      text.textContent = '데몬이 연결된 적 없음';
      help.textContent = '내 컴퓨터에서 npm run setup 을 마친 뒤 npm run daemon 을 실행하세요.';
      help.className = 'panel-note';
    } else if (!mine.online) {
      dot.className = 'dot err';
      text.textContent = '데몬 꺼짐';
      help.textContent = '터미널에서 npm run daemon 을 다시 실행하세요.';
      help.className = 'panel-note warn';
    } else if (mine.busyThreadId !== null) {
      dot.className = 'dot warn';
      text.textContent = '데몬 실행 중';
      help.textContent = '';
    } else {
      dot.className = 'dot ok';
      text.textContent = '데몬 연결됨';
      help.textContent = '';
    }

    // 고른 도구를 쓸 수 없다는 보고는 반드시 보인다 — 조용히 실패하지 않는다.
    if (mine !== null && mine.toolOk === false && mine.toolError) {
      help.textContent = mine.toolError;
      help.className = 'panel-note warn';
    }

    const available = mine?.availableTools ?? [];
    const configuredTool = mine?.configuredTool ?? mine?.tool;
    const followLabel = configuredTool ? `데몬 설정 따름 (${configuredTool})` : '데몬 설정 따름';
    optionsFor(
      $('toolSelect'),
      [
        { value: '', label: followLabel },
        ...TOOLS.map((t) => ({
          value: t,
          label: available.includes(t) ? t : `${t} (이 컴퓨터에 없음)`,
          disabled: mine !== null && !available.includes(t),
        })),
      ],
      settings.tool ?? '',
    );

    const modelTool = settings.tool ?? configuredTool ?? '';
    const forTool = MODELS[modelTool] ?? [];
    const displayedModel = settings.model ?? (mine?.tool === modelTool ? mine.model : null) ?? '';
    optionsFor(
      $('modelSelect'),
      [
        { value: '', label: '모델을 선택하세요', disabled: true },
        ...forTool.map((m) => ({ value: m, label: MODEL_LABELS[m] ?? m })),
        { value: '__custom', label: '직접 입력…' },
      ],
      displayedModel,
    );
    $('modelBrief').textContent = displayedModel || '모델 선택';
    $('modelBrief').title = displayedModel || '사용할 모델을 선택하세요';
    $('modelDetail').textContent = displayedModel
      ? `다음 요청 모델: ${displayedModel}`
      : '모델을 선택하면 다음 요청부터 적용됩니다.';

    // 데몬이 보고한 적이 없으면 무엇이 깔려 있는지 알 수 없어 고르게 할 수 없다.
    $('toolSelect').disabled = mine === null;
    $('modelSelect').disabled = mine === null;
    selectMenus.forEach((menu) => menu.sync());
  }

  function setSettingsNote(text, warn) {
    $('settingsStatus').textContent = text;
    $('settingsStatus').className = warn ? 'panel-note warn' : 'panel-note';
  }

  async function saveSettings(tool, model) {
    const session = read().token;
    try {
      const saved = await api('/agent/settings', {
        method: 'POST',
        body: JSON.stringify({ tool, model }),
      });
      if (session !== read().token) return;
      onSettings(saved);
      renderAgentPanel();
      setSettingsNote('계정에 저장했습니다. 앱을 다시 열어도 유지되며 다음 요청부터 적용됩니다.');
    } catch (err) {
      if (session !== read().token) return;
      renderAgentPanel();
      setSettingsNote(`저장하지 못했습니다: ${err.message}`, true);
    }
  }

  $('toolSelect').addEventListener('change', () => {
    const tool = $('toolSelect').value || null;
    // 도구를 바꾸면 그 도구에 없는 모델은 함께 비운다 — 남겨두면 다음 실행이
    // 모르는 모델 이름으로 실패한다.
    const chosen = $('modelSelect').value;
    saveSettings(tool, (MODELS[tool] ?? []).includes(chosen) ? chosen : null);
  });

  $('modelSelect').addEventListener('change', () => {
    const custom = $('modelSelect').value === '__custom';
    $('customModelForm').hidden = !custom;
    if (custom) {
      $('customModel').focus();
      return;
    }
    saveSettings(
      $('toolSelect').value ||
        agentOf(read().myName)?.configuredTool ||
        agentOf(read().myName)?.tool ||
        null,
      $('modelSelect').value || null,
    );
  });

  $('customModelForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const model = $('customModel').value.trim();
    if (!model || /[\s\\/]/.test(model)) {
      setSettingsNote('공백 없이 모델 이름을 입력하세요.', true);
      return;
    }
    $('customModelForm').hidden = true;
    saveSettings(
      $('toolSelect').value ||
        agentOf(read().myName)?.configuredTool ||
        agentOf(read().myName)?.tool ||
        null,
      model,
    );
  });

  return { renderAgentPanel, renderMembers, setSettingsNote };
}
