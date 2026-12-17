import { PLANS, STATUS_LABELS, STORAGE_KEY, seedData, todayJst, shiftDate } from './data.mjs';
import {
  loadState,
  pendingTasks,
  completedPercent,
  daysUntil,
  riskFor,
  transitionTask,
  saveCase,
  adoptAiLabels,
  adoptAiSheetDraft,
  addTaskProposals,
  escapeHtml,
} from './model.mjs';
import {
  classifyText,
  draftMessage,
  draftMeetingSheet,
  extractTaskProposals,
  resolveProposalDate,
} from './ai.mjs';

const app = document.getElementById('app');
const notice = document.getElementById('notice');
const memoryStorage = { getItem: () => null };
let storage;
try {
  storage = window.localStorage;
} catch {
  storage = memoryStorage;
}
const loaded = loadState(storage);
let state = loaded.state;
let role = 'planner';
let selectedId = state.cases[0].id;
let modal = null;
let returnFocus = null;
let noticeTimer;
const filters = { query: '', risk: 'all', task: 'all' };
/** デモ用AIの未採用の作業結果（保存しない。「採用」で初めて state へ反映する）。 */
let aiWork = {};
const aiWorkFor = (caseId) => (aiWork[caseId] ??= {});
const AI_NOTE =
  '<p class="muted">デモ用AI：ブラウザ内でルール判定しています（実LLMではありません）。外部送信は行いません。結果は「採用」するまで本文に反映されません。</p>';
const e = escapeHtml;
const dateLabel = (value) =>
  new Intl.DateTimeFormat('ja-JP', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${value}T00:00:00Z`));
const coupleName = (item) => `${item.groom}・${item.bride}`;
const caseFor = (id) => state.cases.find((item) => item.id === id);
const button = (label, action, extra = '', style = 'secondary') =>
  `<button type="button" class="button ${style}" data-action="${action}" ${extra}>${label}</button>`;
const caseAttrs = (item) => `data-case="${e(item.id)}"`;
const taskAttrs = (item, task) => `${caseAttrs(item)} data-task="${e(task.id)}"`;
const badge = (task) =>
  `<span class="badge ${{ not_started: 'neutral', submitted: 'warning', needs_fix: 'danger', confirmed: 'success' }[task.status]}">${STATUS_LABELS[task.status]}</span>`;
const riskBadge = (item) => {
  const risk = riskFor(item);
  return `<span class="badge ${{ high: 'danger', medium: 'warning', low: 'success' }[risk.level]}">${risk.label}</span>`;
};
const progress = (item) =>
  `<div class="progress-track" role="progressbar" aria-label="${e(coupleName(item))}の確認済の割合" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${completedPercent(item)}"><div class="progress-fill" style="width:${completedPercent(item)}%"></div></div>`;

function showNotice(message) {
  clearTimeout(noticeTimer);
  notice.textContent = message;
  notice.hidden = false;
  noticeTimer = setTimeout(() => {
    notice.hidden = true;
  }, 6000);
}

function persist(next) {
  state = next;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    showNotice('ブラウザに保存できませんでした。この画面を開いている間は操作を続けられます。');
    return false;
  }
  return true;
}

function route() {
  const [page = 'dashboard', id] = location.hash.slice(1).split('/');
  if (id && caseFor(id)) selectedId = id;
  if (['mypage', 'tasks', 'timeline'].includes(page)) role = 'couple';
  if (['dashboard', 'cases', 'case', 'prep'].includes(page)) role = 'planner';
  return { page: page || 'dashboard', id };
}

function heading(title, subtitle = '', actions = '') {
  return `<div class="page-heading"><div><p class="eyebrow">${role === 'planner' ? 'プランナー' : '新郎新婦'}</p><h1 tabindex="-1">${title}</h1>${subtitle ? `<p class="subtitle">${subtitle}</p>` : ''}</div><div class="actions">${actions}</div></div>`;
}

function navLink(href, label, active) {
  return `<a class="nav-link${active ? ' active' : ''}" href="#${href}" ${active ? 'aria-current="page"' : ''}>${label}</a>`;
}

