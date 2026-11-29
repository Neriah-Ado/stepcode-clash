const state = {
  view: 'proxies',
  status: null,
  proxies: {},
  profiles: { profiles: [], current: '' },
  imports: [],
  storage: null,
  settings: { operations: [], pendingCount: 0 },
  sync: null,
  connections: [],
  rules: [],
  search: '',
  logs: [],
  loading: false,
};

const content = document.querySelector('#content');
const notice = document.querySelector('#notice');
const toast = document.querySelector('#toast');
const title = document.querySelector('#view-title');
const fileInput = document.querySelector('#import-file');
const viewTitles = { proxies: '代理', profiles: '配置', connections: '连接', rules: '规则', logs: '日志', settings: '设置' };

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/gu, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });
  let payload;
  try { payload = await response.json(); } catch { payload = { ok: false, reason: `HTTP ${response.status}` }; }
  if (!response.ok || payload.ok === false) throw new Error(payload.reason || payload.error || `HTTP ${response.status}`);
  return payload;
}

function log(message, level = 'info') {
  state.logs.unshift({ time: new Date().toLocaleTimeString(), message, level });
  state.logs = state.logs.slice(0, 200);
  if (state.view === 'logs') render();
}

function notify(message, error = false) {
  toast.textContent = message;
  toast.className = `toast${error ? ' error' : ''}`;
  clearTimeout(notify.timer);
  notify.timer = setTimeout(() => { toast.className = 'toast hidden'; }, 3600);
}

function setNotice(message = '', good = false) {
  notice.textContent = message;
  notice.className = `notice${message ? (good ? ' good' : '') : ' hidden'}`;
}

function formatBytes(bytes) {
  const value = Number(bytes ?? 0);
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

function formatTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}

function delayClass(delay) {
  if (!Number.isFinite(delay)) return '';
  if (delay < 200) return 'good';
  if (delay < 800) return 'mid';
  return 'bad';
}

function renderLoading() {
  content.innerHTML = '<div class="card loading">正在读取本机 Clash 状态…</div>';
}

function renderSummary() {
  const clash = state.status?.clash;
  if (!clash) return '';
  const profileCount = state.status?.profiles?.profiles?.length ?? 0;
  const groupCount = Object.values(state.proxies).filter((proxy) => Array.isArray(proxy?.all)).length;
  return `<section class="summary-grid">
    <div class="summary-card"><span>核心状态</span><strong>${clash.reachable ? '运行中' : '未连接'}</strong></div>
    <div class="summary-card"><span>当前模式</span><strong>${escapeHtml(clash.mode || state.settings?.operations?.find((operation) => operation.type === 'mode')?.value || '未知')}</strong></div>
    <div class="summary-card"><span>代理组 / 配置</span><strong>${groupCount} / ${profileCount}</strong></div>
    <div class="summary-card"><span>混合端口</span><strong>${escapeHtml(clash.mixedPort ?? '—')}</strong></div>
  </section>`;
}

function renderProxies() {
  const groups = Object.entries(state.proxies).filter(([, proxy]) => Array.isArray(proxy?.all));
  const query = state.search.trim().toLowerCase();
  const visible = groups.filter(([name, proxy]) => !query || name.toLowerCase().includes(query)
    || proxy.all.some((node) => String(node).toLowerCase().includes(query)));
  if (!visible.length) {
    return `${renderSummary()}<div class="card empty-state"><div><strong>${groups.length ? '没有匹配的代理组' : '尚未连接到 Clash 核心'}</strong><p>${groups.length ? '试试其他关键词。' : '请确认 Clash 核心已运行，并在配置中启用回环控制器。'}</p></div></div>`;
  }
  return `${renderSummary()}<div class="toolbar"><p>共 ${visible.length} 个代理组，点击节点即可切换。</p><input id="proxy-search" class="search" type="search" placeholder="搜索代理组或节点" value="${escapeHtml(state.search)}"></div>
    <section class="proxy-groups">${visible.map(([name, proxy]) => {
      const nodes = proxy.all.filter((node) => !query || name.toLowerCase().includes(query) || String(node).toLowerCase().includes(query));
      return `<article class="card proxy-group">
        <div class="card-header"><div class="group-title"><h2>${escapeHtml(name)}</h2><span class="group-type">${escapeHtml(proxy.type || '')}</span></div><span class="badge ${proxy.now ? 'green' : ''}">${escapeHtml(proxy.now || '未选择')}</span></div>
        <div class="node-list">${nodes.map((node) => {
          const item = state.proxies[node] || {};
          const delay = item.history?.at(-1)?.delay;
          return `<span class="node ${proxy.now === node ? 'active' : ''}" data-group="${escapeHtml(name)}" data-node="${escapeHtml(node)}" role="button" tabindex="0">
            <span class="node-name">${escapeHtml(node)}</span>
            <span class="node-delay ${delayClass(delay)}">${Number.isFinite(delay) ? `${delay} ms` : ''}</span>
            <button class="node-test" data-test-node="${escapeHtml(node)}" title="测试延迟">↗</button>
          </span>`;
        }).join('')}</div>
      </article>`;
    }).join('')}</section>`;
}

