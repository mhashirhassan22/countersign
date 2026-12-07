/* global document,window,location,sessionStorage,fetch,URLSearchParams,setTimeout,clearTimeout,devicePixelRatio */
const $ = (id) => document.getElementById(id);
const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const title = (s) =>
  String(s)
    .replace(/[_-]/g, ' ')
    .replace(/^./, (c) => c.toUpperCase());
const labels = {
  chief: 'Chief of Staff',
  engineer: 'Engineer',
  growth: 'Growth',
  dod: 'Definition of done',
  usd: 'Amount (USD)',
  actor: 'Agent',
  slug: 'Workspace slug',
  body: 'Body',
  id: 'ID',
  subject_kind: 'Request type',
  all_levels: 'Business and every team and agent',
  report_file: 'Resolution report',
  brief_file: 'Email brief (JSON)',
  body_file: 'Additional instructions',
  created_at: 'Created',
  cost_musd: 'Model cost',
  amount_musd: 'Amount',
  tickets: 'Tickets',
  adbudget: 'Ad budget',
};
const label = (k) => labels[k] || labels[k.replaceAll('-', '_')] || title(k);
const usd = (n) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: n > 0 && n < 10000 ? 6 : 2,
  }).format(Number(n) / 1e6);
const time = (s) =>
  new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(s));
const pill = (s) =>
  '<span class="pill ' +
  (['approved', 'done', 'succeeded', 'pass', 'executed', 'active', 'enabled', 'resolved'].includes(
    s,
  )
    ? 'good'
    : ['denied', 'failed', 'fail', 'refused', 'paused', 'at ceiling'].includes(s)
      ? 'bad'
      : ['pending', 'open', 'awaiting_owner', 'in_review'].includes(s)
        ? 'warn'
        : '') +
  '">' +
  esc(title(s)) +
  '</span>';
const primary = (id, text, values = {}, cls = '') =>
  '<button class="' +
  cls +
  '" data-op="' +
  esc(id) +
  '" data-values="' +
  esc(JSON.stringify(values)) +
  '">' +
  esc(text) +
  '</button>';