function render(focusMain = false) {
  const current = route();
  let page;
  const item = caseFor(current.id || selectedId);
  if (current.id && !caseFor(current.id))
    page = `${heading('案件が見つかりません')}<div class="empty-state"><p>案件一覧からお選びください。</p><a class="button primary" href="#cases">案件一覧へ</a></div>`;
  else if (current.page === 'dashboard') page = dashboard();
  else if (current.page === 'cases') page = casesPage();
  else if (current.page === 'case') page = detailPage(item);
  else if (current.page === 'prep') page = prepPage(item);
  else if (current.page === 'mypage') page = coupleHome(item);
  else if (current.page === 'tasks') page = coupleTasks(item);
  else if (current.page === 'timeline') page = timelinePage(item);
  else
    page = `${heading('画面が見つかりません')}<a class="button primary" href="#dashboard">ダッシュボードへ</a>`;

  const navigation =
    role === 'planner'
      ? navLink('dashboard', 'ダッシュボード', current.page === 'dashboard') +
        navLink('cases', '案件一覧', ['cases', 'case', 'prep'].includes(current.page))
      : navLink(`mypage/${selectedId}`, 'ホーム', current.page === 'mypage') +
        navLink(`tasks/${selectedId}`, 'やること', current.page === 'tasks') +
        navLink(`timeline/${selectedId}`, 'タイムライン', current.page === 'timeline');
  app.innerHTML = `<header class="app-header"><div class="container header-inner">
    <a class="brand" href="#${role === 'planner' ? 'dashboard' : `mypage/${selectedId}`}" aria-label="Bellink ホーム"><span class="brand-mark" aria-hidden="true">B</span>Bellink</a>
    <div class="header-actions"><div class="role-switch" role="group" aria-label="デモの表示切替">
      <button type="button" data-action="role" data-role="planner" class="${role === 'planner' ? 'active' : ''}" aria-pressed="${role === 'planner'}">プランナー</button>
      <button type="button" data-action="role" data-role="couple" class="${role === 'couple' ? 'active' : ''}" aria-pressed="${role === 'couple'}">新郎新婦</button>
    </div>${button('デモを初期化', 'reset', '', 'secondary small')}</div></div></header>
    <div class="container"><div class="demo-banner"><strong>ログイン不要デモ</strong><span>架空のデータで操作を試せます。変更はこのブラウザだけに保存されます。</span></div>
    <div class="layout"><aside class="sidebar no-print"><nav aria-label="メニュー">${navigation}</nav>${role === 'couple' ? `<label class="field-label" for="couple-case">表示するカップル</label><select class="field" id="couple-case">${state.cases.map((entry) => `<option value="${e(entry.id)}" ${entry.id === selectedId ? 'selected' : ''}>${e(coupleName(entry))}</option>`).join('')}</select>` : `<p class="muted">プランナー / 佐藤 花子<br>サンプル式場 BRIDAL01</p>`}</aside>
    <main id="main-content" tabindex="-1">${page}</main></div></div>${modal ? renderModal() : ''}`;
  if (modal)
    app
      .querySelector(
        '[role="dialog"] input, [role="dialog"] textarea, [role="dialog"] select, [role="dialog"] button',
      )
      ?.focus();
  else if (focusMain) document.getElementById('main-content').focus();
}

function dashboard() {
  const pending = state.cases.reduce((sum, item) => sum + pendingTasks(item).length, 0);
  const high = state.cases.filter((item) => riskFor(item).level === 'high').length;
  const submitted = state.cases.reduce(
    (sum, item) => sum + item.tasks.filter((task) => task.status === 'submitted').length,
    0,
  );
  const follow = state.cases
    .filter((item) => riskFor(item).level !== 'low')
    .sort(
      (a, b) =>
        ({ high: 2, medium: 1, low: 0 })[riskFor(b).level] -
          { high: 2, medium: 1, low: 0 }[riskFor(a).level] ||
        a.weddingDate.localeCompare(b.weddingDate),
    );
  return `${heading('ダッシュボード', '佐藤 花子さんの担当状況です。', button('案件を登録', 'new-case', '', 'primary'))}
    <section class="summary-grid" aria-label="担当状況">${[
      [state.cases.length, '担当案件数'],
      [pending, '未提出のやること'],
      [high, '要フォローの案件'],
    ]
      .map(
        ([value, label]) =>
          `<div class="stat-card"><span class="muted">${label}</span><p class="stat-value">${value}<small>件</small></p></div>`,
      )
      .join('')}</section>
    <section class="section-gap"><div class="card-header"><h2>今日フォローすべきカップル</h2><span class="muted">確認待ちの提出 ${submitted}件</span></div><div class="follow-grid">${
      follow.length
        ? follow
            .map(
              (item) =>
                `<a class="card follow-card" href="#case/${e(item.id)}"><div class="card-header"><strong class="case-name">${e(coupleName(item))}</strong>${riskBadge(item)}</div><p class="meta">${e(item.code)} / ${dateLabel(item.weddingDate)}</p><ul class="reason-list">${riskFor(
                  item,
                )
                  .reasons.map((reason) => `<li>${reason}</li>`)
                  .join('')}</ul></a>`,
            )
            .join('')
        : '<div class="empty-state">いま気にかけたい案件はありません。</div>'
    }</div></section>
    <section class="section-gap card"><h2>デモの試し方</h2><ol class="reason-list"><li>「案件一覧」から気になる案件を開きます。</li><li>「新郎新婦の画面で見る」でやることを提出します。</li><li>「プランナー」に切り替えて、提出内容を確認します。</li><li>提出済みのやることカードと準備シートでは、デモ用AI（分類・下書き・起票案）も試せます。</li></ol><a class="button primary" href="#cases">案件一覧を見る</a></section>
    ${
      state.activity.length
        ? `<section class="section-gap card"><h2>最近の操作</h2><ul class="reason-list">${state.activity
            .slice(0, 5)
            .map((entry) => `<li>${e(entry.message)}</li>`)
            .join('')}</ul></section>`
        : ''
    }`;
}