function renderProfiles() {
  const profiles = state.profiles?.profiles ?? [];
  const imports = state.imports ?? [];
  return `<section class="card">
    <div class="card-header"><div><h2>本地导入</h2><p class="meta">文件持久保存在本机插件数据目录，不会上传云端。</p></div><button class="primary-button" data-action="import">导入配置</button></div>
    <div class="card-body">
      ${imports.length ? `<div class="profile-grid">${imports.map((entry) => `<article class="profile-card selected">
        <span class="badge green">本地持久化</span>
        <h3>${escapeHtml(entry.name)}</h3>
        <p>${formatBytes(entry.bytes)} · ${escapeHtml(formatTime(entry.importedAt))}</p>
        <p>${entry.clashImported ? '已同步写入 Clash Verge 配置目录' : '已保存到插件本地目录，等待 Clash 配置目录可用'}</p>
      </article>`).join('')}</div>` : '<div class="empty-state"><div><strong>还没有本地导入文件</strong><p>导入的 YAML/JSON 配置会先保存到本机，再尝试同步到 Clash Verge。</p><button class="primary-button" data-action="import">导入配置</button></div></div>'}
    </div>
  </section>
  <section class="card">
    <div class="card-header"><div><h2>Clash Verge 配置</h2><p class="meta">来自本机 Clash Verge 配置目录。</p></div></div>
    <div class="card-body">
      ${profiles.length ? `<div class="profile-grid">${profiles.map((profile) => `<article class="profile-card ${profile.selected ? 'selected' : ''}">
        <span class="badge ${profile.selected ? 'green' : ''}">${profile.selected ? '当前配置' : escapeHtml(profile.type || 'profile')}</span>
        <h3>${escapeHtml(profile.name || profile.uid || '未命名配置')}</h3>
        <p>${escapeHtml(profile.updated || '未记录更新时间')}</p>
      </article>`).join('')}</div>` : '<div class="empty-state"><div><strong>还没有 Clash Verge 配置</strong><p>可先通过本地导入保存配置文件。</p></div></div>'}
    </div>
  </section>`;
}

function renderConnections() {
  const connections = state.connections ?? [];
  const query = state.search.trim().toLowerCase();
  const visible = connections.filter((connection) => !query || [connection.metadata?.host, connection.metadata?.destinationIP, connection.metadata?.process]
    .some((value) => String(value ?? '').toLowerCase().includes(query)));
  return `<section class="card">
    <div class="card-header"><div><h2>活动连接</h2><p class="meta">来自 Clash 核心的当前连接快照。</p></div><button class="secondary-button" data-action="refresh-connections">刷新连接</button></div>
    ${visible.length ? `<div class="table-wrap"><table><thead><tr><th>目标</th><th>规则 / 代理</th><th>上传</th><th>下载</th><th>进程</th></tr></thead><tbody>${visible.slice(0, 300).map((connection) => `<tr>
      <td><strong>${escapeHtml(connection.metadata?.host || connection.metadata?.destinationIP || '未知目标')}</strong><div class="meta mono">${escapeHtml(connection.metadata?.destinationPort || '')}</div></td>
      <td>${escapeHtml(connection.rule || '—')}<div class="meta">${escapeHtml(connection.chains?.join(' ← ') || '—')}</div></td>
      <td>${formatBytes(connection.upload)}</td><td>${formatBytes(connection.download)}</td><td class="secondary">${escapeHtml(connection.metadata?.process || '—')}</td>
    </tr>`).join('')}</tbody></table></div>` : '<div class="empty-state"><div><strong>暂无活动连接</strong><p>发起网络请求后，这里会显示 Clash 核心连接的连接信息。</p></div></div>'}
  </section>`;
}