const views = {
  tickets: ['Tickets', 'New ticket', 'ticket create', ['title', 'agent', 'status', 'created_at']],
  approvals: ['Approvals', '', '', ['summary', 'subject_kind', 'status', 'created_at']],
  runs: ['Runs', '', '', ['agent', 'status', 'step_count', 'created_at']],
  incidents: [
    'Incidents',
    'Open incident',
    'incident open',
    ['description', 'action_type', 'status', 'created_at'],
  ],
  inbox: ['Inbox', '', '', ['body', 'kind', 'created_at']],
  reviews: ['Reviews', '', '', ['summary', 'level', 'status', 'reviewer']],
  artifacts: ['Artifacts', '', '', ['summary', 'kind', 'author_model', 'created_at']],
  publishing: ['Publish history', '', '', ['action_type', 'status', 'actor', 'created_at']],
  ledger: [
    'Ledger',
    'Record entry',
    'ledger add',
    ['category', 'amount_musd', 'source', 'occurred_on'],
  ],
  models: ['Model calls', '', '', ['model', 'actor', 'cost_musd', 'created_at']],
  objectives: [
    'Objectives',
    'Set objective',
    'objective set',
    ['objective', 'agent', 'metric', 'week'],
  ],
  proposals: [
    'Proposals',
    'Create proposal',
    'proposal create',
    ['title', 'actor', 'status', 'cost_musd'],
  ],
  assumptions: [
    'Assumptions',
    'Add assumption',
    'assumption add',
    ['claim', 'status', 'evidence_ref', 'created_at'],
  ],
  experiments: [
    'Experiments',
    'Start experiment',
    'experiment start',
    ['hypothesis', 'metric', 'status', 'budget_musd'],
  ],
  drafts: [
    'Reddit drafts',
    'Submit thread',
    'reddit add',
    ['summary', 'status', 'url', 'created_at'],
  ],
  campaigns: [
    'Ad campaigns',
    'Propose campaign',
    'ads propose',
    ['name', 'status', 'daily_budget_musd', 'start_date'],
  ],
  delegation: ['Delegated batches', '', '', ['ticket_type', 'status', 'rerun_count', 'created_at']],
  warehouse: ['Warehouse', '', '', ['name', 'version', 'status', 'use_count']],
};
const mainNav = [
  [
    'Workspace',
    [
      ['overview', '◉', 'Overview'],
      ['tickets', '▤', 'Tickets'],
      ['team', '◫', 'Team & budgets'],
      ['runs', '▷', 'Runs'],
    ],
  ],
  [
    'Owner desk',
    [
      ['approvals', '✓', 'Approvals'],
      ['incidents', '△', 'Incidents'],
      ['inbox', '▧', 'Inbox'],
    ],
  ],
  [
    'Explore',
    [
      ['operations', '⌘', 'Operations'],
      ['records', '▦', 'Records'],
    ],
  ],
];
const recordKeys = Object.keys(views).filter(
  (k) => !['tickets', 'approvals', 'runs', 'incidents', 'inbox'].includes(k),
);
const statuses = {
  tickets: ['open', 'in_progress', 'in_review', 'awaiting_owner', 'done', 'cancelled'],
  approvals: ['pending', 'approved', 'denied', 'expired'],
  incidents: ['open', 'resolved'],
  runs: ['running', 'succeeded', 'failed', 'ceiling_hit', 'requeued'],
  reviews: ['pass', 'fail'],
};
const state = {
  token: sessionStorage.getItem('owner') || '',
  business: sessionStorage.getItem('workspace') || '',
  spaces: [],
  ops: [],
  summary: null,
  rows: [],
  page: 0,
  search: '',
  status: '',
  seq: 0,
  busy: false,
};
const route = () => location.hash.slice(1) || 'overview';
const section = () => route().split('/')[0];
const workspace = () => state.spaces.find((b) => b.slug === state.business);
const dialog = $('drawer');
let form = null,
  preview = null,
  noticeTimer = 0;
function notify(s) {
  $('message').textContent = s;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => ($('message').textContent = ''), 4000);
}
async function api(path, params = {}, body) {
  const r = await fetch(
    '/api/' + path + (Object.keys(params).length ? '?' + new URLSearchParams(params) : ''),
    {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: 'Bearer ' + state.token,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    },
  );
  const d = await r.json();
  if (!r.ok) {
    if (r.status === 401) logout();
    throw new Error(d.error || 'Request failed');
  }
  return d;
}
function logout() {
  state.seq++;
  state.summary = null;
  state.token = '';
  sessionStorage.removeItem('owner');
  dialog.close();
  $('shell').hidden = true;
  $('login').hidden = false;
  $('token').value = '';
  $('token').focus();
}
const select = (choices, current) =>
  choices
    .map(
      (x) =>
        '<option value="' +
        esc(x.value ?? x) +
        '" ' +
        ((x.value ?? x) === current ? 'selected' : '') +
        '>' +
        esc(x.name ?? label(x)) +
        '</option>',
    )
    .join('');