function filteredCases() {
  const query = filters.query.trim().toLocaleLowerCase('ja-JP');
  return state.cases.filter(
    (item) =>
      `${coupleName(item)} ${item.code}`.toLocaleLowerCase('ja-JP').includes(query) &&
      (filters.risk === 'all' || riskFor(item).level === filters.risk),
  );
}

function casesResults() {
  const items = filteredCases();
  if (!items.length)
    return '<div class="empty-state"><h2>該当する案件はありません</h2><p>検索する名前や条件を変えてお試しください。</p></div>';
  return `<div class="table-wrap"><table class="table"><thead><tr><th scope="col">案件・カップル</th><th scope="col">挙式日 / プラン</th><th scope="col">確認済の割合</th><th scope="col">未提出</th><th scope="col">状況</th></tr></thead><tbody>${items.map((item) => `<tr><td><a class="case-link" href="#case/${e(item.id)}">${e(coupleName(item))}</a><p class="meta">${e(item.code)}</p></td><td>${dateLabel(item.weddingDate)}<p class="meta">${e(item.plan)} / ${item.guestCount}名</p></td><td>${progress(item)}<span class="meta">${completedPercent(item)}%</span></td><td>${pendingTasks(item).length}件</td><td>${riskBadge(item)}</td></tr>`).join('')}</tbody></table></div>`;
}

function casesPage() {
  return `${heading('案件一覧', '担当しているカップルの準備状況を確認します。', button('案件を登録', 'new-case', '', 'primary'))}
    <div class="toolbar"><div class="search"><label class="field-label" for="case-search">名前・案件番号で検索</label><input id="case-search" class="field" type="search" placeholder="青木、BRIDAL01 など" value="${e(filters.query)}"></div><div><label class="field-label" for="risk-filter">状況</label><select id="risk-filter" class="field">${[
      ['all', 'すべて'],
      ['high', '要フォロー'],
      ['medium', '確認したい'],
      ['low', '順調'],
    ]
      .map(
        ([value, label]) =>
          `<option value="${value}" ${value === filters.risk ? 'selected' : ''}>${label}</option>`,
      )
      .join('')}</select></div></div>
    <p id="results-count" class="meta" aria-live="polite">${filteredCases().length}件の案件</p><div id="cases-results">${casesResults()}</div>`;
}

function caseInfo(item) {
  return `<dl class="detail-list"><div><dt>案件番号</dt><dd>${e(item.code)}</dd></div><div><dt>新郎・新婦</dt><dd>${e(coupleName(item))}</dd></div><div><dt>挙式日</dt><dd>${dateLabel(item.weddingDate)}</dd></div><div><dt>プラン</dt><dd>${e(item.plan)}</dd></div><div><dt>ゲスト数</dt><dd>${item.guestCount}名</dd></div></dl>`;
}

function detailPage(item) {
  return `<p class="meta"><a href="#cases">案件一覧</a> / ${e(item.code)}</p>${heading(e(coupleName(item)), `${dateLabel(item.weddingDate)} / ${e(item.plan)}`, button('案件情報を変更', 'edit-case', caseAttrs(item)))}
    <div class="detail-grid"><section class="card"><h2>案件情報</h2>${caseInfo(item)}<h3>打ち合わせメモ</h3><p class="task-body">${e(item.notes) || 'メモはありません。'}</p></section><section class="card stack"><div class="card-header"><h2>準備の状況</h2>${riskBadge(item)}</div>${progress(item)}<p>確認済 ${item.tasks.filter((task) => task.status === 'confirmed').length} / ${item.tasks.length}件</p><ul class="reason-list">${
      riskFor(item)
        .reasons.map((reason) => `<li>${reason}</li>`)
        .join('') || '<li>準備は順調です。</li>'
    }</ul><a class="button primary" href="#mypage/${e(item.id)}">新郎新婦の画面で見る</a><a class="button secondary" href="#prep/${e(item.id)}">打ち合わせ準備シート</a></section></div>
    <section class="section-gap"><h2>やること・提出内容</h2><p class="subtitle">提出済の内容を確認して、確認済にするか修正をお願いします。</p><div class="tasks">${item.tasks.map((task) => taskCard(item, task, false)).join('')}</div></section>`;
}