function renderRules() {
  const rules = state.rules ?? [];
  const query = state.search.trim().toLowerCase();
  const visible = rules.filter((rule) => !query || [rule.payload, rule.proxy].some((value) => String(value ?? '').toLowerCase().includes(query)));
  return `<section class="card">
    <div class="card-header"><div><h2>分流规则</h2><p class="meta">显示前 300 条匹配规则。</p></div><input id="rule-search" class="search" type="search" placeholder="搜索规则或策略" value="${escapeHtml(state.search)}"></div>
    ${visible.length ? `<div class="table-wrap"><table><thead><tr><th>类型</th><th>内容</th><th>策略</th></tr></thead><tbody>${visible.slice(0, 300).map((rule) => `<tr><td class="mono">${escapeHtml(rule.type || '')}</td><td class="mono">${escapeHtml(rule.payload || '')}</td><td>${escapeHtml(rule.proxy || '')}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty-state"><div><strong>暂无规则</strong><p>连接 Clash 核心后即可查看当前生效的分流规则。</p></div></div>'}
  </section>`;
}

function renderLogs() {
  return `<section class="card">
    <div class="card-header"><div><h2>界面操作日志</h2><p class="meta">当前显示 StepCode 仪表盘操作日志；实时核心日志可在控制器日志接口可用后扩展。</p></div></div>
    <div class="card-body"><div class="log-terminal">${state.logs.length ? state.logs.map((entry) => `<div class="log-line ${escapeHtml(entry.level)}"><span class="secondary">${escapeHtml(entry.time)}</span>  ${escapeHtml(entry.message)}</div>`).join('') : '暂无界面操作日志。'}</div></div>
  </section>`;
}

function renderSettings() {
  const clash = state.status?.clash;
  const profiles = state.status?.profiles;
  const storage = state.storage;
  const settings = state.settings;
  const pending = settings?.pendingCount ?? 0;
  const lastSyncedAt = settings?.operations?.map((operation) => operation.lastSyncedAt).filter(Boolean).sort().at(-1) || '';
  const rows = [
    ['界面入口', 'StepCode 内置浏览器', '已启用'],
    ['核心控制器', clash?.controller?.allowed ? escapeHtml(clash.controller.endpoint) : escapeHtml(clash?.controller?.reason || '未配置'), clash?.reachable ? '已连接' : '未连接'],
    ['本地数据目录', escapeHtml(storage?.dataDir || '—'), '仅本机'],
    ['本地导入', `${storage?.importCount ?? 0} 个文件 · ${formatBytes(storage?.totalBytes ?? 0)}`, '已持久化'],
    ['云端上传', '从未上传，导入内容只写入本机文件', '本地'],
    ['设置同步', pending ? `待同步 ${pending} 项` : '所有设置已同步', pending ? '待同步' : '已同步'],
    ['最近同步', escapeHtml(formatTime(lastSyncedAt)), ''],
    ['Step Code 代理', escapeHtml(state.status?.stepProxy?.effective?.endpoint || '未配置'), escapeHtml(state.status?.stepProxy?.effective?.source || '')],
    ['本地界面', '127.0.0.1 · HttpOnly Cookie · 禁止跨域', '安全'],
  ];
  return `<section class="summary-grid">
    <div class="summary-card"><span>界面入口</span><strong>内置浏览器</strong></div>
    <div class="summary-card"><span>核心版本</span><strong>${escapeHtml(clash?.version || '—')}</strong></div>
    <div class="summary-card"><span>本地文件</span><strong>${storage?.importCount ?? 0}</strong></div>
    <div class="summary-card"><span>待同步设置</span><strong>${pending}</strong></div>
  </section>
  <section class="card"><div class="card-header"><div><h2>本地持久化与同步</h2><p class="meta">导入文件和设置改动只保存在本机；核心可用时自动同步。</p></div>${pending ? '<button class="primary-button" data-action="sync">立即同步</button>' : ''}</div><div class="card-body settings-list">${rows.map(([label, value, badge]) => `<div class="setting-row"><div><strong>${label}</strong><span>${value}</span></div>${badge ? `<span class="badge ${['已连接', '安全', '已启用', '已持久化', '本地', '已同步'].includes(badge) ? 'green' : badge === '待同步' ? 'yellow' : ''}">${badge}</span>` : ''}</div>`).join('')}</div></section>`;
}

function render() {
  title.textContent = viewTitles[state.view];
  document.querySelectorAll('.nav-item').forEach((button) => button.classList.toggle('active', button.dataset.view === state.view));
  const activeMode = state.status?.clash?.mode || state.settings?.operations?.find((operation) => operation.type === 'mode')?.value;
  document.querySelectorAll('[data-mode]').forEach((button) => button.classList.toggle('active', button.dataset.mode === activeMode));
  if (state.loading) {
    renderLoading();
    return;
  }
  if (state.view === 'proxies') content.innerHTML = renderProxies();
  if (state.view === 'profiles') content.innerHTML = renderProfiles();
  if (state.view === 'connections') content.innerHTML = renderConnections();
  if (state.view === 'rules') content.innerHTML = renderRules();
  if (state.view === 'logs') content.innerHTML = renderLogs();
  if (state.view === 'settings') content.innerHTML = renderSettings();
}

async function loadStatus() {
  state.status = await api('/api/status');
  state.profiles = state.status.profiles ?? { profiles: [], current: '' };
  state.imports = state.status.imports ?? [];
  state.storage = state.status.storage ?? null;
  state.settings = state.status.settings ?? { operations: [], pendingCount: 0 };
  state.sync = state.status.sync ?? null;
  const clash = state.status.clash;
  const status = document.querySelector('#core-status');
  status.textContent = clash.reachable ? '核心已连接' : '核心未连接';
  status.className = `status-pill ${clash.reachable ? 'good' : 'warn'}`;
  if (!clash.reachable) {
    const detail = clash.controller.reason || '请确认 Clash 核心已运行，并已在配置中启用回环控制器。';
    setNotice(`Clash 核心未连接：${detail}`);
  } else {
    setNotice('', true);
  }
}

async function loadProxies() {
  const result = await api('/api/proxies');
  state.proxies = result.data?.proxies ?? {};
}

async function loadConnections() {
  const result = await api('/api/connections');
  state.connections = result.data?.connections ?? [];
}

async function loadRules() {
  const result = await api('/api/rules');
  state.rules = result.data?.rules ?? [];
}

async function loadView() {
  state.loading = true;
  state.search = '';
  render();
  try {
    await loadStatus();
    if (state.view === 'proxies') await loadProxies();
    if (state.view === 'connections') await loadConnections();
    if (state.view === 'rules') await loadRules();
    log(`已加载${viewTitles[state.view]}视图`);
  } catch (error) {
    setNotice(error.message, false);
    log(error.message, 'error');
  } finally {
    state.loading = false;
    render();
  }
}

async function selectNode(group, node) {
  try {
    const result = await api(`/api/proxies/${encodeURIComponent(group)}`, { method: 'PUT', body: JSON.stringify({ name: node }) });
    state.settings = result.settings;
    state.sync = result.sync;
    notify(result.applied ? `已切换：${node}` : `已保存到本地，等待核心同步：${node}`);
    log(`代理组 ${group} 切换到 ${node}${result.applied ? '' : '（本地已保存，待同步）'}`);
    if (result.applied) await loadProxies();
    render();
  } catch (error) {
    notify(error.message, true);
    log(error.message, 'error');
  }
}

async function testDelay(node) {
  try {
    notify(`正在测试 ${node}…`);
    const result = await api('/api/delay', { method: 'POST', body: JSON.stringify({ name: node }) });
    const delay = result.data?.delay;
    notify(`${node}：${Number.isFinite(delay) ? `${delay} ms` : '测试完成'}`);
    log(`${node} 延迟测试：${Number.isFinite(delay) ? `${delay} ms` : '完成'}`);
    await loadProxies();
    render();
  } catch (error) {
    notify(error.message, true);
    log(error.message, 'error');
  }
}

async function changeMode(mode) {
  try {
    const result = await api('/api/mode', { method: 'PATCH', body: JSON.stringify({ mode }) });
    state.settings = result.settings;
    state.sync = result.sync;
    const label = mode === 'rule' ? '规则' : mode === 'global' ? '全局' : '直连';
    notify(result.applied ? `已切换为${label}模式` : `已保存到本地，等待核心同步：${label}模式`);
    log(`切换代理模式：${mode}${result.applied ? '' : '（本地已保存，待同步）'}`);
    await loadStatus();
    render();
  } catch (error) {
    notify(error.message, true);
    log(error.message, 'error');
  }
}

async function syncSettings() {
  try {
    const result = await api('/api/sync', { method: 'POST' });
    state.settings = result.settings;
    state.sync = result;
    notify(result.pending ? `仍有 ${result.pending} 项设置等待核心同步` : '设置已同步到 Clash 核心');
    log(`设置同步：${result.pending ? `待同步 ${result.pending} 项` : '完成'}`);
    await loadStatus();
    render();
  } catch (error) {
    notify(error.message, true);
    log(error.message, 'error');
  }
}

async function importProfile(file) {
  if (!file) return;
  if (file.size > 16 * 1024 * 1024) {
    notify('配置文件不能超过 16 MiB', true);
    return;
  }
  try {
    notify(`正在导入 ${file.name}…`);
    const result = await api('/api/import', { method: 'POST', body: JSON.stringify({ name: file.name, content: await file.text() }) });
    notify(result.message || '配置已导入');
    log(`导入配置：${file.name}`);
    await loadStatus();
    render();
  } catch (error) {
    notify(error.message, true);
    log(error.message, 'error');
  } finally {
    fileInput.value = '';
  }
}

function bindEvents() {
  document.querySelector('.nav').addEventListener('click', (event) => {
    const button = event.target.closest('[data-view]');
    if (!button) return;
    state.view = button.dataset.view;
    loadView();
  });
  document.querySelector('.mode-switch').addEventListener('click', (event) => {
    const button = event.target.closest('[data-mode]');
    if (button) changeMode(button.dataset.mode);
  });
  document.querySelector('#refresh-button').addEventListener('click', loadView);
  content.addEventListener('click', (event) => {
    const testButton = event.target.closest('[data-test-node]');
    if (testButton) {
      event.stopPropagation();
      testDelay(testButton.dataset.testNode);
      return;
    }
    const node = event.target.closest('[data-node]');
    if (node) {
      selectNode(node.dataset.group, node.dataset.node);
      return;
    }
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (action === 'import') fileInput.click();
    if (action === 'sync') syncSettings();
    if (action === 'refresh-connections') loadConnections().then(render).catch((error) => notify(error.message, true));
  });
  content.addEventListener('keydown', (event) => {
    if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-node]')) {
      event.preventDefault();
      selectNode(event.target.dataset.group, event.target.dataset.node);
    }
  });
  content.addEventListener('input', (event) => {
    if (event.target.id === 'proxy-search' || event.target.id === 'rule-search') {
      const { id, value, selectionStart } = event.target;
      state.search = value;
      if (state.view === 'proxies') renderProxiesIntoContent();
      if (state.view === 'rules') renderRulesIntoContent();
      const next = document.getElementById(id);
      next?.focus();
      next?.setSelectionRange(selectionStart, selectionStart);
    }
  });
  fileInput.addEventListener('change', () => importProfile(fileInput.files?.[0]));
}

function renderProxiesIntoContent() { content.innerHTML = renderProxies(); }
function renderRulesIntoContent() { content.innerHTML = renderRules(); }

bindEvents();
loadView();