async function connect() {
  const d = await api('workspaces');
  state.spaces = d.workspaces;
  state.ops = d.operations;
  state.actions = d.actionTypes;
  if (!workspace()) state.business = state.spaces[0]?.slug || '';
  $('workspace').innerHTML = select(
    state.spaces.map((x) => ({ value: x.slug, name: x.name })),
    state.business,
  );
  $('login').hidden = true;
  $('shell').hidden = false;
  $('loginError').textContent = '';
  await load();
}
$('loginForm').onsubmit = async (e) => {
  e.preventDefault();
  state.token = $('token').value.trim();
  try {
    await connect();
    sessionStorage.setItem('owner', state.token);
    $('token').value = '';
  } catch (err) {
    $('loginError').textContent = err.message;
  }
};
$('signout').onclick = logout;
$('workspace').onchange = () => {
  state.business = $('workspace').value;
  sessionStorage.setItem('workspace', state.business);
  resetFilters();
  load();
};
$('menu').onclick = () => {
  const open = $('shell').classList.toggle('navOpen');
  $('menu').setAttribute('aria-expanded', String(open));
};
$('refresh').onclick = () => load();
function resetFilters() {
  state.page = 0;
  state.search = '';
  state.status = section() === 'approvals' ? 'pending' : section() === 'incidents' ? 'open' : '';
}
window.addEventListener('hashchange', () => {
  resetFilters();
  $('shell').classList.remove('navOpen');
  $('menu').setAttribute('aria-expanded', 'false');
  load();
});
const head = (name, sub = '', action = '') =>
  '<div class="titlebar"><div><h1>' +
  esc(name) +
  '</h1>' +
  (sub ? '<p>' + esc(sub) + '</p>' : '') +
  '</div>' +
  action +
  '</div>';