function aiPanelForTask(item, task) {
  const adopted = task.aiLabels?.length
    ? `<p class="meta">AI分類（採用済み）: ${task.aiLabels.map((label) => `<span class="badge neutral">${e(label)}</span>`).join(' ')}</p>`
    : '';
  const analysis = aiWork[item.id]?.analysis?.[task.id];
  if (!analysis)
    return `<div class="ai-panel"><h4>デモ用AI補助（分類）</h4>${AI_NOTE}${adopted}<div class="task-actions">${button('AIで分類する', 'ai-analyze', taskAttrs(item, task), 'secondary small')}</div></div>`;
  return `<div class="ai-panel"><h4>デモ用AI補助（分類）</h4>${AI_NOTE}${adopted}
    <p class="meta">分類の候補: ${analysis.labels.map((label) => `<span class="badge warning">${e(label)}</span>`).join(' ')} <span>確信度 ${Math.round(analysis.confidence * 100)}%</span></p>
    <div class="task-actions">${button('この分類を採用する', 'ai-adopt-labels', taskAttrs(item, task), 'secondary small')}</div></div>`;
}

function taskCard(item, task, couple) {
  const editable = ['not_started', 'needs_fix'].includes(task.status);
  const overdue = editable && task.dueDate < todayJst();
  return `<article class="card task-card"><div class="task-header"><h3>${e(task.title)}</h3>${badge(task)}</div><p class="meta">期限 ${dateLabel(task.dueDate)}${overdue ? ' <span class="badge danger">期限を過ぎています</span>' : ''}</p><p class="task-description">${e(task.description)}</p>
    ${task.answer ? `<div class="task-body"><strong>提出内容</strong><p>${e(task.answer)}</p></div>` : ''}
    ${!couple && task.status === 'submitted' ? aiPanelForTask(item, task) : ''}
    ${task.feedback ? `<div class="feedback"><strong>プランナーからのお願い</strong><p>${e(task.feedback)}</p></div>` : ''}
    <div class="task-actions">${couple && editable ? button(task.status === 'needs_fix' ? '修正して提出' : '回答して提出', 'submit', taskAttrs(item, task), 'primary') : ''}${!couple && task.status === 'submitted' ? button('確認済にする', 'confirm', taskAttrs(item, task), 'primary') + button('修正をお願いする', 'return', taskAttrs(item, task)) : ''}${task.status === 'confirmed' ? '<p class="muted">プランナーが内容を確認しました。</p>' : couple && task.status === 'submitted' ? '<p class="muted">プランナーの確認をお待ちください。</p>' : !couple && editable ? '<p class="muted">新郎新婦からの提出をお待ちください。</p>' : ''}</div></article>`;
}

function coupleHome(item) {
  const pending = pendingTasks(item).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const remaining = daysUntil(item.weddingDate);
  return `${heading('マイページ', `${e(coupleName(item))} さんの結婚式準備です。`)}<section class="hero"><p>${remaining >= 0 ? '結婚式まで' : '結婚式から'}</p><p class="hero-value">${Math.abs(remaining)}<small>日</small></p><p>${dateLabel(item.weddingDate)} / ${e(item.plan)}</p></section>
    <div class="couple-grid section-gap"><section class="card"><h2>次にやること</h2>${
      pending.length
        ? `<p class="meta">未提出のやること ${pending.length}件</p><div class="tasks">${pending
            .slice(0, 3)
            .map(
              (task) =>
                `<div class="task-card"><div class="task-header"><h3>${e(task.title)}</h3>${badge(task)}</div><p class="meta">${dateLabel(task.dueDate)}まで</p>${button('回答して提出', 'submit', taskAttrs(item, task), 'primary small')}</div>`,
            )
            .join('')}</div>`
        : '<p>やることはすべて提出済です。ご準備ありがとうございます。</p>'
    }<a class="button secondary section-gap" href="#tasks/${e(item.id)}">すべてのやることを見る</a></section><section class="card stack"><h2>準備の進み具合</h2>${progress(item)}<p>確認済 ${item.tasks.filter((task) => task.status === 'confirmed').length} / ${item.tasks.length}件</p><h3>プランナーからのメモ</h3><p class="task-body">${e(item.notes) || 'メモはありません。'}</p><a class="button secondary" href="#timeline/${e(item.id)}">準備のタイムライン</a></section></div>`;
}

function coupleTasks(item) {
  const tasks = item.tasks
    .filter(
      (task) =>
        filters.task === 'all' ||
        (filters.task === 'pending'
          ? ['not_started', 'needs_fix'].includes(task.status)
          : task.status === filters.task),
    )
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return `${heading('やること', '入力した回答はデモ内で共有され、実際の送信は行われません。')}<div class="toolbar"><div><label class="field-label" for="task-filter">提出状況</label><select class="field" id="task-filter">${[
    ['all', 'すべて'],
    ['pending', '未提出'],
    ['submitted', '提出済'],
    ['needs_fix', '不備あり'],
    ['confirmed', '確認済'],
  ]
    .map(
      ([value, label]) =>
        `<option value="${value}" ${filters.task === value ? 'selected' : ''}>${label}</option>`,
    )
    .join(
      '',
    )}</select></div></div><div class="tasks">${tasks.map((task) => taskCard(item, task, true)).join('') || '<div class="empty-state">この条件のやることはありません。</div>'}</div>`;
}

