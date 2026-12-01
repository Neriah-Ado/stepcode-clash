const state = {
  view: 'home',
  status: null,
  core: null,
  coreLogs: [],
  proxies: {},
  profiles: { profiles: [], current: '' },
  imports: [],
  storage: null,
  browserProxy: null,
  settings: { operations: [], pendingCount: 0 },
  sync: null,
  connections: [],
  rules: [],
  search: '',
  logs: [],
  loading: false,
  currentGroup: '',
  traffic: [],
  trafficTotals: { upload: 0, download: 0 },
  trafficSpeeds: { upload: 0, download: 0 },
  memory: 0,
  trafficTimer: null,
  trafficBusy: false,
  lastTrafficAt: 0,
  lastTrafficTotals: null,
  testNode: '',
  testResult: null,
  testing: false,
};

const content = document.querySelector('#content');
const notice = document.querySelector('#notice');
const toast = document.querySelector('#toast');
const title = document.querySelector('#view-title');
const fileInput = document.querySelector('#import-file');
const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
const viewTitles = {
  home: '首页', proxies: '代理', profiles: '订阅', connections: '连接',
  rules: '规则', logs: '日志', test: '测试', settings: '设置',
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/gu, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function icon(name, className = '') {
  return `<svg${className ? ` class="${className}"` : ''} aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

function motionAllowed() {
  return !motionQuery.matches;
}

function animateElement(element, keyframes, options) {
  if (!element || !motionAllowed() || typeof element.animate !== 'function') return null;
  return element.animate(keyframes, options);
}

function animateViewIn() {
  animateElement(content, [
    { opacity: 0, transform: 'translateY(12px) scale(0.996)' },
    { opacity: 1, transform: 'translateY(0) scale(1)' },
  ], { duration: 560, easing: 'cubic-bezier(0.3, 0, 0.7, 1)' });
}

function pulseElement(element) {
  animateElement(element, [
    { transform: 'scale(1)' },
    { transform: 'scale(1.035)' },
    { transform: 'scale(1)' },
  ], { duration: 420, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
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
  notify.animation?.cancel();
  notify.animation = animateElement(toast, [
    { opacity: 0, transform: 'translateY(18px) scale(0.96)' },
    { opacity: 1, transform: 'translateY(0) scale(1)' },
  ], { duration: 520, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
  notify.timer = setTimeout(() => {
    const hide = animateElement(toast, [
      { opacity: 1, transform: 'translateY(0) scale(1)' },
      { opacity: 0, transform: 'translateY(10px) scale(0.98)' },
    ], { duration: 220, easing: 'cubic-bezier(0.3, 0, 0.7, 1)', fill: 'forwards' });
    if (hide) hide.onfinish = () => { toast.className = 'toast hidden'; };
    else toast.className = 'toast hidden';
  }, 3600);
}

function setNotice(message = '', good = false) {
  notice.textContent = message;
  notice.className = `notice${message ? (good ? ' good' : '') : ' hidden'}`;
  notice.animation?.cancel();
  if (message) {
    notice.animation = animateElement(notice, [
      { opacity: 0, transform: 'translateY(-8px)' },
      { opacity: 1, transform: 'translateY(0)' },
    ], { duration: 460, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
  }
}

function formatBytes(bytes) {
  const value = Number(bytes ?? 0);
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  return `${(value / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function formatSpeed(bytesPerSecond) {
  return `${formatBytes(bytesPerSecond)}/s`;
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

function flagForNode(name) {
  const flags = {
    '日本': '🇯🇵', '香港': '🇭🇰', '台湾': '🇹🇼', '新加坡': '🇸🇬', '美国': '🇺🇸',
    '韩国': '🇰🇷', '英国': '🇬🇧', '德国': '🇩🇪', '法国': '🇫🇷', '加拿大': '🇨🇦',
    '澳大利亚': '🇦🇺', '荷兰': '🇳🇱', '俄罗斯': '🇷🇺', '印度': '🇮🇳', '土耳其': '🇹🇷',
  };
  return Object.entries(flags).find(([label]) => String(name).includes(label))?.[1] || '🌐';
}

function proxyGroups() {
  return Object.entries(state.proxies).filter(([, proxy]) => Array.isArray(proxy?.all));
}

function pickDefaultGroup() {
  const groups = proxyGroups();
  if (!groups.length) return '';
  return groups.find(([name]) => name.toLowerCase() === 'global')?.[0]
    || groups.find(([, proxy]) => proxy.type === 'Selector')?.[0]
    || groups[0][0];
}

function selectedProfile() {
  return state.profiles?.profiles?.find((profile) => profile.selected)
    || state.profiles?.profiles?.[0]
    || null;
}

function activeMode() {
  return state.status?.clash?.mode
    || state.settings?.operations?.find((operation) => operation.type === 'mode')?.value
    || 'rule';
}

function renderLoading() {
  content.innerHTML = `<section class="loading-grid" aria-label="正在读取本机 Clash 状态">
    <div class="skeleton-card"><div class="skeleton title"></div><div class="skeleton medium"></div><div class="skeleton"></div><div class="skeleton short"></div></div>
    <div class="skeleton-card"><div class="skeleton title"></div><div class="skeleton"></div><div class="skeleton medium"></div><div class="skeleton short"></div></div>
    <div class="skeleton-card wide"><div class="skeleton title"></div><div class="skeleton"></div><div class="skeleton medium"></div></div>
  </section>`;
}

function renderSummary() {
  const clash = state.status?.clash;
  if (!clash) return '';
  const profileCount = state.status?.profiles?.profiles?.length ?? 0;
  const groupCount = proxyGroups().length;
  return `<section class="summary-grid">
    <div class="summary-card"><span>核心状态</span><strong>${state.core?.running ? '运行中' : '已停止'}</strong></div>
    <div class="summary-card"><span>当前模式</span><strong>${escapeHtml(activeMode())}</strong></div>
    <div class="summary-card"><span>代理组 / 配置</span><strong>${groupCount} / ${profileCount}</strong></div>
    <div class="summary-card"><span>混合端口</span><strong>${escapeHtml(clash.mixedPort ?? '—')}</strong></div>
  </section>`;
}

function trafficChart() {
  const samples = state.traffic.length > 1 ? state.traffic : [{ up: 0, down: 0 }, { up: 0, down: 0 }];
  const max = Math.max(1, ...samples.flatMap((sample) => [sample.up, sample.down]));
  const point = (value, index) => `${(index / (samples.length - 1)) * 600},${116 - (value / max) * 104}`;
  const upPoints = samples.map((sample, index) => point(sample.up, index)).join(' ');
  const downPoints = samples.map((sample, index) => point(sample.down, index)).join(' ');
  const area = `0,116 ${upPoints} 600,116`;
  return `<svg viewBox="0 0 600 120" preserveAspectRatio="none" role="img" aria-label="流量趋势图">
    <defs><linearGradient id="trafficGradient" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#f2b84b"/><stop offset="100%" stop-color="#f2b84b" stop-opacity="0"/></linearGradient></defs>
    <line class="chart-grid" x1="0" y1="12" x2="600" y2="12"/>
    <line class="chart-grid" x1="0" y1="64" x2="600" y2="64"/>
    <polygon class="chart-area" points="${area}"/>
    <polyline class="chart-upload" pathLength="1" points="${upPoints}"/>
    <polyline class="chart-download" pathLength="1" points="${downPoints}"/>
  </svg>`;
}

function renderHome() {
  const profile = selectedProfile();
  const groups = proxyGroups();
  if (!state.currentGroup || !groups.some(([name]) => name === state.currentGroup)) state.currentGroup = pickDefaultGroup();
  const group = state.proxies[state.currentGroup];
  const currentNode = group?.now || '';
  const node = state.proxies[currentNode] || {};
  const mode = activeMode();
  const modeDescriptions = {
    rule: '按照规则分流，推荐日常使用。',
    global: '所有流量均通过代理服务器。',
    direct: '所有流量直接连接，不经过代理。',
  };
  const proxyConfigured = state.status?.stepProxy?.effective?.configured === true;
  const virtualNicActive = state.browserProxy?.virtualNicActive === true;
  const virtualNicEndpoint = state.browserProxy?.coreEndpoint || '';
  return `<section class="dashboard-grid">
    <article class="card">
      <div class="card-header"><div class="section-title">${icon('profile')}<h2>当前配置</h2></div><button class="secondary-button" data-action="go-profiles">管理订阅</button></div>
      <div class="profile-overview">
        <div class="profile-name-row">
          <div class="profile-name"><span class="profile-icon">${icon('profile')}</span><div><strong>${escapeHtml(profile?.name || '尚未导入配置')}</strong><small>${escapeHtml(profile?.sourceHost ? `来源：${profile.sourceHost}` : '插件独立配置目录')}</small></div></div>
          <span class="badge ${profile ? 'green' : 'yellow'}">${profile ? '已启用' : '未配置'}</span>
        </div>
        <div class="profile-facts">
          <div class="profile-fact">${icon('link')}<span>${escapeHtml(profile?.sourceHost || '本地文件')}</span></div>
          <div class="profile-fact">${icon('refresh')}<span>更新：${escapeHtml(formatTime(profile?.importedAt))}</span></div>
          <div class="profile-fact">${icon('proxy')}<span>${profile?.summary?.proxies ?? 0} 个节点</span></div>
          <div class="profile-fact">${icon('rule')}<span>${profile?.summary?.proxyGroups ?? 0} 个策略组</span></div>
        </div>
        <div class="progress-row"><progress class="progress" value="${profile ? 100 : 0}" max="100"></progress><small>${profile ? '100%' : '0%'}</small></div>
      </div>
    </article>

    <article class="card">
      <div class="card-header"><div class="section-title">${icon('shield')}<h2>当前节点</h2></div><span class="badge ${state.core?.running ? 'green' : ''}">${state.core?.running ? '运行中' : '已停止'}</span></div>
      <div class="node-overview">
        <div class="current-node"><span class="flag">${flagForNode(currentNode)}</span><div><strong>${escapeHtml(currentNode || '未选择节点')}</strong><small>${escapeHtml(node.type || '—')}</small></div></div>
        <div class="node-selectors">
          <label class="field-label">代理组<select class="select" data-current-group-select>${groups.length ? groups.map(([name]) => `<option value="${escapeHtml(name)}"${name === state.currentGroup ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('') : '<option>暂无代理组</option>'}</select></label>
          <label class="field-label">节点<select class="select" data-current-node-select>${(group?.all || []).map((name) => `<option value="${escapeHtml(name)}"${name === currentNode ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('') || '<option>暂无节点</option>'}</select></label>
        </div>
      </div>
    </article>

    <article class="card network-card">
      <div class="card-header"><div class="section-title">${icon('network')}<h2>网络设置</h2></div></div>
      <div class="card-body">
        <div class="segmented"><button class="${virtualNicActive ? '' : 'active'}" type="button">${icon('network')}系统代理</button><button class="${virtualNicActive ? 'active' : ''}" type="button" data-action="toggle-virtual-nic">${icon('shield')}虚拟网卡模式</button></div>
        <div class="info-strip">${virtualNicActive ? `仅 StepCode 内置浏览器通过 ${escapeHtml(virtualNicEndpoint)} 路由，不修改系统代理，也不启用系统 TUN。` : '虚拟网卡模式仅作用于 StepCode 内置浏览器，通过 Playwright MCP 代理注入实现，不修改 Windows 系统代理。'}</div>
        <div class="toggle-row"><span>虚拟网卡模式（仅内置浏览器）</span><label class="toggle"><input type="checkbox" data-action="toggle-virtual-nic"${virtualNicActive ? ' checked' : ''}><i></i></label></div>
        <div class="toggle-row"><span>Step Code 代理已配置</span><label class="toggle"><input type="checkbox"${proxyConfigured ? ' checked' : ''} disabled><i></i></label></div>
      </div>
    </article>

    <article class="card mode-card">
      <div class="card-header"><div class="section-title">${icon('mode')}<h2>代理模式</h2></div></div>
      <div class="card-body">
        <div class="segmented mode-switch" role="group" aria-label="代理模式">
          <button data-mode="rule" class="${mode === 'rule' ? 'active' : ''}">${icon('rule')}规则</button>
          <button data-mode="global" class="${mode === 'global' ? 'active' : ''}">${icon('proxy')}全局</button>
          <button data-mode="direct" class="${mode === 'direct' ? 'active' : ''}">${icon('connection')}直连</button>
        </div>
        <div class="info-strip">${modeDescriptions[mode] || modeDescriptions.rule}</div>
      </div>
    </article>

    <article class="card traffic-card wide">
      <div class="card-header"><div class="section-title">${icon('traffic')}<h2>流量统计</h2></div><span class="time-range">10 分钟</span></div>
      <div class="traffic-chart">${trafficChart()}</div>
      <div class="traffic-metrics">
        <div class="traffic-metric"><span class="metric-icon upload">${icon('upload')}</span><div><small>上传速度</small><strong data-metric="upload-speed">${formatSpeed(state.trafficSpeeds.upload)}</strong></div></div>
        <div class="traffic-metric"><span class="metric-icon download">${icon('download')}</span><div><small>下载速度</small><strong data-metric="download-speed">${formatSpeed(state.trafficSpeeds.download)}</strong></div></div>
        <div class="traffic-metric"><span class="metric-icon total-upload">${icon('upload')}</span><div><small>上传量</small><strong data-metric="upload-total">${formatBytes(state.trafficTotals.upload)}</strong></div></div>
        <div class="traffic-metric"><span class="metric-icon total-download">${icon('download')}</span><div><small>下载量</small><strong data-metric="download-total">${formatBytes(state.trafficTotals.download)}</strong></div></div>
        <div class="traffic-metric"><span class="metric-icon connection">${icon('link')}</span><div><small>活跃连接</small><strong data-metric="connections">${state.connections.length}</strong></div></div>
        <div class="traffic-metric"><span class="metric-icon memory">${icon('cpu')}</span><div><small>内核占用</small><strong data-metric="memory">${formatBytes(state.memory)}</strong></div></div>
      </div>
    </article>
  </section>`;
}

function renderProxies() {
  const groups = proxyGroups();
  const query = state.search.trim().toLowerCase();
  const visible = groups.filter(([name, proxy]) => !query || name.toLowerCase().includes(query)
    || proxy.all.some((node) => String(node).toLowerCase().includes(query)));
  if (!visible.length) {
    return `${renderSummary()}<div class="card empty-state"><div><strong>${groups.length ? '没有匹配的代理组' : '内置内核尚未启动'}</strong><p>${groups.length ? '试试其他关键词。' : '请先在“订阅”中导入并启用配置，然后点击右上角“启动内核”。'}</p>${state.core?.running ? '' : '<button class="primary-button" data-action="core-start">启动内置内核</button>'}</div></div>`;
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
            <span class="node-name">${flagForNode(node)} ${escapeHtml(node)}</span>
            <span class="node-delay ${delayClass(delay)}">${Number.isFinite(delay) ? `${delay} ms` : ''}</span>
            <button class="node-test" data-test-node="${escapeHtml(node)}" title="测试延迟">↗</button>
          </span>`;
        }).join('')}</div>
      </article>`;
    }).join('')}</section>`;
}

function renderProfiles() {
  const profiles = state.profiles?.profiles ?? [];
  return `<section class="card">
    <div class="card-header"><div><h2>订阅配置</h2><p class="meta">仅保存在插件数据目录，不与本地 Clash 客户端共享，也不会上传云端。</p></div><button class="primary-button" data-action="import">导入文件</button></div>
    <div class="card-body">
      <div class="import-bar"><input id="subscription-url" class="search" type="url" placeholder="https://example.com/subscription.yaml"><button class="secondary-button" data-action="import-url">导入链接</button></div>
      <div class="profile-grid">${profiles.length ? profiles.map((profile) => `<article class="profile-card ${profile.selected ? 'selected' : ''}">
        <span class="badge ${profile.selected ? 'green' : ''}">${profile.selected ? '当前配置' : escapeHtml(profile.source === 'url' ? '订阅配置' : '本地配置')}</span>
        <h3>${escapeHtml(profile.name || '未命名配置')}</h3>
        <p>${formatBytes(profile.bytes)} · ${escapeHtml(formatTime(profile.importedAt))}</p>
        <p>${profile.sourceHost ? `来源：${escapeHtml(profile.sourceHost)}` : '来源：本地文件'}</p>
        <p>${profile.summary?.proxies ?? 0} 个节点 · ${profile.summary?.proxyGroups ?? 0} 个策略组</p>
        <div class="profile-actions">
          ${profile.selected ? '' : `<button class="primary-button" data-action="select-profile" data-id="${escapeHtml(profile.id)}">启用配置</button>`}
          <button class="danger-button" data-action="delete-profile" data-id="${escapeHtml(profile.id)}">删除</button>
        </div>
      </article>`).join('') : '<div class="empty-state"><div><strong>还没有订阅配置</strong><p>通过文件或订阅链接导入 Clash YAML/JSON 配置。</p><button class="primary-button" data-action="import">导入文件</button></div></div>'}</div>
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
    <div class="card-header"><div><h2>Mihomo 核心日志</h2><p class="meta">来自插件内置内核，不读取本地 Clash 客户端日志。</p></div><button class="secondary-button" data-action="refresh-logs">刷新日志</button></div>
    <div class="card-body"><div class="log-terminal">${state.coreLogs.length ? state.coreLogs.map((line) => `<div class="log-line">${escapeHtml(line)}</div>`).join('') : '暂无核心日志。'}</div></div>
  </section>
  <section class="card">
    <div class="card-header"><div><h2>界面操作日志</h2><p class="meta">当前 StepCode 仪表盘操作记录。</p></div></div>
    <div class="card-body"><div class="log-terminal">${state.logs.length ? state.logs.map((entry) => `<div class="log-line ${escapeHtml(entry.level)}"><span class="secondary">${escapeHtml(entry.time)}</span>  ${escapeHtml(entry.message)}</div>`).join('') : '暂无界面操作日志。'}</div></div>
  </section>`;
}

function renderTest() {
  const nodes = Object.entries(state.proxies).filter(([, proxy]) => !Array.isArray(proxy?.all)).map(([name]) => name);
  if (!state.testNode && nodes.length) state.testNode = nodes[0];
  return `<section class="test-grid">
    <article class="card"><div class="card-header"><div class="section-title">${icon('test')}<h2>节点延迟测试</h2></div></div><div class="card-body test-form">
      <label class="field-label">选择节点<select class="select" data-test-node-select>${nodes.map((name) => `<option value="${escapeHtml(name)}"${name === state.testNode ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('') || '<option>暂无节点</option>'}</select></label>
      <button class="primary-button" data-action="run-test"${nodes.length ? '' : ' disabled'}>开始测试</button>
      <div class="info-strip">测试通过内置 Mihomo 控制器发起一次 HTTPS 延迟探测，不输出节点凭据。</div>
    </div></article>
    <article class="card"><div class="card-header"><div><h2>测试结果</h2><p class="meta">最近一次节点延迟结果。</p></div></div><div class="card-body test-result">${state.testResult ? `<div><strong>${state.testResult.delay} ms</strong><p>${escapeHtml(state.testResult.node)}</p></div>` : '<div><strong>—</strong><p>选择节点后开始测试。</p></div>'}</div></article>
  </section>`;
}

function renderSettings() {
  const clash = state.status?.clash;
  const core = state.core;
  const profiles = state.status?.profiles;
  const storage = state.storage;
  const settings = state.settings;
  const pending = settings?.pendingCount ?? 0;
  const lastSyncedAt = settings?.operations?.map((operation) => operation.lastSyncedAt).filter(Boolean).sort().at(-1) || '';
  const rows = [
    ['界面入口', 'StepCode 内置浏览器', '已启用'],
    ['内置内核', core?.running ? `运行中 · ${escapeHtml(core.runtimeVersion || core.version)}` : '已停止', core?.running ? '运行中' : '已停止'],
    ['内核文件', escapeHtml(core?.binaryPath || '—'), core?.bundled ? '插件自带' : '官方下载'],
    ['核心控制器', clash?.controller?.allowed ? escapeHtml(clash.controller.endpoint) : escapeHtml(clash?.controller?.reason || '未配置'), clash?.reachable ? '已连接' : '未连接'],
    ['当前配置', escapeHtml(core?.activeProfileName || profiles?.profiles?.find((profile) => profile.selected)?.name || '未选择'), ''],
    ['本地数据目录', escapeHtml(storage?.dataDir || '—'), '仅本机'],
    ['独立配置', `${profiles?.profiles?.length ?? 0} 个 · 不与本地 Clash 共享`, '已隔离'],
    ['云端上传', '从未上传，导入内容只写入本机文件', '本地'],
    ['设置同步', pending ? `待同步 ${pending} 项` : '所有设置已同步', pending ? '待同步' : '已同步'],
    ['最近同步', escapeHtml(formatTime(lastSyncedAt)), ''],
    ['Step Code 代理', escapeHtml(state.status?.stepProxy?.effective?.endpoint || '未配置'), escapeHtml(state.status?.stepProxy?.effective?.source || '')],
    ['虚拟网卡模式', state.browserProxy?.virtualNicActive ? `仅内置浏览器 · ${escapeHtml(state.browserProxy.coreEndpoint)}` : '未开启', state.browserProxy?.virtualNicActive ? '浏览器' : '关闭'],
    ['本地界面', '127.0.0.1 · HttpOnly Cookie · 禁止跨域', '安全'],
  ];
  return `<section class="summary-grid">
    <div class="summary-card"><span>内置内核</span><strong>${core?.running ? '运行中' : '已停止'}</strong></div>
    <div class="summary-card"><span>核心版本</span><strong>${escapeHtml(core?.runtimeVersion || core?.version || '—')}</strong></div>
    <div class="summary-card"><span>独立配置</span><strong>${profiles?.profiles?.length ?? 0}</strong></div>
    <div class="summary-card"><span>待同步设置</span><strong>${pending}</strong></div>
  </section>
  <section class="card"><div class="card-header"><div><h2>内核、持久化与同步</h2><p class="meta">插件独立管理 Mihomo 内核和配置，不调用本地 Clash 客户端内核。</p></div><div class="profile-actions"><button class="${core?.running ? 'danger-button' : 'primary-button'}" data-action="${core?.running ? 'core-stop' : 'core-start'}">${core?.running ? '停止内核' : '启动内核'}</button>${pending ? '<button class="primary-button" data-action="sync">立即同步</button>' : ''}</div></div><div class="card-body settings-list">${rows.map(([label, value, badge]) => `<div class="setting-row"><div><strong>${label}</strong><span>${value}</span></div>${badge ? `<span class="badge ${['已连接', '安全', '已启用', '已隔离', '本地', '已同步', '运行中', '插件自带'].includes(badge) ? 'green' : badge === '待同步' ? 'yellow' : ''}">${badge}</span>` : ''}</div>`).join('')}</div></section>`;
}

function render() {
  title.textContent = viewTitles[state.view];
  document.querySelectorAll('.nav-item').forEach((button) => button.classList.toggle('active', button.dataset.view === state.view));
  document.querySelectorAll('[data-mode]').forEach((button) => button.classList.toggle('active', button.dataset.mode === activeMode()));
  const coreToggle = document.querySelector('#core-toggle-button');
  coreToggle.textContent = state.core?.running ? '停止内核' : '启动内核';
  coreToggle.className = state.core?.running ? 'danger-button' : 'secondary-button';
  document.querySelector('#refresh-button')?.classList.toggle('is-loading', state.loading);
  if (state.loading) {
    renderLoading();
    return;
  }
  if (state.view === 'home') content.innerHTML = renderHome();
  if (state.view === 'proxies') content.innerHTML = renderProxies();
  if (state.view === 'profiles') content.innerHTML = renderProfiles();
  if (state.view === 'connections') content.innerHTML = renderConnections();
  if (state.view === 'rules') content.innerHTML = renderRules();
  if (state.view === 'logs') content.innerHTML = renderLogs();
  if (state.view === 'test') content.innerHTML = renderTest();
  if (state.view === 'settings') content.innerHTML = renderSettings();
}

async function loadStatus() {
  state.status = await api('/api/status');
  state.core = state.status.core ?? null;
  state.profiles = state.status.profiles ?? { profiles: [], current: '' };
  state.imports = state.status.imports ?? [];
  state.storage = state.status.storage ?? null;
  state.browserProxy = state.status.browserProxy ?? null;
  state.settings = state.status.settings ?? { operations: [], pendingCount: 0 };
  state.sync = state.status.sync ?? null;
  const clash = state.status.clash;
  const status = document.querySelector('#core-status');
  status.textContent = state.core?.running ? '内置内核运行中' : '内置内核已停止';
  status.className = `status-pill ${state.core?.running ? 'good' : 'warn'}`;
  if (!state.core?.running) {
    setNotice('内置 Mihomo 内核尚未启动。请先导入并启用配置，然后点击“启动内核”。');
  } else if (!clash.reachable) {
    setNotice(`核心控制器未连接：${clash.controller.reason || '内核已启动，但控制器暂不可用。'}`);
  } else {
    setNotice('', true);
  }
}

async function loadProxies() {
  const result = await api('/api/proxies');
  state.proxies = result.data?.proxies ?? {};
  if (!state.currentGroup || !state.proxies[state.currentGroup]) state.currentGroup = pickDefaultGroup();
}

async function loadConnections() {
  const result = await api('/api/connections');
  state.connections = result.data?.connections ?? [];
}

async function loadRules() {
  const result = await api('/api/rules');
  state.rules = result.data?.rules ?? [];
}

async function loadCoreLogs() {
  const result = await api('/api/core/logs');
  state.coreLogs = result.logs ?? [];
}

async function loadTraffic() {
  if (state.trafficBusy) return;
  state.trafficBusy = true;
  try {
    const connections = await api('/api/connections');
    state.connections = Array.isArray(connections.data?.connections) ? connections.data.connections : [];
    state.trafficTotals = {
      upload: Number(connections.data?.uploadTotal ?? 0),
      download: Number(connections.data?.downloadTotal ?? 0),
    };
    state.memory = Number(connections.data?.memory ?? 0);
    const now = Date.now();
    if (state.lastTrafficTotals && state.lastTrafficAt) {
      const elapsed = Math.max(1, (now - state.lastTrafficAt) / 1000);
      state.trafficSpeeds = {
        upload: Math.max(0, (state.trafficTotals.upload - state.lastTrafficTotals.upload) / elapsed),
        download: Math.max(0, (state.trafficTotals.download - state.lastTrafficTotals.download) / elapsed),
      };
    }
    state.lastTrafficTotals = { ...state.trafficTotals };
    state.lastTrafficAt = now;
    state.traffic.push({ up: state.trafficSpeeds.upload, down: state.trafficSpeeds.download });
    state.traffic = state.traffic.slice(-120);
  } catch {
    state.connections = [];
    state.trafficTotals = { upload: 0, download: 0 };
    state.trafficSpeeds = { upload: 0, download: 0 };
    state.memory = 0;
  } finally {
    state.trafficBusy = false;
  }
}

function stopTrafficPolling() {
  if (state.trafficTimer) clearInterval(state.trafficTimer);
  state.trafficTimer = null;
}

function setMetric(name, value) {
  const element = document.querySelector(`[data-metric="${name}"]`);
  if (!element || element.textContent === value) return;
  element.textContent = value;
  animateElement(element, [
    { opacity: 0.35, transform: 'translateY(4px)' },
    { opacity: 1, transform: 'translateY(0)' },
  ], { duration: 360, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
}

function updateTrafficDom() {
  if (state.view !== 'home') return;
  const samples = state.traffic.length > 1 ? state.traffic : [{ up: 0, down: 0 }, { up: 0, down: 0 }];
  const max = Math.max(1, ...samples.flatMap((sample) => [sample.up, sample.down]));
  const point = (value, index) => `${(index / (samples.length - 1)) * 600},${116 - (value / max) * 104}`;
  const upPoints = samples.map((sample, index) => point(sample.up, index)).join(' ');
  const downPoints = samples.map((sample, index) => point(sample.down, index)).join(' ');
  document.querySelector('.chart-upload')?.setAttribute('points', upPoints);
  document.querySelector('.chart-download')?.setAttribute('points', downPoints);
  document.querySelector('.chart-area')?.setAttribute('points', `0,116 ${upPoints} 600,116`);
  setMetric('upload-speed', formatSpeed(state.trafficSpeeds.upload));
  setMetric('download-speed', formatSpeed(state.trafficSpeeds.download));
  setMetric('upload-total', formatBytes(state.trafficTotals.upload));
  setMetric('download-total', formatBytes(state.trafficTotals.download));
  setMetric('connections', String(state.connections.length));
  setMetric('memory', formatBytes(state.memory));
}

function startTrafficPolling() {
  stopTrafficPolling();
  if (state.view !== 'home') return;
  state.trafficTimer = setInterval(async () => {
    try {
      await loadTraffic();
      updateTrafficDom();
    } catch { /* keep the last successful snapshot */ }
  }, 2000);
}

async function loadView() {
  stopTrafficPolling();
  animateElement(content, [
    { opacity: 1, transform: 'translateY(0)' },
    { opacity: 0, transform: 'translateY(-6px)' },
  ], { duration: 120, easing: 'cubic-bezier(0.3, 0, 0.7, 1)' });
  state.loading = true;
  state.search = '';
  render();
  try {
    await loadStatus();
    if (state.view === 'home') {
      if (state.core?.running) await loadProxies();
      await loadTraffic();
    }
    if ((state.view === 'proxies' || state.view === 'test') && state.core?.running) await loadProxies();
    if (state.view === 'connections' && state.core?.running) await loadConnections();
    if (state.view === 'rules' && state.core?.running) await loadRules();
    if (state.view === 'logs') await loadCoreLogs();
    log(`已加载${viewTitles[state.view]}视图`);
  } catch (error) {
    setNotice(error.message, false);
    log(error.message, 'error');
  } finally {
    state.loading = false;
    render();
    animateViewIn();
    if (state.view === 'home') startTrafficPolling();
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
  if (!node) return;
  state.testing = true;
  try {
    notify(`正在测试 ${node}…`);
    const result = await api('/api/delay', { method: 'POST', body: JSON.stringify({ name: node }) });
    const delay = result.data?.delay;
    if (state.view === 'test') state.testResult = { node, delay: Number.isFinite(delay) ? delay : '—' };
    notify(`${node}：${Number.isFinite(delay) ? `${delay} ms` : '测试完成'}`);
    log(`${node} 延迟测试：${Number.isFinite(delay) ? `${delay} ms` : '完成'}`);
    await loadProxies();
    render();
  } catch (error) {
    notify(error.message, true);
    log(error.message, 'error');
  } finally {
    state.testing = false;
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
    document.querySelectorAll('.mode-switch button.active').forEach(pulseElement);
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

async function toggleCore() {
  try {
    const running = state.core?.running;
    notify(running ? '正在停止内置内核…' : '正在启动内置内核…');
    const result = await api(running ? '/api/core/stop' : '/api/core/start', { method: 'POST' });
    notify(result.message || (running ? '内核已停止' : '内核已启动'));
    log(result.message || (running ? '停止内置内核' : '启动内置内核'));
    await loadStatus();
    if (state.core?.running && (state.view === 'proxies' || state.view === 'home' || state.view === 'test')) await loadProxies();
    if (state.core?.running && state.view === 'home') await loadTraffic();
    render();
    pulseElement(document.querySelector('#core-status'));
    if (state.view === 'home') startTrafficPolling();
  } catch (error) {
    notify(error.message, true);
    log(error.message, 'error');
  }
}

async function toggleVirtualNic() {
  try {
    const enabled = state.browserProxy?.virtualNicActive !== true;
    notify(enabled ? '正在开启虚拟网卡模式…' : '正在关闭虚拟网卡模式…');
    const result = await api('/api/browser-proxy/virtual-nic', {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    });
    state.browserProxy = result.status ?? state.browserProxy;
    notify(result.message || (enabled ? '虚拟网卡模式已开启' : '虚拟网卡模式已关闭'));
    log(enabled ? '开启虚拟网卡模式（仅内置浏览器）' : '关闭虚拟网卡模式（仅内置浏览器）');
    if (result.restartRequired) setNotice('虚拟网卡配置已写入 Playwright MCP，请重启 StepCode 或新建会话使内置浏览器生效。');
    render();
  } catch (error) {
    notify(error.message, true);
    log(error.message, 'error');
  }
}

async function importProfileFromUrl() {
  const input = document.querySelector('#subscription-url');
  const url = input?.value?.trim();
  if (!url) {
    notify('请输入订阅链接', true);
    return;
  }
  try {
    notify('正在下载订阅配置…');
    const result = await api('/api/import-url', { method: 'POST', body: JSON.stringify({ url }) });
    notify(result.message || '订阅配置已导入');
    log('通过 URL 导入订阅配置');
    await loadStatus();
    render();
  } catch (error) {
    notify(error.message, true);
    log(error.message, 'error');
  }
}

async function selectProfile(id) {
  try {
    const result = await api('/api/profiles/select', { method: 'POST', body: JSON.stringify({ id }) });
    state.profiles = result;
    notify('配置已启用；若内核正在运行，请重启内核后生效');
    log('启用插件独立配置');
    render();
  } catch (error) {
    notify(error.message, true);
    log(error.message, 'error');
  }
}

async function deleteProfile(id) {
  try {
    const result = await api(`/api/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' });
    state.profiles = result;
    notify('配置已删除');
    log('删除插件独立配置');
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
  document.querySelector('.topbar-actions .mode-switch').addEventListener('click', (event) => {
    const button = event.target.closest('[data-mode]');
    if (button) changeMode(button.dataset.mode);
  });
  document.querySelector('#refresh-button').addEventListener('click', loadView);
  document.querySelector('#core-toggle-button').addEventListener('click', toggleCore);
  content.addEventListener('click', (event) => {
    const modeButton = event.target.closest('[data-mode]');
    if (modeButton) {
      changeMode(modeButton.dataset.mode);
      return;
    }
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
    const actionTarget = event.target.closest('[data-action]');
    const action = actionTarget?.dataset.action;
    if (action === 'import') fileInput.click();
    if (action === 'import-url') importProfileFromUrl();
    if (action === 'select-profile') selectProfile(actionTarget.dataset.id);
    if (action === 'delete-profile') deleteProfile(actionTarget.dataset.id);
    if (action === 'core-start' || action === 'core-stop') toggleCore();
    if (action === 'sync') syncSettings();
    if (action === 'toggle-virtual-nic') toggleVirtualNic();
    if (action === 'go-profiles') { state.view = 'profiles'; loadView(); }
    if (action === 'run-test') testDelay(state.testNode);
    if (action === 'refresh-connections') loadConnections().then(render).catch((error) => notify(error.message, true));
    if (action === 'refresh-logs') loadCoreLogs().then(render).catch((error) => notify(error.message, true));
  });
  content.addEventListener('change', (event) => {
    if (event.target.matches('[data-current-group-select]')) {
      state.currentGroup = event.target.value;
      loadProxies().then(render).catch((error) => notify(error.message, true));
    }
    if (event.target.matches('[data-current-node-select]')) {
      selectNode(state.currentGroup, event.target.value);
    }
    if (event.target.matches('[data-test-node-select]')) {
      state.testNode = event.target.value;
      state.testResult = null;
      render();
    }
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
      content.innerHTML = state.view === 'proxies' ? renderProxies() : renderRules();
      const next = document.getElementById(id);
      next?.focus();
      next?.setSelectionRange(selectionStart, selectionStart);
    }
  });
  fileInput.addEventListener('change', () => importProfile(fileInput.files?.[0]));
}

bindEvents();
loadView();