const empty = (text) => '<p class="empty">' + esc(text) + '</p>';
function nav() {
  $('nav').innerHTML = mainNav
    .map(
      ([group, items]) =>
        '<small>' +
        group +
        '</small>' +
        items
          .map(
            ([key, icon, name]) =>
              '<a href="#' +
              key +
              '" ' +
              (section() === key ? 'aria-current="page"' : '') +
              '><span aria-hidden="true">' +
              icon +
              '</span>' +
              name +
              '</a>',
          )
          .join(''),
    )
    .join('');
  $('crumb').textContent =
    (workspace()?.name || 'Workspace') +
    ' / ' +
    (views[section()]?.[0] ||
      {
        team: 'Team & budgets',
        overview: 'Overview',
        records: 'Records',
        operations: 'Operations',
      }[section()] ||
      'Overview');
}
async function load() {
  const seq = ++state.seq;
  nav();
  const keep = $('content');
  keep.setAttribute('aria-busy', 'true');
  keep.innerHTML = '<p class="empty">Loading workspace…</p>';
  state.rows = [];
  state.summary = null;
  try {
    if (!workspace()) {
      keep.innerHTML =
        head('No configured businesses') + empty('Add a business configuration to get started.');
      return;
    }
    if (!workspace().active) {
      keep.innerHTML =
        head(
          'Activate ' + workspace().name,
          'Create its teams and agents to start managing work here.',
        ) + primary('business create', 'Activate workspace', { slug: state.business }, 'primary');
      return;
    }
    const view =
      section() === 'records'
        ? recordKeys.includes(route().split('/')[1])
          ? route().split('/')[1]
          : 'reviews'
        : section();
    const [summary, listing] = await Promise.all([
      api('overview', { business: state.business }),
      views[view]
        ? api('records', {
            business: state.business,
            view,
            search: state.search,
            status: state.status,
            page: state.page,
          })
        : null,
    ]);
    if (seq !== state.seq) return;
    state.summary = summary;
    if (listing) {
      state.rows = listing.rows;
      renderRecords(view, listing.hasNext);
    } else if (view === 'team') renderTeam();
    else if (view === 'operations') renderOps();
    else renderOverview();
  } catch (err) {
    if (seq === state.seq)
      keep.innerHTML =
        head('Workspace unavailable') +
        '<p class="err" role="alert">' +
        esc(err.message) +
        '</p><button id="retry">Retry</button>';
    $('retry')?.addEventListener('click', () => load());
  } finally {
    if (seq === state.seq) keep.removeAttribute('aria-busy');
  }
}
function agentList() {
  return state.summary.budget.levels
    .filter((l) => l.level === 'agent')
    .map(
      (l) =>
        '<div class="agent"><b class="avatar">' +
        esc(l.name[0].toUpperCase()) +
        '</b><strong>' +
        esc(label(l.name)) +
        '</strong><small>' +
        usd(l.spent_musd) +
        '</small>' +
        pill(
          l.paused
            ? 'paused'
            : Number(l.spent_musd) >= Number(l.ceiling_musd)
              ? 'at ceiling'
              : 'enabled',
        ) +
        '</div>',
    )
    .join('');
}
function renderOverview() {
  const s = state.summary,
    open = s.work
      .filter((w) => !['done', 'cancelled'].includes(w.status))
      .reduce((n, w) => n + w.n, 0),
    business = s.budget.levels[0];
  const metrics = [
    ['Approvals pending', s.pending, 'approvals'],
    ['Open tickets', open, 'tickets'],
    ['Open incidents', s.incidents, 'incidents'],
    ['Month-to-date spend', usd(business.spent_musd), 'team'],
  ];
  $('content').innerHTML =
    head(
      'Operations overview',
      workspace().name + ' · ' + s.budget.month,
      primary('ticket create', '+ New ticket', {}, 'primary'),
    ) +
    '<div class="cards">' +
    metrics
      .map(
        ([k, v, to], i) =>
          '<a class="metric ' +
          (i === 0 ? 'focus' : '') +
          '" href="#' +
          to +
          '"><span>' +
          k +
          '</span><i aria-hidden="true">›</i><strong>' +
          v +
          '</strong></a>',
      )
      .join('') +
    '</div>' +
    '<div class="split"><section class="panel"><div class="sectionhead"><h2>Model spend</h2><small>Last 7 days · UTC</small></div><canvas class="chart" id="chart" role="img" aria-label="' +
    esc(s.chart.map((d) => d.day + ': ' + usd(d.cost_musd)).join(', ')) +
    '"></canvas><div class="barFoot">' +
    usd(s.chart.reduce((n, d) => n + Number(d.cost_musd), 0)) +
    ' across ' +
    s.chart.reduce((n, d) => n + d.calls, 0) +
    ' calls</div></section>' +
    '<section class="panel"><div class="sectionhead"><h2>Agent roster</h2><a href="#team">Manage team</a></div><div class="roster">' +
    agentList() +
    '</div></section></div>' +
    '<section class="panel"><div class="sectionhead"><h2>Recent activity</h2><a href="#inbox">Open inbox</a></div>' +
    (s.activity.length
      ? '<div class="tablewrap"><table><thead><tr><th>Activity</th><th>Source</th><th>Status</th><th>Created</th></tr></thead><tbody>' +
        s.activity
          .map(
            (a) =>
              '<tr><td><button class="rowLink" data-activity="' +
              esc(a.id) +
              '">' +
              esc(a.title) +
              '</button></td><td>' +
              esc(a.kind) +
              '</td><td>' +
              pill(a.status) +
              '</td><td>' +
              esc(time(a.created_at)) +
              '</td></tr>',
          )
          .join('') +
        '</tbody></table></div>'
      : empty('Activity appears here when your team receives work.')) +
    '</section>';
  drawChart();
}
function drawChart() {
  const canvas = $('chart');
  if (!canvas || !state.summary) return;
  const w = canvas.clientWidth,
    h = 130,
    dpr = devicePixelRatio || 1;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const c = canvas.getContext('2d');
  if (!c) return;
  c.scale(dpr, dpr);
  const data = state.summary.chart,
    max = Math.max(1, ...data.map((d) => d.cost_musd)),
    step = w / 7;
  for (let i = 0; i < 3; i++) {
    c.strokeStyle = '#e6ece5';
    c.beginPath();
    c.moveTo(0, 15 + i * 39);
    c.lineTo(w, 15 + i * 39);
    c.stroke();
  }
  data.forEach((d, i) => {
    const v = Number(d.cost_musd),
      height = (76 * v) / max,
      x = step * (i + 0.5);
    c.fillStyle = i === 6 ? '#547854' : '#9dbb96';
    c.fillRect(x - step * 0.22, 94 - Math.max(2, height), step * 0.44, Math.max(2, height));
    c.textAlign = 'center';
    c.fillStyle = '#526256';
    c.font = '11px sans-serif';
    c.fillText(d.day.slice(5), x, 115);
  });
}
window.addEventListener('resize', drawChart);
function renderTeam() {
  const levels = state.summary.budget.levels;
  $('content').innerHTML =
    head(
      'Team & budgets',
      'Monthly model spend · ' + state.summary.budget.month,
      primary('ceiling set', 'Set budget', {}, 'primary'),
    ) +
    '<section class="panel"><div class="tablewrap"><table><thead><tr><th>Scope</th><th>Name</th><th>Spend</th><th>Ceiling</th><th>Status</th><th>Controls</th></tr></thead><tbody>' +
    levels
      .map((l) => {
        const v = l.level === 'business' ? {} : { [l.level]: l.name };
        return (
          '<tr><td>' +
          esc(title(l.level)) +
          '</td><td>' +
          esc(label(l.name)) +
          '</td><td>' +
          usd(l.spent_musd) +
          '</td><td>' +
          usd(l.ceiling_musd) +
          '</td><td>' +
          pill(
            l.paused
              ? 'paused'
              : Number(l.spent_musd) >= Number(l.ceiling_musd)
                ? 'at ceiling'
                : 'enabled',
          ) +
          '</td><td><div class="actions">' +
          primary(l.paused ? 'resume' : 'pause', l.paused ? 'Resume' : 'Pause', v, 'mini') +
          primary('ceiling set', 'Budget', v, 'mini') +
          '</div></td></tr>'
        );
      })
      .join('') +
    '</tbody></table></div></section>';
}
function fmt(k, v) {
  if (v == null) return '—';
  if (k.endsWith('_musd')) return usd(Number(v));
  if (k.endsWith('_at') && typeof v === 'string') return time(v);
  if (typeof v === 'object') return JSON.stringify(v, null, 2);
  return String(v);
}
function renderRecords(view, next) {
  const [name, act, id, cols] = views[view];
  const rows = state.rows;
  $('content').innerHTML =
    head(name, workspace().name, id ? primary(id, act, {}, 'primary') : '') +
    (section() === 'records'
      ? '<nav class="tabs" aria-label="Record types">' +
        recordKeys
          .map(
            (k) =>
              '<a class="' +
              (view === k ? 'active' : '') +
              '" href="#records/' +
              k +
              '">' +
              views[k][0] +
              '</a>',
          )
          .join('') +
        '</nav>'
      : '') +
    '<section class="panel"><form class="toolbar" id="searchForm"><input name="search" aria-label="Search records" placeholder="Search ' +
    esc(name.toLowerCase()) +
    '" maxlength="200" value="' +
    esc(state.search) +
    '">' +
    (statuses[view]
      ? '<select name="status" aria-label="Filter by status"><option value="">All statuses</option>' +
        select(statuses[view], state.status) +
        '</select>'
      : '') +
    '<button>Filter</button></form>' +
    (rows.length
      ? '<div class="tablewrap"><table><thead><tr>' +
        cols.map((k) => '<th>' + esc(label(k)) + '</th>').join('') +
        '</tr></thead><tbody>' +
        rows
          .map(
            (r, i) =>
              '<tr>' +
              cols
                .map(
                  (k, j) =>
                    '<td>' +
                    (j === 0
                      ? '<button class="rowLink" data-row="' +
                        i +
                        '" data-view="' +
                        view +
                        '">' +
                        esc(fmt(k, r[k]).slice(0, 160)) +
                        '</button>'
                      : k === 'status'
                        ? pill(r[k])
                        : esc(fmt(k, r[k]))) +
                    '</td>',
                )
                .join('') +
              '</tr>',
          )
          .join('') +
        '</tbody></table></div>'
      : empty('No matching ' + name.toLowerCase() + '.')) +
    '<div class="pager"><small>Page ' +
    (state.page + 1) +
    '</small><div class="actions"><button id="prev" ' +
    (!state.page ? 'disabled' : '') +
    '>Previous</button><button id="next" ' +
    (!next ? 'disabled' : '') +
    '>Next</button></div></div></section>';
  $('searchForm').onsubmit = (e) => {
    e.preventDefault();
    state.search = e.target.elements.search.value.trim();
    state.status = e.target.elements.status?.value || '';
    state.page = 0;
    load();
  };
  $('prev').onclick = () => {
    state.page--;
    load();
  };
  $('next').onclick = () => {
    state.page++;
    load();
  };
}
function renderOps() {
  const html = (term) =>
    [...new Set(state.ops.map((o) => o.group))]
      .map((group) => {
        const ops = state.ops.filter(
          (o) =>
            o.group === group && (o.label + ' ' + o.id + ' ' + group).toLowerCase().includes(term),
        );
        return ops.length
          ? '<section class="panel opGroup"><h2>' +
              esc(group) +
              '</h2>' +
              ops.map((o) => primary(o.id, o.label, {}, 'op')).join('') +
              '</section>'
          : '';
      })
      .join('');
  $('content').innerHTML =
    head('Operations', 'Owner workflows for ' + workspace().name) +
    '<div class="toolbar"><input id="opSearch" aria-label="Find operation" placeholder="Find an operation"></div><div class="groupgrid" id="opGroups">' +
    html('') +
    '</div>';
  $('opSearch').oninput = (e) => {
    $('opGroups').innerHTML =
      html(e.target.value.toLowerCase()) || empty('No matching operations.');
  };
}
function showDialog(name, html) {
  $('drawerTitle').textContent = name;
  $('detail').innerHTML = html;
  if (!dialog.open) dialog.showModal();
}
$('closeDialog').onclick = () => dialog.close();
dialog.addEventListener('cancel', (e) => {
  if (state.busy) e.preventDefault();
});
dialog.addEventListener('close', () => {
  form = null;
  preview = null;
});
const dl = (r) =>
  '<dl class="details">' +
  Object.entries(r)
    .filter(([, v]) => v != null)
    .map(([k, v]) => '<dt>' + esc(label(k)) + '</dt><dd>' + esc(fmt(k, v)) + '</dd>')
    .join('') +
  '</dl>';