function timelinePage(item) {
  const tasks = [...item.tasks].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return `${heading('準備のタイムライン', 'やることの期限と挙式日を一覧で確認できます。')}<ol class="timeline">${tasks.map((task) => `<li class="timeline-item card"><p class="meta">${dateLabel(task.dueDate)}</p><div class="task-header"><h2>${e(task.title)}</h2>${badge(task)}</div><p>${e(task.description)}</p><a class="button secondary small" href="#tasks/${e(item.id)}">やることを見る</a></li>`).join('')}<li class="timeline-item hero"><p class="meta">${dateLabel(item.weddingDate)}</p><h2>結婚式当日</h2><p>${e(coupleName(item))} さん</p></li></ol>`;
}

function aiPrepPanel(item) {
  const work = aiWork[item.id] ?? {};
  const sheet = work.sheetDraft
    ? `<div><label class="field-label" for="ai-sheet-text">AI下書き（編集できます。シートには「反映する」を押したときだけ載ります）</label><textarea class="field" id="ai-sheet-text" rows="7">${e(work.sheetDraft.text)}</textarea>${work.sheetDraft.cautions.length ? `<ul class="reason-list">${work.sheetDraft.cautions.map((c) => `<li>確認: ${e(c)}</li>`).join('')}</ul>` : ''}<div class="task-actions">${button('この下書きをシートへ反映する', 'ai-sheet-adopt', caseAttrs(item), 'primary small')}</div></div>`
    : '';
  const proposals = work.proposals
    ? work.proposals.length
      ? `<div><p class="field-label">やることの起票案（打ち合わせメモから。追加する案だけ選んでください）</p>${work.proposals.map((p, i) => `<label class="ai-proposal"><input type="checkbox" name="ai-proposal" value="${i}" checked> <strong>${e(p.title)}</strong> <span class="meta">期限の目安: ${e(p.due_hint || 'なし')} → ${dateLabel(p.dueDate)}</span><br><span class="meta">${e(p.description)}</span></label>`).join('')}<div class="task-actions">${button('選んだ案をやることに追加する', 'ai-proposals-add', caseAttrs(item), 'primary small')}</div></div>`
      : '<p class="meta">打ち合わせメモから起票案を作れませんでした。メモに「〜してください」「○月○日まで」などを書くと案になります。</p>'
    : '';
  return `<section class="card ai-panel no-print"><h2>デモ用AI補助（準備シート下書き・やること起票案）</h2>${AI_NOTE}
    <div class="task-actions">${button('AIで要点の下書きを作る', 'ai-sheet-generate', caseAttrs(item), 'secondary small')}${button('メモからやること案を作る', 'ai-proposals-generate', caseAttrs(item), 'secondary small')}</div>
    ${sheet}${proposals}</section>`;
}

function prepPage(item) {
  const pending = pendingTasks(item);
  return `<p class="meta no-print"><a href="#case/${e(item.id)}">案件詳細へ戻る</a></p>${heading('打ち合わせ前準備シート', e(coupleName(item)), button('印刷する', 'print', '', 'secondary no-print'))}${aiPrepPanel(item)}<article class="card stack section-gap">${caseInfo(item)}<h2>今回確認したいこと</h2><ul class="reason-list">${pending.map((task) => `<li>${e(task.title)} / ${STATUS_LABELS[task.status]} / 期限 ${dateLabel(task.dueDate)}</li>`).join('') || '<li>未提出のやることはありません。</li>'}</ul><h2>確認待ちの提出</h2><ul class="reason-list">${
    item.tasks
      .filter((task) => task.status === 'submitted')
      .map(
        (task) =>
          `<li><strong>${e(task.title)}</strong><p class="task-body">${e(task.answer)}</p></li>`,
      )
      .join('') || '<li>確認待ちの提出はありません。</li>'
  }</ul><h2>打ち合わせメモ</h2><p class="task-body">${e(item.notes) || 'メモはありません。'}</p>${item.aiSheetDraft ? `<h2>打ち合わせ要点（AI下書き・採用済み）</h2><p class="task-body">${e(item.aiSheetDraft)}</p>` : ''}<p class="muted">ログイン不要デモ / 架空データ</p></article>`;
}

function openModal(value, opener) {
  returnFocus = opener;
  modal = value;
  render();
}

function closeModal() {
  const focus = returnFocus;
  modal = null;
  render();
  if (focus) {
    const selector = `button[data-action="${CSS.escape(focus.action)}"]${focus.case ? `[data-case="${CSS.escape(focus.case)}"]` : ''}${focus.task ? `[data-task="${CSS.escape(focus.task)}"]` : ''}`;
    app.querySelector(selector)?.focus();
  }
}

function parseListRows(answer, columns) {
  const empty = () => Object.fromEntries(columns.map((c) => [c, '']));
  const rows = [];
  let current = null;
  for (const rawLine of String(answer ?? '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^【\d+】$/.test(line)) {
      current = empty();
      rows.push(current);
      continue;
    }
    const at = line.indexOf('：');
    if (current && at > 0) {
      const key = line.slice(0, at).trim();
      if (columns.includes(key)) current[key] = line.slice(at + 1).trim();
    }
  }
  return rows.length ? rows : [empty()];
}

function formatListRows(rows, columns) {
  const filled = rows.filter((row) => columns.some((c) => String(row[c] ?? '').trim() !== ''));
  return filled
    .map((row, index) => {
      const lines = [`【${index + 1}】`];
      for (const col of columns) {
        const value = String(row[col] ?? '').trim();
        if (value) lines.push(`${col}：${value}`);
      }
      return lines.join('\n');
    })
    .join('\n\n');
}

function renderListRows(columns, rows) {
  return `<div id="list-rows" class="stack">${rows
    .map(
      (row, index) =>
        `<div class="card stack" data-list-row="${index}"><div class="card-header"><strong>項目 ${index + 1}</strong>${rows.length > 1 ? button('削除', 'list-remove', `data-row="${index}"`, 'secondary small') : ''}</div>${columns
          .map(
            (col, colIndex) =>
              `<div><label class="field-label" for="list-${index}-${colIndex}">${e(col)}</label><input class="field" id="list-${index}-${colIndex}" data-col="${e(col)}" maxlength="120" value="${e(row[col] ?? '')}"></div>`,
          )
          .join('')}</div>`,
    )
    .join('')}</div>${button('＋ 項目を追加', 'list-add', '', 'secondary small')}`;
}

function readListRowsFromDom(columns) {
  return [...app.querySelectorAll('[data-list-row]')].map((rowEl) => {
    const row = {};
    for (const col of columns) {
      const input = [...rowEl.querySelectorAll('input')].find((el) => el.dataset.col === col);
      row[col] = input?.value ?? '';
    }
    return row;
  });
}

function renderModal() {
  let title;
  let content;
  if (modal.kind === 'reset') {
    title = 'デモを初期化';
    content = `<p>このブラウザ内で変更したデモデータを、最初の5案件に戻します。</p><div class="actions section-gap">${button('キャンセル', 'close-modal')}${button('初期化する', 'reset-confirm', '', 'danger')}</div>`;
  } else if (modal.kind === 'case') {
    const item = caseFor(modal.caseId);
    title = item ? '案件情報を変更' : '案件を登録';
    content = `<form id="case-form" class="form-grid"><div><label class="field-label" for="groom">新郎のお名前</label><input class="field" id="groom" name="groom" maxlength="80" required value="${e(item?.groom || '')}"></div><div><label class="field-label" for="bride">新婦のお名前</label><input class="field" id="bride" name="bride" maxlength="80" required value="${e(item?.bride || '')}"></div><div><label class="field-label" for="wedding-date">挙式日</label><input class="field" id="wedding-date" name="weddingDate" type="date" min="${todayJst()}" required value="${item?.weddingDate || shiftDate(todayJst(), 120)}"></div><div><label class="field-label" for="plan">プラン</label><select id="plan" class="field" name="plan">${PLANS.map((plan) => `<option ${plan === item?.plan ? 'selected' : ''}>${plan}</option>`).join('')}</select></div><div><label class="field-label" for="guests">ゲスト数</label><input id="guests" class="field" name="guestCount" type="number" min="1" max="1000" required value="${item?.guestCount || 20}"></div><div class="span-full"><label class="field-label" for="notes">打ち合わせメモ</label><textarea class="field" id="notes" name="notes" rows="4" maxlength="2000">${e(item?.notes || '')}</textarea></div><p id="form-error" class="feedback span-full" role="alert" hidden></p><div class="actions span-full">${button('キャンセル', 'close-modal')}<button class="button primary" type="submit">${item ? '変更を保存' : '案件を登録'}</button></div></form>`;
  } else {
    const item = caseFor(modal.caseId);
    const task = item.tasks.find((entry) => entry.id === modal.taskId);
    title = modal.kind === 'submit' ? `${e(task.title)}を提出` : '修正をお願いする';
    const listRows =
      modal.kind === 'submit' && task.type === 'list'
        ? (modal.rows ?? parseListRows(task.answer, task.columns))
        : null;
    const field =
      modal.kind === 'return'
        ? '<label class="field-label" for="answer">修正してほしい内容</label><textarea class="field" id="answer" name="answer" rows="5" maxlength="1000" required placeholder="新郎新婦に伝えたい内容を入力してください"></textarea>'
        : task.type === 'select'
          ? `<label class="field-label" for="answer">回答</label><select id="answer" class="field" name="answer" required><option value="">選んでください</option>${task.options.map((option) => `<option value="${e(option)}" ${task.answer === option ? 'selected' : ''}>${e(option)}</option>`).join('')}</select>`
          : task.type === 'list'
            ? renderListRows(task.columns, listRows)
            : `<label class="field-label" for="answer">回答</label><textarea class="field" id="answer" name="answer" rows="6" maxlength="2000" required>${e(task.answer)}</textarea>`;
    const aiDraft =
      modal.kind === 'return'
        ? `<div class="ai-panel"><h4>デモ用AI補助（文面の下書き）</h4>${AI_NOTE}<div class="task-actions">${button('差し戻しの下書きを作る', 'ai-draft', 'data-purpose="return"', 'secondary small')}${button('お礼の下書きを作る', 'ai-draft', 'data-purpose="thanks"', 'secondary small')}</div><div id="ai-draft-cautions"></div></div>`
        : '';
    content = `<p class="task-description">${e(task.description)}</p>${aiDraft}<form id="task-form" class="stack">${field}<p id="form-error" class="feedback" role="alert" hidden></p><div class="actions">${button('キャンセル', 'close-modal')}<button class="button primary" type="submit">${modal.kind === 'return' ? '修正をお願いする' : 'デモ内で提出'}</button></div></form>`;
  }
  return `<div class="modal-overlay"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-heading"><h2 id="modal-title">${title}</h2><button type="button" class="close-button" data-action="close-modal" aria-label="閉じる">×</button></div>${content}</section></div>`;
}