const actionsByView = {
  approvals: [
    ['approve', 'Approve'],
    ['deny', 'Deny'],
  ],
  incidents: [['incident resolve', 'Resolve incident']],
  proposals: [
    ['proceed', 'Proceed'],
    ['drop', 'Drop'],
    ['change', 'Change instruction'],
    ['decision outcome', 'Record outcome'],
  ],
  assumptions: [['assumption set', 'Update status']],
  experiments: [
    ['experiment complete', 'Complete experiment'],
    ['experiment restart', 'Restart experiment'],
  ],
  drafts: [
    ['reddit posted', 'Mark posted'],
    ['reddit skip', 'Skip'],
  ],
};
async function showRecord(view, r) {
  const key = {};
  preview = key;
  form = null;
  showDialog(views[view]?.[0] || 'Activity', empty('Loading details…'));
  try {
    if (view === 'tickets') {
      const t = await api('ticket', { business: state.business, id: r.id });
      if (preview !== key || !dialog.open) return;
      const values = { ticket_id: t.ticket_id };
      showDialog(
        t.title,
        '<div class="actions">' +
          primary('ticket comment', 'Add comment', values) +
          primary(
            ['done', 'cancelled'].includes(t.status) ? 'ticket reopen' : 'ticket cancel',
            ['done', 'cancelled'].includes(t.status) ? 'Reopen ticket' : 'Cancel ticket',
            values,
          ) +
          '</div>' +
          dl({
            status: t.status,
            agent: t.agent,
            body: t.body,
            model_cost_usd: t.model_cost_usd,
            ticket_id: t.ticket_id,
          }) +
          '<h3>Comments</h3>' +
          (t.comments.map((c) => dl({ [c.author]: c.body, at: c.at })).join('') ||
            empty('No comments yet.')) +
          '<h3>Runs</h3>' +
          (t.runs.map(dl).join('') || empty('No runs yet.')),
      );
      return;
    }
    const pending =
      (view !== 'approvals' || r.status === 'pending') &&
      (view !== 'incidents' || r.status === 'open');
    const actions = (pending ? actionsByView[view] || [] : [])
      .map(([op, t]) =>
        primary(op, t, { [op === 'decision outcome' ? 'proposal_id' : 'id']: r.id }),
      )
      .join('');
    showDialog(
      r.summary || r.title || r.name || views[view][0],
      '<div class="actions">' +
        actions +
        (r.ticket_id ? '<button data-ticket="' + esc(r.ticket_id) + '">View ticket</button>' : '') +
        (r.artifact_id || view === 'artifacts'
          ? '<button data-artifact="' + esc(r.artifact_id || r.id) + '">Preview artifact</button>'
          : '') +
        '</div>' +
        dl(r),
    );
  } catch (err) {
    if (preview === key) showDialog('Details unavailable', empty(err.message));
  }
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b || state.busy) return;
  if (b.dataset.op) {
    openForm(b.dataset.op, JSON.parse(b.dataset.values));
    return;
  }
  if (b.dataset.ticket) {
    showRecord('tickets', { id: b.dataset.ticket });
    return;
  }
  if (b.dataset.artifact) {
    const key = {};
    preview = key;
    showDialog('Artifact preview', empty('Loading…'));
    try {
      const d = await api('artifact', { business: state.business, id: b.dataset.artifact });
      if (preview === key) showDialog('Artifact preview', '<pre>' + esc(d.content) + '</pre>');
    } catch (err) {
      if (preview === key) showDialog('Artifact unavailable', empty(err.message));
    }
    return;
  }
  if (b.dataset.row !== undefined) {
    showRecord(b.dataset.view, state.rows[Number(b.dataset.row)]);
    return;
  }
  if (b.dataset.activity) {
    const a = state.summary.activity.find((x) => x.id === b.dataset.activity);
    const view = { Approval: 'approvals', Incident: 'incidents', Ticket: 'tickets', Run: 'runs' }[
      a.kind
    ];
    if (view === 'tickets') {
      showRecord(view, a);
      return;
    }
    try {
      const d = await api('records', { view, search: a.id, business: state.business });
      if (d.rows[0]) showRecord(view, d.rows.find((x) => x.id === a.id) || a);
    } catch (err) {
      notify(err.message);
    }
  }
});
function choices(op, f, v) {
  if (f.key === 'agent' || f.key === 'actor') return ['engineer', 'growth', 'chief'];
  if (f.key === 'team')
    return state.summary?.budget.levels.filter((l) => l.level === 'team').map((l) => l.name);
  if (op === 'ticket create' && f.key === 'type')
    return state.summary?.ticketTypes[v.agent || 'engineer'];
  if (op === 'ticket create' && f.key === 'repo') return state.summary?.repos;
  if (f.key === 'action') return state.actions;
  if (f.key === 'right' && op === 'decision outcome') return ['chief', 'owner', 'neither'];
  if (f.key === 'reason' && op === 'email suppress') return ['manual', 'bounce', 'complaint'];
  if (f.key === 'status' && op.startsWith('assumption'))
    return ['guess', 'measured', 'owner_belief'];
  if (f.key === 'level' && op === 'planted run') return ['L1', 'L3'];
}
function openForm(id, defaults = {}) {
  const op = state.ops.find((o) => o.id === id);
  if (!op) return;
  preview = null;
  form = { op, values: { ...defaults }, business: state.business };
  if (id === 'business create') form.values.slug = state.business;
  renderForm();
}
function renderForm() {
  const { op, values } = form;
  const fields = op.fields
    .map((f) => {
      const k = f.key,
        v = values[k] ?? '',
        req = f.required ? 'required' : '',
        opts = choices(op.id, f, values);
      const name = 'name="' + esc(k) + '" ' + req;
      if (f.kind === 'boolean')
        return (
          '<label class="checkbox"><input type="checkbox" ' +
          name +
          (v ? ' checked' : '') +
          '>' +
          esc(label(k)) +
          '</label>'
        );
      let input;
      if (opts) {
        input =
          '<select ' +
          name +
          '>' +
          (!f.required ? '<option value="">Any / unset</option>' : '') +
          select(opts, v) +
          '</select>';
      } else if (
        f.kind === 'content' ||
        [
          'text',
          'dod',
          'objective',
          'description',
          'note',
          'reason',
          'evidence',
          'hypothesis',
          'stop-rule',
        ].includes(k)
      ) {
        input = '<textarea ' + name + '>' + esc(v) + '</textarea>';
      } else {
        const type =
          k === 'email' ? 'email' : k === 'date' ? 'date' : k === 'month' ? 'month' : 'text';
        input =
          '<input ' +
          name +
          ' type="' +
          type +
          '" value="' +
          esc(v) +
          '" ' +
          (k === 'slug' && op.id === 'business create' ? 'readonly' : '') +
          '>';
      }
      return (
        '<label>' +
        esc(label(k)) +
        (f.required ? ' *' : '') +
        (f.kind === 'content' ? ' · paste contents' : '') +
        input +
        (f.hint && f.hint.includes(' ') && f.kind !== 'content'
          ? '<small>' + esc(f.hint) + '</small>'
          : '') +
        '</label>'
      );
    })
    .join('');
  showDialog(
    op.label,
    '<p class="notice">' +
      esc(workspace().name) +
      '</p><form id="opForm">' +
      fields +
      '<div class="actions"><button class="primary">Review ' +
      esc(op.label.toLowerCase()) +
      '</button></div></form>',
  );
  const collect = () =>
    Object.fromEntries(
      op.fields.map((f) => {
        const el = $('opForm').elements.namedItem(f.key);
        return [f.key, f.kind === 'boolean' ? el.checked : el.value];
      }),
    );
  if (op.id === 'ticket create')
    $('opForm').elements.agent.onchange = () => {
      form.values = collect();
      form.values.type = '';
      renderForm();
    };
  $('opForm').onsubmit = (e) => {
    e.preventDefault();
    form.values = collect();
    confirmForm();
  };
}
function confirmForm() {
  const { op, values, business } = form;
  showDialog(
    'Confirm ' + op.label.toLowerCase(),
    dl({
      workspace: business,
      ...Object.fromEntries(Object.entries(values).filter(([, v]) => v !== '' && v !== false)),
    }) +
      (op.id === 'approve'
        ? '<p class="notice">Approval authorizes the publisher to carry out this request.</p>'
        : '') +
      '<p id="actionError" class="err" role="alert"></p><div class="actions"><button id="backForm">Back</button><button id="execute" class="primary">' +
      esc(op.label) +
      '</button></div>',
  );
  $('backForm').onclick = renderForm;
  $('execute').onclick = async () => {
    if (state.busy) return;
    state.busy = true;
    $('execute').disabled = true;
    $('backForm').disabled = true;
    $('closeDialog').disabled = true;
    try {
      const d = await api('operations', {}, { business, id: op.id, values });
      form = null;
      showDialog(
        op.label + ' · complete',
        dl(d.result && typeof d.result === 'object' ? d.result : { result: d.result }) +
          '<button id="done">Done</button>',
      );
      $('done').onclick = () => dialog.close();
      if (op.id === 'business create') await connect();
      else await load();
    } catch (err) {
      if ($('actionError')) {
        $('actionError').textContent = err.message;
        $('execute').disabled = false;
        $('backForm').disabled = false;
      }
    } finally {
      state.busy = false;
      $('closeDialog').disabled = false;
    }
  };
}
resetFilters();
if (state.token)
  connect().catch((err) => {
    $('loginError').textContent = err.message;
  });