app.addEventListener('click', (event) => {
  const control = event.target.closest('[data-action]');
  if (!control) return;
  const { action, case: caseId, task: taskId } = control.dataset;
  try {
    if (action === 'role') {
      role = control.dataset.role;
      location.hash = role === 'planner' ? `case/${selectedId}` : `mypage/${selectedId}`;
    } else if (action === 'reset') openModal({ kind: 'reset' }, control.dataset);
    else if (action === 'reset-confirm') {
      const saved = persist(seedData());
      aiWork = {};
      modal = null;
      filters.query = '';
      filters.risk = 'all';
      filters.task = 'all';
      selectedId = state.cases[0].id;
      role = 'planner';
      location.hash = 'dashboard';
      render();
      if (saved) showNotice('デモを最初の5案件に戻しました。');
    } else if (action === 'close-modal') closeModal();
    else if (action === 'new-case' || action === 'edit-case')
      openModal({ kind: 'case', caseId }, control.dataset);
    else if (action === 'submit' || action === 'return')
      openModal({ kind: action, caseId, taskId }, control.dataset);
    else if (action === 'confirm') {
      const saved = persist(transitionTask(state, caseId, taskId, 'confirm'));
      render();
      if (saved) showNotice('提出内容を確認済にしました。');
    } else if (action === 'list-add' || action === 'list-remove') {
      const item = caseFor(modal?.caseId);
      const task = item?.tasks.find((entry) => entry.id === modal?.taskId);
      if (!item || !task || task.type !== 'list') return;
      const rows = readListRowsFromDom(task.columns);
      if (action === 'list-add') {
        rows.push(Object.fromEntries(task.columns.map((c) => [c, ''])));
      } else {
        rows.splice(Number(control.dataset.row), 1);
      }
      modal = { ...modal, rows };
      render();
    } else if (action === 'ai-analyze') {
      const item = caseFor(caseId);
      const task = item?.tasks.find((entry) => entry.id === taskId);
      if (!item || !task) throw new Error('やることが見つかりません。');
      const classified = classifyText(task.answer);
      const work = aiWorkFor(item.id);
      (work.analysis ??= {})[task.id] = {
        labels: classified.labels,
        confidence: classified.confidence,
      };
      render();
    } else if (action === 'ai-adopt-labels') {
      const analysis = aiWork[caseId]?.analysis?.[taskId];
      if (!analysis) throw new Error('先にAIで分類してください。');
      const saved = persist(adoptAiLabels(state, caseId, taskId, analysis.labels));
      render();
      if (saved) showNotice('AIの分類を採用しました。');
    } else if (action === 'ai-sheet-generate') {
      const item = caseFor(caseId);
      if (!item) throw new Error('案件が見つかりません。');
      aiWorkFor(item.id).sheetDraft = draftMeetingSheet({
        coupleName: coupleName(item),
        weddingDateLabel: dateLabel(item.weddingDate),
        plan: item.plan,
        guestCount: item.guestCount,
        pending: pendingTasks(item).map((task) => ({
          title: task.title,
          dueDateLabel: dateLabel(task.dueDate),
          overdue: task.dueDate < todayJst(),
        })),
        submitted: item.tasks
          .filter((task) => task.status === 'submitted')
          .map((task) => ({ title: task.title })),
        notes: item.notes,
      });
      render();
    } else if (action === 'ai-sheet-adopt') {
      const textValue = document.getElementById('ai-sheet-text')?.value ?? '';
      const saved = persist(adoptAiSheetDraft(state, caseId, textValue));
      render();
      if (saved) showNotice('AIの下書きを準備シートへ反映しました。');
    } else if (action === 'ai-proposals-generate') {
      const item = caseFor(caseId);
      if (!item) throw new Error('案件が見つかりません。');
      aiWorkFor(item.id).proposals = extractTaskProposals(item.notes).tasks.map((proposal) => ({
        ...proposal,
        dueDate:
          resolveProposalDate(proposal.due_hint, item.weddingDate) ??
          shiftDate(item.weddingDate, -30),
      }));
      render();
    } else if (action === 'ai-proposals-add') {
      const proposals = aiWork[caseId]?.proposals ?? [];
      const chosen = [...app.querySelectorAll('input[name="ai-proposal"]:checked')]
        .map((input) => proposals[Number(input.value)])
        .filter(Boolean);
      const saved = persist(addTaskProposals(state, caseId, chosen));
      delete aiWork[caseId].proposals;
      render();
      if (saved) showNotice(`AIのやること案を${chosen.length}件追加しました。`);
    } else if (action === 'ai-draft') {
      const item = caseFor(modal?.caseId);
      const task = item?.tasks.find((entry) => entry.id === modal?.taskId);
      if (!item || !task) throw new Error('やることが見つかりません。');
      const draft = draftMessage({
        purpose: control.dataset.purpose || 'return',
        coupleName: coupleName(item),
        taskTitle: task.title,
        dueDateLabel: dateLabel(task.dueDate),
      });
      const field = document.getElementById('answer');
      if (field) field.value = draft.text;
      const cautions = document.getElementById('ai-draft-cautions');
      if (cautions)
        cautions.innerHTML = draft.cautions.length
          ? `<ul class="reason-list">${draft.cautions.map((c) => `<li>確認: ${e(c)}</li>`).join('')}</ul>`
          : '';
      showNotice('AIの下書きを入力欄へ入れました。内容を確認してから送信してください。');
    } else if (action === 'print') window.print();
  } catch (error) {
    showNotice(error.message);
  }
});

app.addEventListener('submit', (event) => {
  event.preventDefault();
  const fields = Object.fromEntries(new FormData(event.target));
  try {
    let saved;
    let message;
    if (event.target.id === 'case-form') {
      const result = saveCase(state, fields, modal.caseId);
      saved = persist(result.state);
      selectedId = result.caseId;
      message = modal.caseId ? '案件情報を保存しました。' : 'デモの案件を登録しました。';
      modal = null;
      location.hash = `case/${selectedId}`;
    } else if (event.target.id === 'task-form') {
      const item = caseFor(modal.caseId);
      const task = item?.tasks.find((entry) => entry.id === modal.taskId);
      const answer =
        modal.kind === 'submit' && task?.type === 'list'
          ? formatListRows(readListRowsFromDom(task.columns), task.columns)
          : fields.answer;
      saved = persist(
        transitionTask(
          state,
          modal.caseId,
          modal.taskId,
          modal.kind === 'submit' ? 'submit' : 'return',
          answer,
        ),
      );
      message =
        modal.kind === 'submit'
          ? 'デモ内でやることを提出しました。プランナーに切り替えて確認できます。'
          : '修正をお願いしました。新郎新婦の画面に表示されます。';
      modal = null;
    } else return;
    render(true);
    if (saved) showNotice(message);
  } catch (error) {
    const errorArea = document.getElementById('form-error');
    errorArea.textContent = error.message;
    errorArea.hidden = false;
  }
});

app.addEventListener('input', (event) => {
  if (event.target.id !== 'case-search') return;
  filters.query = event.target.value;
  document.getElementById('cases-results').innerHTML = casesResults();
  document.getElementById('results-count').textContent = `${filteredCases().length}件の案件`;
});

app.addEventListener('change', (event) => {
  if (event.target.id === 'risk-filter') {
    filters.risk = event.target.value;
    render();
  } else if (event.target.id === 'task-filter') {
    filters.task = event.target.value;
    render();
  } else if (event.target.id === 'couple-case') {
    const page = route().page;
    selectedId = event.target.value;
    location.hash = `${page}/${selectedId}`;
  }
});

document.querySelector('.skip-link').addEventListener('click', (event) => {
  event.preventDefault();
  document.getElementById('main-content').focus();
});

document.addEventListener('keydown', (event) => {
  if (!modal) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    closeModal();
  }
  if (event.key !== 'Tab') return;
  const elements = [
    ...app.querySelectorAll(
      '[role="dialog"] button, [role="dialog"] input, [role="dialog"] textarea, [role="dialog"] select',
    ),
  ];
  const first = elements[0];
  const last = elements.at(-1);
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});

window.addEventListener('hashchange', () => {
  modal = null;
  render(true);
});
render();
if (loaded.unavailable || storage === memoryStorage)
  showNotice('ブラウザ保存を利用できません。デモの操作はこの画面を開いている間だけ残ります。');
else if (loaded.recovered)
  showNotice('保存データを読み込めなかったため、最初のデモデータを表示しています。');
