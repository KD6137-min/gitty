import { scrollGeometry } from './scroll-geometry.mjs';
import { pickedCommit, pagePath, refTickPath, traceGeometry } from './cherry-pick.mjs';
import { initPlatform, mountHeader, applyTheme, paintMode, bindNativeResize } from './ui-shell.mjs';
import { ancestry, membership, compareBranch, branchSummary, planContinuations, sharedMarkers } from './graph-state.mjs';
// Gitty 前端：分支雷达（横 / 竖两种方向）
// 布局把「时间轴」和「车道轴」抽象成两个方向：
//   横向：时间 = x（最新在右），车道 = y（自上而下）
//   竖向：时间 = y（最新在上），车道 = x（自左而右）
// 点线语言：
//   本地提交 = 实心彩色小圆点；远端提交 = 空心圆环（环内镂空，线不穿环）
//   共有提交 = 大圆套小点；tag = 指向提交的三角 + 标签名

const $ = (sel) => document.querySelector(sel);
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const S = (v) => Number(v).toFixed(1);

mountHeader();
const params = new URLSearchParams(location.search);
const embedded = params.get('embedded') === '1' && window.parent !== window;
const pane = embedded && params.get('pane') === 'right' ? 'right' : 'left';
const isTauri = initPlatform(embedded);
// Tauri 内置资源来源需要显式指向本地 Node 服务；浏览器里用同源
const invoke = window.__TAURI__?.core?.invoke || window.__TAURI_INTERNALS__?.invoke;
const connection = embedded ? await new Promise(resolveConnection => {
  const timeout = setTimeout(() => resolveConnection({ error: 'Pane connection timed out' }), 10000);
  const receive = event => {
    if (event.source !== window.parent || event.data?.type !== 'gitty-pane-connection') return;
    const candidate = event.data.connection;
    if (!candidate || new URL(candidate.url).origin !== location.origin) return;
    clearTimeout(timeout);window.removeEventListener('message', receive);resolveConnection(candidate);
  };
  window.addEventListener('message', receive);
  window.parent.postMessage({ type: 'gitty-pane-ready', pane }, '*');
}) : isTauri
  ? await invoke('get_server_connection').catch(error => ({ error: String(error) }))
  : { url: '', token: '' };
const API = connection.url || '';
function apiFetch(url, options = {}) {
  if (connection.error) return Promise.reject(new Error(`本地服务启动失败：${connection.error}`));
  const target = new URL(url, API || location.origin);
  if (target.pathname.startsWith('/api/')) target.searchParams.set('pane', pane);
  return fetch(target, { ...options, signal: options.signal || AbortSignal.timeout(30000),
    headers: { ...options.headers, ...(connection.token ? { 'X-Gitty-Token': connection.token } : {}) } }).then(response => {
      if (!response.ok) throw new Error(`本地服务请求失败（HTTP ${response.status}）`);
      return response;
    });
}

const qsOrient = embedded ? 'h' : new URLSearchParams(location.search).get('orient');
let orientation = qsOrient === 'v' || qsOrient === 'h'
  ? qsOrient
  : (localStorage.getItem('gitty-orient') === 'v' ? 'v' : 'h');
document.documentElement.dataset.orient = orientation;
const isH = () => orientation === 'h';
// 隐藏已删除分支：Linux 桌面端默认开启，由顶部系统托盘菜单切换；其它平台保持完整历史
let foldMerged = isTauri
  || new URLSearchParams(location.search).get('fold') === '1';
const qsMode = new URLSearchParams(location.search).get('mode');
if (qsMode === 'remote' || qsMode === 'local') document.documentElement.dataset.mode = qsMode;

// —— 布局常量（像素，与 viewBox 1:1）——
const MARGIN_TIME = 30;    // 时间轴两端留白（横：左右；竖：上下底）
const MARGIN_LANE = 44;    // 车道轴两端留白（横：上下；竖：左右）；给 tag 标签留出上方空间
const TAIL_H = 240;        // 横版右侧名字预留
const TAIL_TOP = 150;      // 竖版顶部（旋转名字）预留
const TAIL_BOTTOM = 60;    // 竖版底部预留
const ROW_MIN = 24, ROW_MAX = 60;   // 横版行高
const COL_MIN = 28, COL_MAX = 80;   // 竖版列宽
const TIME_MIN = 44, TIME_MAX = 130; // 时间轴间距
const PAD_NEWER_H = 240, PAD_OLDER_H = 140;  // 横版装箱预留（右/左）
const PAD_NEWER_V = 150, PAD_OLDER_V = 60;   // 竖版装箱预留（上/下）
// 与 style.css 的 --font-mono 保持一致，画布量字和实际渲染才不会偏差
const MONO = "'JetBrains Mono', 'JetBrainsMono Nerd Font', 'JetBrainsMonoNL Nerd Font', ui-monospace, 'Cascadia Mono', Consolas, 'Microsoft YaHei UI', 'Microsoft YaHei', 'PingFang SC', 'Noto Sans SC', monospace";
const THEMES = {
  default: {
    colors: [
      '#EDE9DE', '#FF6B55', '#6D9BFF', '#F5C542', '#B98CFF',
      '#4FD1B0', '#FF9F43', '#7BD389', '#FF8FB1', '#64D8E0',
      '#9B5DE5', '#FEE440', '#00BBF9', '#E76F51', '#00F5D4',
      '#F15BB5', '#2A9D8F', '#E9C46A', '#A06CD5', '#D4A373',
    ],
    chipFont: `600 19px ${MONO}`,
    chipCountFont: `500 14px ${MONO}`,
    ghostFont: `500 15px ${MONO}`,
    nodeStroke: true,
    nodeRadius: 3.4,
    panelColor: false,
    tagFill: 'var(--ink)',
    tagColor: '#EDE9DE',
    coneColor: '#EDE9DE',
  },
  bauhaus: {
    colors: [
      '#141414', '#D7261E', '#0B4FBD', '#8A6A00', '#1F7A4D',
      '#C2185B', '#5E35B1', '#00695C', '#E65100', '#4E342E',
      '#283593', '#827717', '#00838F', '#AD1457', '#6D4C41',
      '#2E7D32', '#4527A0', '#B71C1C', '#006064', '#3E2723',
    ],
    chipFont: "600 19px 'URW Gothic', 'Futura', 'Avenir Next', 'Century Gothic', 'Jost', 'DejaVu Sans', system-ui, sans-serif",
    chipCountFont: "500 13px 'DejaVu Sans Mono', 'Cascadia Mono', Consolas, ui-monospace, monospace",
    ghostFont: "500 14px 'DejaVu Sans Mono', 'Cascadia Mono', Consolas, ui-monospace, monospace",
    nodeStroke: false,
    nodeRadius: 3.8,
    panelColor: true,
    tagFill: 'var(--yellow)',
    tagColor: '#141414',
    coneColor: '#141414',
  },
};
const currentThemeName = () => (document.documentElement.dataset.style === 'bauhaus' ? 'bauhaus' : 'default');
const currentTheme = () => THEMES[currentThemeName()];
const colorAt = (i) => {
  const colors = currentTheme().colors;
  return i < colors.length ? colors[i] : `hsl(${Math.round((i * 137.508) % 360)}, 68%, 70%)`;
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
let measureCtx;
function textPx(text, font) {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  if (!measureCtx) return String(text).length * 10;
  measureCtx.font = font;
  return measureCtx.measureText(String(text)).width;
}
// 横版名字画在尖端右侧，需要按最长名字预留尾部空间；
// 否则最右侧的名字会被 SVG 边缘裁掉，滚动到尽头也看不到。
function chipTailPx(locals, remotes, current) {
  let need = 0;
  const theme = currentTheme();
  const add = (width, isCurrent) => {
    need = Math.max(need, 22 + width + (isCurrent ? 27 : 0) + 8);
  };
  const localGroups = new Map();
  for (const r of locals) {
    const names = localGroups.get(r.hash) || [];
    names.push(r.name);
    localGroups.set(r.hash, names);
  }
  for (const names of localGroups.values()) {
    const [first, ...rest] = names;
    let width = textPx(first, theme.chipFont);
    if (rest.length) width += 7 + textPx('· ' + rest.join(' · '), theme.chipCountFont);
    add(width, names.includes(current));
  }
  const localNames = new Set(locals.map((r) => r.name));
  const ghostNames = new Set(remotes
    .filter((r) => !localNames.has(r.name.replace(/^[^/]+\//, '')))
    .map((r) => r.name));
  const remoteGroups = new Map();
  for (const r of remotes) {
    if (ghostNames.has(r.name)) continue;
    const names = remoteGroups.get(r.hash) || [];
    names.push(r.name);
    remoteGroups.set(r.hash, names);
  }
  for (const names of remoteGroups.values()) {
    const [first, ...rest] = names;
    let width = textPx(first, theme.chipFont);
    if (rest.length) width += 7 + textPx('· ' + rest.join(' · '), theme.chipCountFont);
    add(width, false);
  }
  for (const r of remotes) {
    if (ghostNames.has(r.name)) add(textPx(r.name, theme.ghostFont), false);
  }
  return need;
}
const chainColors = new Map();
const seen = new Set();
let focusChain = null;
let firstLoad = true;
const dim = (chain) => (focusChain && chain !== focusChain ? ' dim' : '');

function topoSort(commits) {
  const inWin = new Set(commits.map((c) => c.hash));
  const indeg = new Map();
  for (const c of commits) indeg.set(c.hash, 0);
  for (const c of commits) for (const p of c.parents) if (inWin.has(p)) indeg.set(p, indeg.get(p) + 1);
  const used = new Set();
  const out = [];
  while (out.length < commits.length) {
    let pick = -1;
    for (let i = 0; i < commits.length; i++) {
      if (!used.has(commits[i].hash) && indeg.get(commits[i].hash) === 0) { pick = i; break; }
    }
    if (pick === -1) break;
    const c = commits[pick];
    used.add(c.hash);
    out.push(c);
    for (const p of c.parents) if (inWin.has(p)) indeg.set(p, indeg.get(p) - 1);
  }
  for (const c of commits) if (!used.has(c.hash)) out.push(c);
  return out;
}

// —— 分叉 / 汇入的通用几何（在最终坐标里构建）——
function branchPath(p, c) {
  const h = isH();
  const laneDelta = h ? c.y - p.y : c.x - p.x;
  const timeDelta = h ? c.x - p.x : c.y - p.y;
  const ls = Math.sign(laneDelta) || 1;
  const ts = Math.sign(timeDelta) || 1;
  const rr = Math.min(12, Math.abs(laneDelta) * 0.45, Math.abs(timeDelta) * 0.45);
  const a = h ? { x: p.x, y: c.y } : { x: c.x, y: p.y };
  const pre = h ? { x: a.x, y: a.y - ls * rr } : { x: a.x - ls * rr, y: a.y };
  const post = h ? { x: a.x + ts * rr, y: a.y } : { x: a.x, y: a.y + ts * rr };
  return `M ${S(p.x)} ${S(p.y)} L ${S(pre.x)} ${S(pre.y)} Q ${S(a.x)} ${S(a.y)} ${S(post.x)} ${S(post.y)} L ${S(c.x)} ${S(c.y)}`;
}

function mergePath(p, c, blocker = null) {
  const h = isH();
  const timeDelta = h ? c.x - p.x : c.y - p.y;
  const laneDelta = h ? c.y - p.y : c.x - p.x;
  const ts = Math.sign(timeDelta) || 1;
  // blocker：同一车道上挡在父子之间的最近节点。此时提前拐弯，避免斜线贴着
  // 那个节点，让人误以为边是从它连出来的。
  const natural = Math.max(22, Math.min(Math.abs(timeDelta) * 0.5, Math.abs(laneDelta) * 0.9));
  const run = blocker == null
    ? natural
    : Math.min(natural, Math.max(8, Math.abs(blocker - (h ? p.x : p.y)) * 0.22));
  const rr = Math.min(10, run * 0.55);
  const a = h ? { x: p.x + ts * run, y: p.y } : { x: p.x, y: p.y + ts * run };
  const pre = h ? { x: a.x - ts * rr, y: a.y } : { x: a.x, y: a.y - ts * rr };
  const dx = c.x - a.x, dy = c.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const e = { x: a.x + (dx / len) * rr, y: a.y + (dy / len) * rr };
  return `M ${S(p.x)} ${S(p.y)} L ${S(pre.x)} ${S(pre.y)} Q ${S(a.x)} ${S(a.y)} ${S(e.x)} ${S(e.y)} L ${S(c.x)} ${S(c.y)}`;
}

function layout(data, viewportW, viewportH, foldMerged = false) {
  const h = isH();
  let commits = topoSort(data.commits);
  let byHash = new Map(commits.map((c) => [c.hash, c]));
  let inWin = new Set(commits.map((c) => c.hash));
  let childrenOf = new Map();
  for (const c of commits) for (const p of c.parents) if (inWin.has(p)) {
    const list = childrenOf.get(p) || []; list.push(c); childrenOf.set(p, list);
  }
  const current = (data.refs.find((r) => r.current) || {}).name || '';
  const tipTime = (r) => (byHash.get(r.hash) ? byHash.get(r.hash).time : 0);
  const claimRank = (n) => (n === 'main' || n === 'master' ? 0 : n === 'dev' || n === 'develop' ? 1 : 2);
  const locals = data.refs.filter((r) => r.kind === 'local')
    .sort((a, b) => claimRank(a.name) - claimRank(b.name) || tipTime(a) - tipTime(b) || a.name.localeCompare(b.name));
  const remotes = data.refs.filter((r) => r.kind === 'remote' && !/\/HEAD$/.test(r.name))
    .sort((a, b) => a.name.localeCompare(b.name));
  const tailH = h ? Math.max(TAIL_H, Math.ceil(chipTailPx(locals, remotes, current))) : TAIL_H;

  const localReach = membership(commits, data.refs, 'local');
  const remoteReach = membership(commits, data.refs, 'remote');
  const continuation = planContinuations(commits, data.refs);

  // 链认领
  const chainOf = new Map();
  const chainById = new Map();
  const chains = [];
  const freshChain = (id, name, kind) => {
    if (!chainColors.has(id)) chainColors.set(id, colorAt(chainColors.size));
    const ch = { id, name, kind, color: chainColors.get(id), commits: [] };
    chainById.set(id, ch); chains.push(ch);
    return ch;
  };
  const claim = (tip, id, ch) => {
    let cur = tip, guard = 0;
    while (cur && inWin.has(cur) && !chainOf.has(cur) && guard++ < 4000) {
      chainOf.set(cur, id);
      if (ch) ch.commits.push(cur);
      cur = byHash.get(cur).parents[0];
    }
  };
  for (const head of locals) if (!chainOf.has(head.hash)) {
    const ch = freshChain('h:' + head.name, head.name, 'local');
    claim(head.hash, ch.id, ch);
  }
  // Extend the actual local lane through a real path to its upstream. Shared
  // remote-only nodes are assigned once, before unrelated remote chains claim them.
  for (const [hash, localTip] of continuation.owners) {
    if (chainOf.has(hash)) continue;
    const id = chainOf.get(localTip), chain = chainById.get(id);
    if (chain) { chainOf.set(hash, id); chain.commits.push(hash); }
  }
  const remoteHasLocal = (r) => locals.some((l) => l.upstream === r.name || l.name === r.name.replace(/^[^/]+\//, ''));
  const remotesLocal = remotes.filter(remoteHasLocal).sort((a, b) => tipTime(a) - tipTime(b));
  const remotesGhost = remotes.filter((r) => !remoteHasLocal(r)).sort((a, b) => tipTime(a) - tipTime(b));
  for (const head of remotesLocal) {
    if (chainOf.has(head.hash) || localReach.has(head.hash)) continue;
    // Diverged or truncated histories get a separate real lane, not a projected
    // continuation on top of the local branch.
    const chain = freshChain('h:' + head.name, head.name, 'remote');
    claim(head.hash, chain.id, chain);
  }
  for (const head of remotesGhost) {
    if (chainOf.has(head.hash) || localReach.has(head.hash)) continue;
    const ch = freshChain('h:' + head.name, head.name, 'ghost');
    let cur = head.hash;
    while (cur && inWin.has(cur) && !chainOf.has(cur) && !localReach.has(cur)) {
      chainOf.set(cur, ch.id); ch.commits.push(cur); cur = byHash.get(cur).parents[0];
    }
  }
  for (const c of commits) {
    if (chainOf.has(c.hash)) continue;
    const kids = childrenOf.get(c.hash) || [];
    const fp = kids.find((k) => byHash.get(k.hash).parents[0] === c.hash && chainOf.has(k.hash)
      && (!localReach.has(c.hash) || chainById.get(chainOf.get(k.hash))?.kind === 'local'));
    if (fp) {
      const id = chainOf.get(fp.hash);
      const ch = chainById.get(id);
      if (ch) { chainOf.set(c.hash, id); ch.commits.push(c.hash); }
      else { const nc = freshChain('c:' + c.hash, '', 'local'); chainOf.set(c.hash, nc.id); nc.commits.push(c.hash); }
    } else {
      const ch = freshChain('c:' + c.hash, '', 'local');
      chainOf.set(c.hash, ch.id); ch.commits.push(c.hash);
    }
  }
  const chainColorOf = (hash) => { const ch = chainById.get(chainOf.get(hash)); return ch ? ch.color : currentTheme().colors[0]; };
  const chainKindOf = (hash) => { const ch = chainById.get(chainOf.get(hash)); return ch ? ch.kind : 'local'; };
  const picks = new Map(commits.filter(pickedCommit).map(c => [c.hash, {
    ...c.cherryPick,
    color: byHash.has(c.cherryPick.source) ? chainColorOf(c.cherryPick.source) : 'var(--muted)',
  }]));

  // 隐藏已删除分支：只保留仍有当前 ref 的链；无名历史侧链视为分支已删除。
  // 已合并但仍有 ref 的分支会保留；只影响绘制，不影响 Git 数据。
  if (foldMerged) {
    const keep = (commit) => {
      const ch = chainById.get(chainOf.get(commit.hash));
      // 有 ref 的链，或能从本地 ref 走到的提交（如被 merge 进来的远端历史）都保留
      return !!(ch && ch.name) || localReach.has(commit.hash) || remoteReach.has(commit.hash);
    };
    commits = commits.filter(keep);
    byHash = new Map(commits.map((c) => [c.hash, c]));
    inWin = new Set(commits.map((c) => c.hash));
    childrenOf = new Map();
    for (const c of commits) for (const p of c.parents) if (inWin.has(p)) {
      const list = childrenOf.get(p) || []; list.push(c); childrenOf.set(p, list);
    }
    for (const ch of chains) ch.commits = ch.commits.filter((hash) => byHash.has(hash));
  }

  // —— 时间轴 ——
  const n = commits.length;
  const timeAvail = h
    ? Math.max(viewportW - MARGIN_TIME * 2 - tailH, 80)
    : Math.max(viewportH - TAIL_TOP - TAIL_BOTTOM, 80);
  const spacing = n <= 1 ? 0 : clamp(timeAvail / (n - 1), TIME_MIN, TIME_MAX);
  const timeLen = MARGIN_TIME * 2 + Math.max(0, n - 1) * spacing + (h ? tailH : TAIL_TOP + TAIL_BOTTOM);
  // 时间坐标：横版最新在右；竖版最新在上
  const timeOf = new Map(commits.map((c, i) => [c.hash, h
    ? MARGIN_TIME + (n - 1 - i) * spacing
    : TAIL_TOP + i * spacing]));
  const xShift = h ? Math.max(0, viewportW - timeLen) : 0;
  if (h && xShift) for (const [k, v] of timeOf) timeOf.set(k, v + xShift);

  const chainFrom = (tipHash) => {
    const arr = []; let cur = tipHash, guard = 0;
    while (cur && inWin.has(cur) && guard++ < 4000) { arr.push(cur); cur = byHash.get(cur).parents[0]; }
    return arr;
  };

  // 每条本地分支在时间轴上实际占据的范围（含影子分歧段），用于装箱
  const shadowExtent = new Map();
  for (const head of locals) {
    const id = chainOf.get(head.hash);
    if (!id || !chainById.has(id)) continue;
    const up = data.refs.find((r) => r.kind === 'remote' && r.name === head.upstream);
    if (!up || !inWin.has(up.hash)) continue;
    // A genuine forward continuation is already reserved by its assigned nodes.
    // The first-parent shadow would follow an unrelated side of a merge and
    // reserve a huge, misleading span of this lane.
    if (continuation.tracks.some(t => t.head === head && t.upstream === up)) continue;
    const uChain = chainFrom(up.hash);
    const lSet = new Set(chainFrom(head.hash));
    const bi = uChain.findIndex((x) => lSet.has(x));
    const seg = uChain.slice(0, bi === -1 ? uChain.length : bi + 1);
    let lo = Infinity, hi = -Infinity;
    for (const x of seg) { const t = timeOf.get(x); if (t < lo) lo = t; if (t > hi) hi = t; }
    if (lo > hi) continue;
    const prev = shadowExtent.get(id);
    shadowExtent.set(id, prev ? [Math.min(prev[0], lo), Math.max(prev[1], hi)] : [lo, hi]);
  }

  // —— 车道装箱（沿时间轴不重叠的链共享一条车道）——
  const padNewer = h ? PAD_NEWER_H : PAD_NEWER_V;
  const padOlder = h ? PAD_OLDER_H : PAD_OLDER_V;
  const chainT = new Map();
  for (const ch of chains) {
    if (!ch.commits.length) continue;
    let lo = Infinity, hi = -Infinity;
    for (const x of ch.commits) { const t = timeOf.get(x); if (t < lo) lo = t; if (t > hi) hi = t; }
    const ext = shadowExtent.get(ch.id);
    if (ext) { lo = Math.min(lo, ext[0]); hi = Math.max(hi, ext[1]); }
    chainT.set(ch.id, { lo, hi });
  }
  const rankOf = (ch) => {
    if (ch.name === 'main' || ch.name === 'master') return 0;
    if (ch.name === 'dev' || ch.name === 'develop') return 1;
    return ch.kind === 'ghost' ? 3 : 2;
  };
  const order = chains.filter((ch) => ch.commits.length)
    .sort((a, b) => rankOf(a) - rankOf(b) || chainT.get(a.id).lo - chainT.get(b.id).lo);
  // A merge's distinct parent chains must never reuse its destination lane,
  // even when their time ranges do not overlap. Otherwise a second-parent
  // merge looks like an ordinary straight continuation (PaperCraft: 8296 -> a0dd).
  const mergeConflicts = new Map();
  for (const c of commits) {
    if (c.parents.length < 2) continue;
    const ids = [...new Set([c.hash, ...c.parents.filter(p => inWin.has(p))].map(hash => chainOf.get(hash)).filter(Boolean))];
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      for (const [a, b] of [[ids[i], ids[j]], [ids[j], ids[i]]]) {
        if (!mergeConflicts.has(a)) mergeConflicts.set(a, new Set());
        mergeConflicts.get(a).add(b);
      }
    }
  }
  const laneRanges = [];
  const laneOfChain = new Map();
  const exclusiveLanes = new Set();
  for (const ch of order) {
    const { lo, hi } = chainT.get(ch.id);
    const newer = h ? hi : lo;
    const older = h ? lo : hi;
    const loEdge = h ? older - padOlder : newer - padNewer;
    const hiEdge = h ? newer + padNewer : older + padOlder;
    const exclusive = ['main', 'master', 'dev', 'develop'].includes(ch.name);
    let lane = 0;
    while (true) {
      const overlap = laneRanges[lane] && laneRanges[lane].some(([a, b]) => loEdge < b && hiEdge > a);
      const blocked = (!exclusive && exclusiveLanes.has(lane))
        || [...(mergeConflicts.get(ch.id) || [])].some(id => laneOfChain.get(id) === lane);
      if (!overlap && !blocked) break;
      lane++;
    }
    (laneRanges[lane] ||= []).push([loEdge, hiEdge]);
    if (exclusive) exclusiveLanes.add(lane);
    laneOfChain.set(ch.id, lane);
  }
  const lanes = laneRanges.length;

  // 横版名字定位：同一条车道上最靠“新”的提交时间。名字画在尖端右侧，
  // 若该位置右侧还有同车道的线（例如分支已合进 dev、尖端停在 dev 的历史中间），
  // 名字就会压在线上一整段，需要抬到线上方。
  const laneMaxT = new Array(lanes).fill(-Infinity);
  const laneMinT = new Array(lanes).fill(Infinity);
  const chainMaxT = new Map();
  for (const ch of chains) {
    const lane = laneOfChain.get(ch.id);
    let mx = -Infinity;
    for (const x of ch.commits) {
      const t = timeOf.get(x);
      mx = Math.max(mx, t);
      if (lane === undefined) continue;
      laneMaxT[lane] = Math.max(laneMaxT[lane], t);
      laneMinT[lane] = Math.min(laneMinT[lane], t);
    }
    if (ch.commits.length) chainMaxT.set(ch.id, mx);
  }
  // —— 车道轴位置 ——
  const laneAvail = h ? Math.max(viewportH - MARGIN_LANE * 2, 24) : Math.max(viewportW - MARGIN_LANE * 2, 24);
  const laneSize = lanes > 1
    ? clamp(laneAvail / (lanes - 1), h ? ROW_MIN : COL_MIN, h ? ROW_MAX : COL_MAX)
    : 0;
  const laneLen = Math.max(0, lanes - 1) * laneSize;
  const laneOffset = MARGIN_LANE + Math.max(0, (laneAvail - laneLen) / 2);
  const lanePos = (i) => laneOffset + i * laneSize;
  const laneOf = new Map();
  for (const ch of chains) {
    const lane = laneOfChain.get(ch.id);
    if (lane === undefined) continue;
    for (const x of ch.commits) laneOf.set(x, lane);
  }

  // 每一车道上的节点时间，用于汇入边避让同车道节点
  const tsByLane = new Map();
  for (const c of commits) {
    const lane = laneOf.get(c.hash);
    if (lane === undefined || chainKindOf(c.hash) === 'ghost') continue;
    const arr = tsByLane.get(lane) || []; arr.push(timeOf.get(c.hash)); tsByLane.set(lane, arr);
  }
  for (const arr of tsByLane.values()) arr.sort((a, b) => a - b);
  const blockerOnLane = (lane, pt, ct) => {
    const arr = tsByLane.get(lane) || [];
    if (ct > pt) return arr.find((t) => t > pt + 5 && t < ct - 5) ?? null;
    if (ct < pt) return [...arr].reverse().find((t) => t < pt - 5 && t > ct + 5) ?? null;
    return null;
  };

  // —— 坐标映射 ——
  const svgW = h ? Math.max(viewportW, timeLen) : Math.max(viewportW, MARGIN_LANE * 2 + laneLen);
  const svgH = h ? Math.max(viewportH, MARGIN_LANE * 2 + laneLen) : Math.max(viewportH, timeLen);
  const pt = (hash, fallbackLane) => {
    const t = timeOf.get(hash) ?? 0;
    const lane = laneOf.has(hash) ? laneOf.get(hash) : fallbackLane;
    const l = lanePos(lane);
    return h ? { x: t, y: l } : { x: l, y: t };
  };

  // —— 边 ——
  const edges = [];
  for (const c of commits) {
    const lane = laneOf.get(c.hash);
    if (lane === undefined || !localReach.has(c.hash)) continue;
    const chainId = chainOf.get(c.hash);
    const color = chainColorOf(c.hash);
    const cp = pt(c.hash);
    c.parents.forEach((p, idx) => {
      if (!inWin.has(p)) {
        if (idx === 0) {
          const older = h ? { x: cp.x - 18, y: cp.y } : { x: cp.x, y: cp.y + 18 };
          const near = h ? { x: cp.x - 5, y: cp.y } : { x: cp.x, y: cp.y + 5 };
          edges.push({ kind: 'stub', from: c.hash, parent: p, merge: c.parents.length > 1, parentIndex: idx, chain: chainId, cx: timeOf.get(c.hash), x1: older.x, y1: older.y, x2: near.x, y2: near.y, color });
        }
        return;
      }
      const pLane = laneOf.get(p);
      if (pLane === undefined || chainKindOf(p) === 'ghost') return;
      const pp = pt(p);
      const pChain = chainOf.get(p);
      if (pLane === lane) {
        edges.push({ kind: 'line', from: c.hash, parent: p, merge: c.parents.length > 1, parentIndex: idx, chain: chainId, pChain, cx: timeOf.get(c.hash), pX: pp.x, pY: pp.y, x1: pp.x, y1: pp.y, x2: cp.x, y2: cp.y, color: idx === 0 ? color : chainColorOf(p) });
        return;
      }
      if (idx === 0 && c.parents.length === 1) {
        edges.push({ kind: 'path', from: c.hash, parent: p, merge: c.parents.length > 1, parentIndex: idx, chain: chainId, pChain, cx: timeOf.get(c.hash), pX: pp.x, pY: pp.y, d: branchPath(pp, cp), color });
      } else {
        // 汇入线从父提交所在车道出发；若同车道紧挨着另一个提交，提前拐弯，避免斜线贴着它
        const blocker = blockerOnLane(pLane, timeOf.get(p), timeOf.get(c.hash));
        edges.push({ kind: 'path', from: c.hash, parent: p, merge: c.parents.length > 1, parentIndex: idx, chain: chainId, pChain, cx: timeOf.get(c.hash), pX: pp.x, pY: pp.y, d: mergePath(pp, cp, blocker), color: chainColorOf(p) });
      }
    });
  }

  // Full-history membership was computed before optional visual filtering.
  const remoteExtraEdges = [];

  // —— 节点 ——
  const nodes = commits
    .filter((c) => laneOf.has(c.hash) && localReach.has(c.hash))
    .map((c) => {
      const p = pt(c.hash);
      return {
        hash: c.hash, x: p.x, y: p.y, t: timeOf.get(c.hash),
        color: chainColorOf(c.hash), chain: chainOf.get(c.hash),
        subject: c.subject, time: c.time, parents: c.parents, merge: c.parents.length > 1,
        pick: picks.get(c.hash),
        head: c.hash === (data.refs.find((r) => r.current) || {}).hash,
        isNew: !seen.has(c.hash),
      };
    });
  for (const nd of nodes) seen.add(nd.hash);

  // —— 远端链 / 圆环 ——
  const ringMap = new Map();
  const addRing = (hash, fallbackLane, fallbackColor, local, owner) => {
    if (ringMap.has(hash)) return;
    const lane = laneOf.has(hash) ? laneOf.get(hash) : fallbackLane;
    const p = pt(hash, lane);
    const isNew = !seen.has(hash);
    ringMap.set(hash, {
      hash, lane, x: p.x, y: p.y, t: timeOf.get(hash),
      color: laneOf.has(hash) ? chainColorOf(hash) : fallbackColor,
      local: localReach.has(hash), merge: byHash.get(hash).parents.length > 1,
        pick: picks.get(hash),
      chain: laneOf.has(hash) ? chainOf.get(hash) : owner, isNew,
    });
    seen.add(hash);
  };

  const stats = [];
  const remoteChains = [];
  for (const head of locals) {
    const up = data.refs.find((r) => r.kind === 'remote' && r.name === head.upstream);
    const headLane = laneOf.get(head.hash);
    const counts = compareBranch(head, up, byHash);
    const base = { head, upstream: up ? up.name : '', ...counts, hasUpstream: !!up, inWindow: false };
    if (!up || headLane === undefined || !inWin.has(up.hash)) { stats.push(base); continue; }
    const uChain = chainFrom(up.hash);
    const lChain = chainFrom(head.hash);
    const uSet = ancestry([up.hash], byHash).hashes, lSet = ancestry([head.hash], byHash).hashes;
    const { ahead, behind } = counts;
    const upT = timeOf.get(up.hash);
    stats.push({ ...base, inWindow: true, upT });
    const remoteOnly = uChain.filter(x => !lSet.has(x));
    const localOnly = lChain.filter(x => !uSet.has(x));
    let divOlder = null;
    for (const x of [...remoteOnly, ...localOnly]) {
      const t = timeOf.get(x);
      if (divOlder === null) divOlder = t;
      else divOlder = h ? Math.min(divOlder, t) : Math.max(divOlder, t);
    }
    const localT = timeOf.get(head.hash);
    const newerT = h ? Math.max(upT, localT) : Math.min(upT, localT);
    for (const x of uChain) addRing(x, headLane, chainColorOf(head.hash), true, chainOf.get(head.hash));
    // Divergence panels describe ranges only; they must not generate edges.
    remoteChains.push({
      kind: 'shadow', lane: headLane, color: chainColorOf(head.hash), chain: chainOf.get(head.hash),
      ahead, behind, divOlder, newerT,
      txT: upT, lxT: localT, tipT: upT,
    });
  }
  const ghostChains = [];
  for (const ch of chains) {
    if (ch.kind !== 'ghost' || !ch.commits.length) continue;
    const lane = laneOfChain.get(ch.id);
    if (lane === undefined) continue;
    // Select the actual remote tip in either orientation.
    let tipHash = ch.commits[0];
    for (const x of ch.commits) {
      const t = timeOf.get(x);
      if (h ? t > timeOf.get(tipHash) : t < timeOf.get(tipHash)) tipHash = x;
    }
    for (const x of ch.commits) addRing(x, lane, ch.color, false, ch.id);
    const pts = ch.commits.map((x) => pt(x, lane));
    const tipP = pt(tipHash, lane);
    ghostChains.push({ name: ch.name, color: ch.color, chain: ch.id, tipHash, tipX: tipP.x, tipY: tipP.y, tipT: timeOf.get(tipHash) });
    remoteChains.push({
      kind: 'ghostLane', lane, color: ch.color, chain: ch.id,
      ahead: 0, behind: 0, divOlder: h ? Math.min(...pts.map((p) => p.x)) : Math.max(...pts.map((p) => p.y)),
      newerT: h ? Math.max(...pts.map((p) => p.x)) : Math.min(...pts.map((p) => p.y)),
      txT: timeOf.get(tipHash), lxT: timeOf.get(tipHash), tipT: timeOf.get(tipHash),
    });
  }

  // A ring means reachable from ANY remote ref, including second/octopus
  // parents and branches without an upstream. First-parent is only geometry.
  for (const c of commits) {
    const lane = laneOf.get(c.hash);
    if (!remoteReach.has(c.hash) || lane === undefined) continue;
    addRing(c.hash, lane, chainColorOf(c.hash), localReach.has(c.hash), chainOf.get(c.hash));
  }

  // A commit has ONE rendered position, regardless of how many remotes reach it.
  // Drawing a first-parent chain on each local lane creates imaginary junctions
  // at projected coordinates. Connect real parent/child nodes instead.
  for (const ref of remotes) {
    const counterpart = locals.find(l => l.upstream === ref.name)
      || locals.find(l => l.name === ref.name.replace(/^[^/]+\//, ''));
    const hashes = chainFrom(ref.hash);
    const fallback = laneOf.get(ref.hash) ?? laneOf.get(counterpart?.hash)
      ?? hashes.map(hash => laneOf.get(hash)).find(lane => lane !== undefined);
    if (fallback === undefined) continue;
    for (const hash of hashes) addRing(hash, fallback, chainColorOf(counterpart?.hash || hash), localReach.has(hash), chainOf.get(counterpart?.hash || hash));
  }
  for (const c of commits) {
    if (!remoteReach.has(c.hash) || localReach.has(c.hash)) continue;
    const child = ringMap.get(c.hash);
    if (!child) continue;
    for (const [index, hash] of c.parents.entries()) {
      const parent = ringMap.get(hash);
      if (!parent) continue; // Window boundary: never invent an endpoint.
      const color = c.parents.length > 1 ? parent.color : child.color;
      const base = { from: c.hash, parent: hash, merge: c.parents.length > 1, parentIndex: index, chain: child.chain, color };
      if (parent.lane === child.lane) {
        remoteExtraEdges.push({ ...base, kind: 'line', x1: parent.x, y1: parent.y, x2: child.x, y2: child.y });
      } else {
        remoteExtraEdges.push({ ...base, kind: 'path', d: index === 0 && c.parents.length === 1 ? branchPath(parent, child)
          : mergePath(parent, child, blockerOnLane(parent.lane, parent.t, child.t)) });
      }
    }
  }

  // —— 玻璃带 ——
  const thickness = clamp(laneSize * 0.78, 20, 34) || 26;
  const panels = [];
  for (const ch of remoteChains) {
    if (ch.kind === 'shadow' && ch.ahead === 0 && ch.behind === 0) continue;
    const older = ch.divOlder ?? (h ? Math.min(ch.newerT, ch.tipT) : Math.max(ch.newerT, ch.tipT));
    const newer = ch.newerT;
    const lane = lanePos(ch.lane);
    if (h) {
      const x1 = older - thickness / 2;
      const x2 = newer + thickness / 2;
      panels.push({ x: x1, y: lane - thickness / 2, w: Math.max(0, x2 - x1), h: thickness, chain: ch.chain, color: ch.color });
    } else {
      const y1 = newer - thickness / 2;
      const y2 = older + thickness / 2;
      panels.push({ x: lane - thickness / 2, y: y1, w: thickness, h: Math.max(0, y2 - y1), chain: ch.chain, color: ch.color });
    }
  }

  return {
    viewportW, viewportH, commits, timeOf, laneOf, lanePos, laneSize, svgW, svgH, contentW: timeLen, contentH: timeLen,
    edges, nodes, stats, remoteChains, remoteExtraEdges, remoteReach,
    localReach, remoteRings: [...ringMap.values()], panels, chainOf, chainById,
    locals, current, ghostChains, chainColorOf, laneOfChain, pt,
    laneMaxT, laneMinT, chainMaxT, continuation, picks,
  };
}

// —— SVG 片段 ——
const edgeEl = (e) => {
  const cls = 'edge' + (e.merge ? ' merge-edge' : '') + dim(e.chain);
  const refs = e.from && e.parent ? ` data-child="${esc(e.from)}" data-parent="${esc(e.parent)}" data-parent-index="${e.parentIndex ?? 0}"` : '';
  if (e.kind === 'path') return `<path class="${cls}"${refs} d="${e.d}" style="stroke:${e.color}"/>`;
  if (e.kind === 'stub') return `<line class="${cls} stub" x1="${S(e.x1)}" y1="${S(e.y1)}" x2="${S(e.x2)}" y2="${S(e.y2)}" style="stroke:${e.color}"/>`;
  return `<line class="${cls}"${refs} x1="${S(e.x1)}" y1="${S(e.y1)}" x2="${S(e.x2)}" y2="${S(e.y2)}" style="stroke:${e.color}"/>`;
};

const diamondPath = (x, y, r = 5) => `M ${S(x)} ${S(y-r)} L ${S(x+r)} ${S(y)} L ${S(x)} ${S(y+r)} L ${S(x-r)} ${S(y)} Z`;
const pickedNodeEl = (n, cls) => `<path class="${cls} cherry-node" data-hash="${esc(n.hash)}" data-source="${esc(n.pick.source || '')}" data-x="${S(n.x)}" data-y="${S(n.y)}" d="${pagePath(n.x, n.y)}" style="fill:${n.pick.color};stroke:none"/>`;
const nodeEl = (n) => {
  const cls = 'node' + (n.head ? ' head' : '') + (n.isNew ? ' new' : '') + dim(n.chain);
  const theme = currentTheme();
  const paint = theme.nodeStroke ? `stroke:${n.color};fill:${n.color}` : `fill:${n.color}`;
  if (n.merge) return `<path class="${cls} merge-node" data-hash="${esc(n.hash)}" data-x="${S(n.x)}" data-y="${S(n.y)}" d="${diamondPath(n.x,n.y)}" style="${paint}"/>`;
  if (n.pick) return pickedNodeEl(n, cls);
  return `<circle class="${cls}" data-hash="${esc(n.hash)}" cx="${S(n.x)}" cy="${S(n.y)}" r="${theme.nodeRadius}" style="${paint}"/>`;
};

const ringEl = (r) => {
  const d = dim(r.chain);
  return `<circle data-hash="${esc(r.hash)}" class="remote-ring${d}${r.isNew ? ' new' : ''}" cx="${S(r.x)}" cy="${S(r.y)}" r="8" style="stroke:${r.color}"/>`
    + (r.merge && !r.local ? `<path class="merge-node remote-merge${d}" data-hash="${esc(r.hash)}" data-x="${S(r.x)}" data-y="${S(r.y)}" d="${diamondPath(r.x,r.y)}" style="stroke:${r.color};fill:none"/>` : '')
    + (r.pick ? pickedNodeEl(r, `remote-picked-core${r.local ? ' shared-picked-core' : ''}${d}`) : '');
};

// 竖版：长分支名在窄条右缘会被 SVG 裁掉，渲染后按实际宽度平移回可视区；
// 再从上往下排一次，近距离的两条名字互相让开（上面的整体上移）
function fitVerticalChips(svgW) {
  if (!svgW) return;
  const margin = 3, gap = 6;
  const items = [];
  for (const t of document.querySelectorAll('#chips g.chip-v')) {
    if (getComputedStyle(t).display === 'none') continue;
    t.removeAttribute('transform');
    const b = t.getBBox();
    if (!b.width) continue;
    let dx = 0;
    if (b.x < margin) dx = margin - b.x;
    else if (b.x + b.width > svgW - margin) dx = svgW - margin - (b.x + b.width);
    if (Math.abs(dx) > 0.5) t.setAttribute('transform', `translate(${S(dx)} 0)`);
    const r = t.getBoundingClientRect();
    items.push({ t, dx, left: r.left, right: r.right, top: r.top, bottom: r.bottom });
  }
  items.sort((a, b) => b.bottom - a.bottom);
  const placed = [];
  for (const it of items) {
    let dy = 0;
    for (const p of placed) {
      if (it.left >= p.right || it.right <= p.left) continue;
      dy = Math.min(dy, p.top - gap - it.bottom);
    }
    if (dy < -0.5) {
      it.t.setAttribute('transform', `translate(${S(it.dx)} ${S(dy)})`);
      it.top += dy;
      it.bottom += dy;
    }
    placed.push(it);
  }
}

// 横版：名字被抬高或本来就很长时，同一条车道上相邻分支的名字会互相压住。
// 从左往右依次检查，把右边的名字继续往右让开（留在 SVG 内），避免叠字。
function fitHorizontalChips(svgW) {
  if (!svgW) return;
  const svg = $('#canvas');
  const items = [];
  for (const t of document.querySelectorAll('#chips text.chip:not(.merge-label)')) {
    if (getComputedStyle(t).display === 'none') continue;
    t.removeAttribute('transform');
    const r = t.getBoundingClientRect();
    if (!r.width) continue;
    const primary = t.classList.contains('chip-local') && /^(main|master)$/.test(t.dataset.refName);
    items.push({ t, current: t.classList.contains('current'), primary, left: r.left, right: r.right, top: r.top, bottom: r.bottom, dx: 0 });
  }
  // Pin the current and main labels first; displace secondary branch names
  // rather than detaching the main label from its actual tip.
  items.sort((a, b) => (b.current ? 2 : b.primary ? 1 : 0) - (a.current ? 2 : a.primary ? 1 : 0) || a.left - b.left || a.top - b.top);
  const placed = [];
  for (const it of items) {
    for (const p of placed) {
      // Lifted and centered labels can still share 8px of glyph height.
      // Even a small actual box intersection is a visible collision.
      const oy = Math.min(it.bottom, p.bottom) - Math.max(it.top, p.top);
      if (oy <= 1) continue;
      // 同一行内保证名字之间至少留 8px 空隙
      if (it.left >= p.right + 8 || it.right <= p.left - 8) continue;
      // 给当前分支右侧的锥形标记留出位置
      const dx = (p.current ? p.right + 30 : p.right + 8) - it.left;
      if (dx > 0) { it.dx += dx; it.left += dx; it.right += dx; }
    }
    placed.push(it);
  }
  // Do not clamp to the old SVG edge: expandSvgForChips grows the scrollable
  // canvas after collision resolution. Clamping here restored the overlap.
  for (const it of items) if (it.dx > 0)
    it.t.setAttribute('transform', `translate(${S(it.dx)} 0)`);
}

// Keep only the short tick at the actual branch tip, not a label leader.
function placeRefTicks() {
  const chips = $('#chips');
  if (!chips || !lastLayout) return;
  chips.querySelectorAll('.ref-tip').forEach(el => el.remove());
  const drawn = new Set(), ticks = [];
  for (const label of chips.querySelectorAll('text.chip[data-hash]')) {
    const hash = label.dataset.hash;
    if (!hash || drawn.has(hash) || !label.getBoundingClientRect().width) continue;
    const tip = lastLayout.laneOf.has(hash) ? lastLayout.pt(hash)
      : lastLayout.remoteRings.find(r => r.hash === hash);
    if (!tip) continue;
    drawn.add(hash);
    const d = refTickPath(+S(tip.x), +S(tip.y), isH(), lastLayout.picks.has(hash));
    ticks.push(`<path class="ref-tip${dim(label.dataset.chain)}" data-hash="${esc(hash)}" data-tip-x="${S(tip.x)}" data-tip-y="${S(tip.y)}" d="${d}" style="stroke:${label.style.fill}"/>`);
  }
  chips.insertAdjacentHTML('afterbegin', ticks.join(''));
}

function expandSvgForChips(svgW, svgH) {
  const svg = $('#canvas');
  if (!svg) return 0;
  const bounds = svg.getBoundingClientRect();
  let need = bounds.right;
  for (const t of document.querySelectorAll('#chips text.chip')) {
    if (getComputedStyle(t).display === 'none') continue;
    const r = t.getBoundingClientRect();
    if (r.width) need = Math.max(need, r.right + (t.classList.contains('current') ? 30 : 0));
  }
  const extra = Math.ceil(need + 10 - bounds.right);
  if (extra <= 0) return 0;
  const width = Math.max(svgW, Math.ceil(bounds.width)) + extra;
  svg.setAttribute('viewBox', `0 0 ${width} ${svgH}`);
  svg.style.width = `${width}px`;
  const mask = svg.querySelector('mask#ringHoles');
  if (mask) {
    mask.setAttribute('width', String(width));
    const rect = mask.querySelector('rect');
    if (rect) rect.setAttribute('width', String(width));
  }
  return width;
}

// 横版当前分支锥形标记：放在名字右侧，右半边保持菱形、左半边拉长，即竖版锥形旋转 90°
function placeHorizontalCones() {
  const chips = $('#chips');
  if (!chips) return;
  chips.querySelectorAll('.chip-cone-h').forEach((n) => n.remove());
  const svg = $('#canvas');
  const origin = svg ? svg.getBoundingClientRect() : null;
  for (const t of chips.querySelectorAll('text.chip.current')) {
    if (getComputedStyle(t).display === 'none') continue;
    // 用屏幕坐标取右边缘，兼容 fitHorizontalChips 给名字加的 translate
    const r = origin ? t.getBoundingClientRect() : null;
    if (r && !r.width) continue;
    let xRight, cy;
    if (r && origin) {
      xRight = r.right - origin.left;
      cy = (r.top + r.bottom) / 2 - origin.top;
    } else {
      let b;
      try { b = t.getBBox(); } catch { continue; }
      if (!b.width) continue;
      xRight = b.x + b.width;
      cy = b.y + b.height / 2;
    }
    const x0 = xRight + 8;
    const halfW = 6.5, upperH = 6, lowerH = 12;
    const xr = x0 + lowerH + upperH;
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    // chip-local 让远端视角切换时和分支名一起被 CSS 立即隐藏，
    // 否则这个独立 path 要等下一次完整重绘才会消失。
    path.setAttribute('class', 'chip-cone chip-cone-h chip-local');
    path.setAttribute('d',
      `M ${S(x0)} ${S(cy)} L ${S(x0 + lowerH)} ${S(cy - halfW)} L ${S(xr)} ${S(cy)} L ${S(x0 + lowerH)} ${S(cy + halfW)} Z`);
    path.style.fill = t.style.fill || currentTheme().coneColor;
    const chain = t.getAttribute('data-chain');
    if (chain) path.setAttribute('data-chain', chain);
    chips.appendChild(path);
  }
}

// —— 渲染 ——
let lastData = null;
let lastLayout = null;
let knownChains = new Set();
let lastRevision = null;
let lastRepo = null;
let lastHitHoverAt = 0;
let hoveredHit = null;

// —— 图层渲染：保留真实提交与引用 ——
// Always render actual refs/hashes; similar rebased commits are not interchangeable.
function render(data) {
  clearPickTrace();
  lastData = data;
  // A display:none graph measures as zero. Reveal the correct content first,
  // otherwise first load (and empty -> populated repo switches) use 200px and
  // the unchanged-graph cache preserves a permanently compressed layout.
  const populated = data.commits.length > 0;
  $('#empty').hidden = populated;
  $('#graph').hidden = !populated;
  $('#timeline').hidden = !populated;
  const scroll = $('#scroll');
  const W = scroll.clientWidth || Math.max(window.innerWidth, 400);
  const H = scroll.clientHeight || 200;
  const L = layout(data, W, H, foldMerged);
  lastLayout = L;

  $('#repo-label').textContent = shortRepo(data.repo);
  $('#repo').title = `${data.repo.replace(/\\/g, '/')}\n点击切换仓库`;
  $('#repo').classList.remove('needs-repo');

  updateWt(data);

  if (!L.commits.length) {
    $('#empty').hidden = false;
    $('#empty').innerHTML = '<div class="empty-title">这个仓库还没有提交</div><div class="empty-hint">提交之后分支雷达会自动出现</div>';
    $('#graph').hidden = true;
    $('#timeline').hidden = true;
    tlGeom = { len: 0, view: 0, total: 0 }; reportTimeline();
    return;
  }
  $('#empty').hidden = true; $('#graph').hidden = false;
  $('#timeline').hidden = false;

  if (firstLoad) {
    for (const nd of L.nodes) nd.isNew = false;
    for (const r of L.remoteRings) r.isNew = false;
    firstLoad = false;
  }
  knownChains = new Set(L.chainOf.values());
  const newCount = L.nodes.filter((nd) => nd.isNew).length + L.remoteRings.filter((r) => r.isNew).length;
  if (newCount > 0) showNotice(`${newCount} 个新提交`);

  const tagByHash = new Map();
  for (const t of (data.tags || [])) {
    const arr = tagByHash.get(t.hash) || []; arr.push(t.name); tagByHash.set(t.hash, arr);
  }

  const svg = $('#canvas');
  svg.setAttribute('viewBox', `0 0 ${L.svgW} ${L.svgH}`);
  svg.style.width = `${L.svgW}px`;
  svg.style.height = `${L.svgH}px`;

  const holes = L.remoteRings.map((r) => `<circle cx="${S(r.x)}" cy="${S(r.y)}" r="7.1" fill="black"/>`).join('');
  $('#defs').innerHTML = `<mask id="ringHoles" maskUnits="userSpaceOnUse" x="0" y="0" width="${L.svgW}" height="${L.svgH}">`
    + `<rect x="0" y="0" width="${L.svgW}" height="${L.svgH}" fill="white"/>${holes}</mask>`
    + '<marker id="pickArrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M1 1 L7 4 L1 7" class="pick-arrow-head"/></marker>';
  for (const id of ['backRemote', 'backLocal', 'frontRemote', 'frontEdges']) {
    document.getElementById(id).setAttribute('mask', 'url(#ringHoles)');
  }

  const edgeHtml = L.edges.map(edgeEl).join('');
  const nodeHtml = L.nodes.map(nodeEl).join('');

  // Remote layers share exactly the same node-to-node geometry.
  const remoteParts = L.edges.filter(e => e.from && L.remoteReach.has(e.from)).map(edgeEl);
  remoteParts.push(...L.remoteExtraEdges.map(edgeEl));
  const ringsHtml = L.remoteRings.map(ringEl).join('');

  const coloredPanels = currentTheme().panelColor;
  const panelHtml = L.panels.map((p) => coloredPanels
    ? `<rect class="glass${dim(p.chain)}" x="${S(p.x)}" y="${S(p.y)}" width="${S(Math.max(0, p.w))}" height="${S(Math.max(0, p.h))}" style="fill:${p.color};stroke:${p.color}"/>`
    : `<rect class="glass${dim(p.chain)}" x="${S(p.x)}" y="${S(p.y)}" width="${S(Math.max(0, p.w))}" height="${S(Math.max(0, p.h))}" rx="${S(Math.min(p.w, p.h) / 2)}"/>`
  ).join('');

  $('#backLocal').innerHTML = edgeHtml;
  $('#backDots').innerHTML = nodeHtml;
  $('#backRemote').innerHTML = remoteParts.join('');
  $('#frontRemote').innerHTML = remoteParts.join('');
  $('#frontEdges').innerHTML = edgeHtml;
  $('#frontDots').innerHTML = nodeHtml;
  $('#rings').innerHTML = ringsHtml;
  $('#panels').innerHTML = panelHtml;
  const sharedHtml = [];
  for (const hash of sharedMarkers(L.commits, L.continuation.shared)) {
    const point = L.laneOf.has(hash) ? L.pt(hash) : L.remoteRings.find(r => r.hash === hash);
    if (!point) continue;
    sharedHtml.push(`<text class="shared-node${dim(L.chainOf.get(hash))}" data-hash="${esc(hash)}" x="${S(point.x + 11)}" y="${S(point.y - 8)}" text-anchor="middle">共</text>`);
  }
  $('#sharedNodes').innerHTML = sharedHtml.join('');

  // Permanent graph edges represent only Git parents. Verified picked copies
  // have a page glyph; their separate provenance arrow exists only on hover.

  // 名字：横版在尖端右侧；竖版在尖端上方
  const chips = [];
  const drawn = new Set();
  // 横版：名字锚点右侧的**本链横向线**是否还继续。只关心这条线；从尖端发出的
  // 汇入边是斜线，名字跨过去没关系。有横向线时抬到线上方；行距太密且上一条线
  // 正好经过名字范围时保持居中，避免侵入上一条车道线。
  const labelPlan = (lane, anchorT, hash, width) => {
    if (!isH() || lane === undefined) return { lift: false };
    const chainMax = L.chainMaxT.get(L.chainOf.get(hash)) ?? -Infinity;
    if (!(chainMax > anchorT + 1)) return { lift: false };
    if (L.laneSize >= 26) return { lift: true };
    const aboveMax = lane > 0 ? (L.laneMaxT[lane - 1] ?? -Infinity) : -Infinity;
    const aboveMin = lane > 0 ? (L.laneMinT[lane - 1] ?? Infinity) : Infinity;
    const x0 = anchorT + 22, x1 = x0 + width;
    const crossesAbove = aboveMax > aboveMin && x1 >= aboveMin - 6 && x0 <= aboveMax + 6;
    return { lift: !crossesAbove };
  };
  // 竖版按每个 / 分行；横版仍然用 / 连回一整行
  const splitName = (name) => String(name).split('/').filter(Boolean);
  const chipText = (x, y, lines, color, chainId, extraCls = '', extraHtml = '', current = false, lift = false, hash = '') => {
    const cls = `chip${extraCls}${dim(chainId)}`;
    if (isH()) {
      const text = lines.filter(Boolean).join('/');
      // 分支名默认压在车道线上；若右侧还有线延续，抬到线上方，避免把线切断
      const baseY = lift ? y - 10 : y + 6.5;
      // 横版当前分支的锥形标记在渲染后按文本宽度放置（placeHorizontalCones）
      return `<text class="${cls}" data-chain="${esc(chainId)}" data-hash="${esc(hash)}" data-ref-name="${esc(text)}" x="${S(x + 22)}" y="${S(baseY)}" style="fill:${color}">${esc(text)}${extraHtml}</text>`;
    }
    const rows = lines.map((part, i) => (i === 0 ? part : '/' + part));
    const topBaseline = y - 16 - Math.max(0, rows.length - 1) * 28;
    let textEl;
    if (rows.length <= 1) {
      textEl = `<text class="${cls} chip-v" data-chain="${esc(chainId)}" data-hash="${esc(hash)}" x="${S(x)}" y="${S(y - 16)}" text-anchor="middle" style="fill:${color}">${esc(rows[0] || '')}${extraHtml}</text>`;
    } else {
      // 有几个 / 就分几行：第一行只留前缀，后续每行以 / 开头
      const spans = rows.map((row, i) => {
        const baseline = y - 16 - (rows.length - 1 - i) * 28;
        return `<tspan x="${S(x)}" y="${S(baseline)}">${esc(row)}${i === rows.length - 1 ? extraHtml : ''}</tspan>`;
      }).join('');
      textEl = `<text class="${cls} chip-v" data-chain="${esc(chainId)}" data-hash="${esc(hash)}" text-anchor="middle" style="fill:${color}">${spans}</text>`;
    }
    // 竖版当前分支：锥形标记在名字正上方。上半部保持菱形，下半部拉长指向名字。
    const cone = current ? (() => {
      const tip = topBaseline - 17;
      const side = tip - 12;
      const top = side - 6;
      const hw = 6.5;
      return `<path class="chip-cone" d="M ${S(x)} ${S(top)} L ${S(x + hw)} ${S(side)} L ${S(x)} ${S(tip)} L ${S(x - hw)} ${S(side)} Z" style="fill:${color}"/>`;
    })() : '';
    return `<g class="chip-v${extraCls}${dim(chainId)}" data-chain="${esc(chainId)}">${cone}${textEl}</g>`;
  };
  for (const head of L.locals) {
    const lane = L.laneOf.get(head.hash);
    const t = L.timeOf.get(head.hash);
    if (lane === undefined || drawn.has(lane + ':' + t)) continue;
    drawn.add(lane + ':' + t);
    const st = L.stats.find((s) => s.head.name === head.name);
    const p = L.pt(head.hash);
    const aliasHeads = L.locals.filter((l) => L.laneOf.get(l.hash) === lane && L.timeOf.get(l.hash) === t && l.name !== head.name);
    const aliases = aliasHeads.map((l) => l.name);
    // 当前分支可能是同一尖端上的别名（如 main · dev），也要标在当前 chip 上
    const isCur = head.name === L.current || aliases.includes(L.current);
    const aliasTxt = aliases.length ? `<tspan class="chip-count" dx="7">· ${esc(aliases.join(' · '))}</tspan>` : '';
    const color = L.chainColorOf(head.hash);
    const chainId = L.chainOf.get(head.hash);
    const theme = currentTheme();
    const labelW = textPx(splitName(head.name).filter(Boolean).join('/'), theme.chipFont)
      + (aliases.length ? 7 + textPx('· ' + aliases.join(' · '), theme.chipCountFont) : 0)
      + (isCur ? 30 : 0);
    // 标签锚定真实本地提交；避让只能改变文字位置，不能改变分支含义。
    const labelT = t; // A local branch label stays at its actual tip, not its upstream tip.
    const plan = labelPlan(lane, labelT, head.hash, labelW);
    const lp = isH() ? { x: labelT, y: p.y } : { x: p.x, y: labelT };
    // 竖版让位：玻璃带顶边会压住名字；尖端有 tag 时也要给 tag 名留出上方空间
    if (!isH()) {
      const panelPad = st && st.inWindow && (st.ahead > 0 || st.behind > 0);
      const tagPad = tagByHash.has(head.hash);
      lp.y -= panelPad || tagPad ? 12 : 0;
    }
    const localCls = ' chip-local' + (isCur ? ' current' : '');
    chips.push(chipText(lp.x, lp.y, splitName(head.name), color, chainId, localCls, aliasTxt, isCur, plan.lift, head.hash));
  }
  // 远端视角按远端 tip 分组：origin/main · origin/dev 指向同一个提交时应落在同一点，
  // 不能各自挂到对应本地分支的车道上（否则 origin/dev 会跑到 dev 的红色车道上）。
  const ghostNames = new Set(L.ghostChains.map((g) => g.name));
  const remoteRank = (name) => {
    const short = name.replace(/^[^/]+\//, '');
    if (short === 'main' || short === 'master') return 0;
    if (short === 'dev' || short === 'develop') return 1;
    return 2;
  };
  // 远端视角只合并同一真实提交上的别名，不合并相邻但不同的提交。
  const remotePoint = hash => L.laneOf.has(hash) ? L.pt(hash) : L.remoteRings.find(r => r.hash === hash);
  const byHash = new Map();
  for (const r of data.refs) {
    if (r.kind !== 'remote' || /\/HEAD$/.test(r.name)) continue;
    if (ghostNames.has(r.name)) continue; // 纯远端分支由 chip-ghost 标
    if (!remotePoint(r.hash)) continue;
    const arr = byHash.get(r.hash) || [];
    arr.push(r.name);
    byHash.set(r.hash, arr);
  }
  const theme = currentTheme();
  const labelWidth = (names) => {
    const [first, ...rest] = names;
    let width = textPx(first, theme.chipFont);
    if (rest.length) width += 7 + textPx('· ' + rest.join(' · '), theme.chipCountFont);
    return width;
  };
  const remoteGroups = [...byHash].map(([hash, names]) => {
    names.sort((a, b) => remoteRank(a) - remoteRank(b) || a.localeCompare(b));
    return { hash, names, lane: L.laneOf.get(hash) ?? L.remoteRings.find(r => r.hash === hash)?.lane, x: remotePoint(hash).x };
  }).sort((a, b) => a.lane - b.lane || a.x - b.x);
  // Only aliases on the exact same hash may share a label. Never move a ref
  // onto an adjacent commit just to reduce visual collisions.
  const mergedGroups = remoteGroups.map(g => ({ ...g, width: labelWidth(g.names) }));
  for (const g of mergedGroups) {
    const [first, ...rest] = g.names;
    const hash = g.hash;
    const p = remotePoint(hash);
    const padY = !isH() && tagByHash.has(hash) ? 12 : 0;
    const ring = L.remoteRings.find(r => r.hash === hash);
    const color = ring?.color || L.chainColorOf(hash);
    const chainId = ring?.chain || L.chainOf.get(hash);
    const remoteAlias = (rest.length
      ? `<tspan class="chip-count" dx="7">· ${esc(rest.join(' · '))}</tspan>`
      : '');
    const lane = g.lane ?? L.laneOf.get(hash);
    const plan = labelPlan(lane, L.timeOf.get(hash), hash, g.width);
    chips.push(chipText(p.x, p.y - padY, splitName(first), color, chainId, ' chip-remote', remoteAlias,
      false, plan.lift, hash));
  }
  for (const g of L.ghostChains) {
    const padY = !isH() && g.tipHash && tagByHash.has(g.tipHash) ? 12 : 0;
    const plan = labelPlan(L.laneOfChain.get(g.chain), g.tipT, g.tipHash, textPx(g.name, currentTheme().ghostFont));
    chips.push(chipText(g.tipX, g.tipY - padY, splitName(g.name), g.color, g.chain, ' chip-ghost',
      '', false, plan.lift, g.tipHash));
  }
  // tag：三角 + 名称
  for (const [hash, names] of tagByHash) {
    if (!L.laneOf.has(hash)) continue;
    const p = L.pt(hash);
    const label = names.join(', ');
    const cls = dim(L.chainOf.get(hash));
    // 标签放在三角上方，并做边缘夹取，避免被 SVG 左右裁掉
    const labelW = label.length * 7;
    const minX = 4 + labelW / 2;
    const maxX = L.svgW - 4 - labelW / 2;
    if (isH()) {
      // 横版：三角在提交点上方，vX.X.X 在三角上方
      chips.push(`<polygon class="tag-mark${cls}" points="${S(p.x - 4.5)},${S(p.y - 20)} ${S(p.x + 4.5)},${S(p.y - 20)} ${S(p.x)},${S(p.y - 13.5)}" style="fill:${currentTheme().tagFill}"/>`);
      const tx = clamp(p.x, minX, maxX);
      chips.push(`<text class="tag-name${cls}" x="${S(tx)}" y="${S(p.y - 26)}" text-anchor="middle">${esc(label)}</text>`);
    } else {
      // 竖版：三角在提交点左侧，vX.X.X 在三角上方
      chips.push(`<polygon class="tag-mark${cls}" points="${S(p.x - 20)},${S(p.y - 4.5)} ${S(p.x - 20)},${S(p.y + 4.5)} ${S(p.x - 13.5)},${S(p.y)}" style="fill:${currentTheme().tagFill}"/>`);
      const tx = clamp(p.x - 16.75, minX, maxX);
      chips.push(`<text class="tag-name${cls}" x="${S(tx)}" y="${S(p.y - 9)}" text-anchor="middle">${esc(label)}</text>`);
    }
  }
  // 聚焦：汇入分支的最后一条汇入线起点标名
  if (focusChain) {
    const latest = new Map();
    for (const e of L.edges) {
      if (e.chain !== focusChain || !e.pChain || e.pChain === focusChain) continue;
      const prev = latest.get(e.pChain);
      if (!prev || e.cx > prev.cx) latest.set(e.pChain, e);
    }
    for (const [pid, e] of latest) {
      const ch = L.chainById.get(pid);
      if (!ch || !ch.name) continue;
      chips.push(chipText(e.pX, e.pY - 2, splitName(ch.name), ch.color, pid, ' merge-label'));
    }
  }
  $('#chips').innerHTML = chips.join('');
  for (const chip of document.querySelectorAll('#chips text.chip[data-hash]')) {
    const local = chip.classList.contains('chip-local');
    const refs = data.refs.filter(ref => ref.kind === (local ? 'local' : 'remote') && ref.hash === chip.dataset.hash);
    const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    title.textContent = refs.map(ref => {
      const up = ref.upstream && data.refs.find(r => r.kind === 'remote' && r.name === ref.upstream);
      return `${ref.name}: ${ref.hash}` + (local ? ` · ${branchSummary(ref)}` : '')
        + (up ? `\n${up.name}: ${up.hash}` : '');
    }).join('\n');
    chip.appendChild(title);
  }
  if (!isH()) fitVerticalChips(L.svgW);
  else {
    fitHorizontalChips(L.svgW);
    const expandedW = expandSvgForChips(L.svgW, L.svgH);
    if (expandedW) L.svgW = lastLayout.svgW = expandedW;
    placeHorizontalCones();
  }

  placeRefTicks();

  const tagsAt = (hash) => (tagByHash.get(hash) || []).join(', ');
  const hits = [];
  for (const nd of L.nodes) hits.push(hitEl(nd.x, nd.y, nd, L.remoteReach.has(nd.hash) ? '本地提交 · 远端已包含' : '本地提交 · 当前远端快照未包含', nd.chain, tagsAt(nd.hash)));
  for (const ring of L.remoteRings) if (!L.localReach.has(ring.hash)) {
    const commit = L.commits.find(c => c.hash === ring.hash);
    if (commit) hits.push(hitEl(ring.x, ring.y, { ...commit, ...ring }, '远端独有', ring.chain, tagsAt(ring.hash)));
  }
  $('#hits').innerHTML = hits.join('');

  // 被隐藏的已删除分支提交也记为已见，切回完整历史时不会误报“新提交”
  for (const c of data.commits) seen.add(c.hash);

  updateTimeline(L, W, H);
  const curRef = data.refs.find((r) => r.current);
  if (curRef) $('#tl-view').style.setProperty('--dot', L.chainColorOf(curRef.hash));

  scrollToNewest();
  updateTlView();
}

// —— 名称缩写 ——
function shortRepo(p) {
  const s = String(p).replace(/\\/g, '/');
  const parts = s.split('/').filter(Boolean);
  return parts.length > 4 ? '…/' + parts.slice(-3).join('/') : s;
}

// 工作区状态单独更新：图没变时也只刷新这三个计数，不重绘整张 SVG
function updateWt(data) {
  const wt = data.status || { staged: 0, unstaged: 0, untracked: 0 };
  const wtEl = $('#wt');
  if (!wtEl) return;
  const wtParts = [];
  if (wt.staged) wtParts.push(`<span class="s">●${wt.staged}</span>`);
  if (wt.unstaged) wtParts.push(`<span class="u">●${wt.unstaged}</span>`);
  if (wt.untracked) wtParts.push(`<span class="n">●${wt.untracked}</span>`);
  if (wtParts.length) {
    wtEl.innerHTML = wtParts.join('');
    wtEl.title = `已暂存 ${wt.staged} · 未暂存 ${wt.unstaged} · 未跟踪 ${wt.untracked}`;
    wtEl.hidden = false;
  } else {
    wtEl.hidden = true;
  }
}

// —— 时间轴（横：顶部水平；竖：右侧纵向）——
let tlGeom = { len: 0, view: 0, total: 0 };
function updateTimeline(L, W, H) {
  const horizontal = isH();
  // 时间轴虚线用 SVG line 画，避免 WebKitGTK 把 1px repeating-gradient 偶发渲染成实线
  const rule = document.querySelector('#timeline .tl-rule line');
  if (rule) {
    if (horizontal) {
      rule.setAttribute('x1', '0'); rule.setAttribute('y1', '50%');
      rule.setAttribute('x2', '100%'); rule.setAttribute('y2', '50%');
    } else {
      rule.setAttribute('x1', '50%'); rule.setAttribute('y1', '0');
      rule.setAttribute('x2', '50%'); rule.setAttribute('y2', '100%');
    }
  }
  tlGeom = horizontal
    ? { len: L.contentW, view: W, total: L.svgW }
    : { len: L.contentH, view: H, total: L.svgH };
  const scrollable = tlGeom.total - tlGeom.view > 2;
  const el = $('#timeline');
  el.hidden = false;
  el.classList.toggle('static', !scrollable);
  el.classList.toggle('vertical', !horizontal);
  el.title = scrollable ? '拖动查看历史，实心点是 release / tag' : '历史未超出窗口，无需滚动';
  const marks = [];
  const push = (t, color) => {
    if (t === undefined) return;
    const r = tlGeom.len > 0 ? t / tlGeom.len : 0;
    if (r < 0 || r > 1) return;
    if (marks.some((m) => Math.abs(m.r - r) < 0.012)) return;
    marks.push({ r, color });
  };
  for (const head of L.locals) {
    if (!/^release\//.test(head.name)) continue;
    push(L.timeOf.get(head.hash), L.chainColorOf(head.hash));
  }
  for (const g of L.ghostChains) {
    if (!/^release\//.test(g.name.replace(/^[^/]+\//, ''))) continue;
    push(g.tipT, g.color);
  }
  for (const t of (lastData.tags || [])) {
    const tt = L.timeOf.get(t.hash);
    if (tt !== undefined) push(tt, currentTheme().tagColor);
  }
  tlGeom.marks = marks;
  const pos = horizontal ? 'left' : 'top';
  $('#tl-marks').innerHTML = marks.map((m) => `<span class="tl-mark" style="${pos}:${(m.r * 100).toFixed(2)}%;background:${m.color}"></span>`).join('');
  updateTlView();
}
function updateTlView() {
  const horizontal = isH();
  const scroll = $('#scroll');
  const pos = horizontal ? scroll.scrollLeft : scroll.scrollTop;
  const r = tlGeom.len > 0 ? (pos + tlGeom.view / 2) / tlGeom.len : 0.5;
  const v = $('#tl-view');
  v.style.left = horizontal ? `${(clamp(r, 0, 1) * 100).toFixed(2)}%` : '50%';
  v.style.top = horizontal ? '50%' : `${(clamp(r, 0, 1) * 100).toFixed(2)}%`;
  v.style.transform = 'translate(-50%, -50%) rotate(45deg)';
  reportTimeline();
}
let timelineReportFrame = 0, lastTimelineReport = '';
function reportTimeline() {
  if (!embedded || timelineReportFrame) return;
  timelineReportFrame = requestAnimationFrame(() => {
    timelineReportFrame = 0;
    const scroll = $('#scroll'), horizontal = isH();
    const geometry = scrollGeometry(scroll, horizontal);
    const state = { axis: horizontal ? 'h' : 'v',
      position: horizontal ? scroll.scrollLeft : scroll.scrollTop,
      total: geometry.total, view: geometry.view,
      marks: (tlGeom.marks || []).map(m => ({ ...m, r: tlGeom.len * m.r / Math.max(1, horizontal ? scroll.scrollWidth : scroll.scrollHeight) })),
      color: getComputedStyle($('#tl-view')).backgroundColor };
    const key = JSON.stringify(state);
    if (key === lastTimelineReport) return;
    lastTimelineReport = key;
    window.parent.postMessage({ type: 'gitty-pane-scroll', state }, '*');
  });
}
function seekScroll(position) {
  if (!Number.isFinite(position)) return;
  const scroll = $('#scroll'), horizontal = isH();
  const max = scrollGeometry(scroll, horizontal).max;
  const target = clamp(position, 0, max);
  progTarget = -1;
  lastUserScroll = performance.now();
  historyPinned = Math.abs(target - (horizontal ? max : 0)) > 3;
  if (horizontal) scroll.scrollLeft = target; else scroll.scrollTop = target;
  updateTlView();
}
function tlSeek(clientX, clientY) {
  const el = $('#timeline');
  const rect = el.getBoundingClientRect();
  const horizontal = isH();
  let r = horizontal
    ? clamp((clientX - rect.left) / rect.width, 0, 1)
    : clamp((clientY - rect.top) / rect.height, 0, 1);
  for (const m of el.querySelectorAll('.tl-mark')) {
    const mr = parseFloat(horizontal ? m.style.left : m.style.top) / 100;
    if (Math.abs(mr - r) < 0.03) { r = mr; break; }
  }
  const scroll = $('#scroll');
  const target = clamp(r * tlGeom.len - tlGeom.view / 2, 0, Math.max(0, tlGeom.total - tlGeom.view));
  seekScroll(target);
}

function hitEl(x, y, commit, tag, chain, tags) {
  const shared = lastLayout?.continuation.shared.get(commit.hash);
  const parents = commit.parents || [];
  const details = [];
  const pick = lastLayout?.picks.get(commit.hash);
  if (pick) details.push(`cherry-pick:${pick.source ? pick.source.slice(0, 6) : '未知'}`);
  if (parents.length > 1) details.push('合并提交 · ' + parents.length + ' 个父提交：' + parents.map(h=>h.slice(0,7)).join('、'));
  if (shared?.paths.length > 1) details.push('当前更新路径共用：' + shared.paths.join('、'));
  if (shared?.localRefs.length > 1) details.push('同点本地分支：' + shared.localRefs.join('、'));
  if (shared?.remoteRefs.length > 1) details.push('同点远端分支：' + shared.remoteRefs.join('、'));
  return `<span class="hit" style="left:${S(x)}px;top:${S(y)}px" data-hash="${esc(commit.hash)}" data-chain="${esc(chain || '')}" data-subject="${esc(commit.subject || '(无提交信息)')}" data-time="${commit.time}" data-tag="${tag}" data-tags="${esc(tags || '')}" data-relations="${esc(details.join('\n'))}"></span>`;
}

// —— 提交详情卡 ——
async function openDetail(hash, el) {
  const card = $('#detail');
  card.hidden = false;
  card.innerHTML = '<div class="meta">读取中…</div>';
  positionNear(card, el);
  try {
    const d = await apiFetch(`${API}/api/commit/${encodeURIComponent(hash)}`, { cache: 'no-store' }).then((r) => r.json());
    if (!d.ok) throw new Error(d.error);
    const when = new Date(d.time * 1000).toLocaleString();
    const files = d.files.slice(0, 12).map((f) =>
      `<li><span>${esc(f.path)}</span><span>${f.add == null ? 'binary' : `+${f.add} −${f.del}`}</span></li>`).join('');
    card.innerHTML = `<h3>${esc(d.hash.slice(0, 10))}</h3>`
      + `<div class="meta">${esc(d.author)} · ${esc(when)}</div>`
      + `<div class="subject">${esc(d.subject)}</div>`
      + (d.body ? `<div class="body">${esc(d.body)}</div>` : '')
      + `<div class="stat">${d.fileCount} 个文件变更</div>`
      + `<ul>${files}</ul>`
      + (d.fileCount > 12 ? `<div class="more">还有 ${d.fileCount - 12} 个文件…</div>` : '');
    positionNear(card, el);
  } catch (err) {
    card.innerHTML = `<div class="meta">${esc(err.message)}</div>`;
  }
}
function positionNear(card, el) {
  const rect = el.getBoundingClientRect();
  const w = card.offsetWidth, hh = card.offsetHeight;
  let left = rect.right + 14;
  let top = rect.top;
  if (left + w > window.innerWidth - 8) left = rect.left - w - 14;
  if (left < 8) left = Math.min(rect.right + 14, window.innerWidth - w - 8);
  if (top + hh > window.innerHeight - 8) top = window.innerHeight - hh - 8;
  if (top < 8) top = 8;
  card.style.left = `${Math.max(8, left)}px`;
  card.style.top = `${top}px`;
}

// —— 新提交提示 ——
let noticeTimer = 0;
function showNotice(text, duration = 2600) {
  const el = $('#notice');
  if (!el) return;
  el.textContent = text;
  el.title = text;
  el.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { el.hidden = true; }, duration);
}

// —— 聚焦 ——
function setFocus(chain) {
  focusChain = chain;
  if (lastData) render(lastData);
  if (!chain || !lastLayout) return;
  const ch = lastLayout.chainById.get(chain);
  if (!ch || !ch.commits.length) return;
  const scroll = $('#scroll');
  let t = -Infinity;
  for (const hash of ch.commits) t = Math.max(t, lastLayout.timeOf.get(hash) ?? -Infinity);
  if (isH()) {
    const viewLeft = scroll.scrollLeft, viewRight = viewLeft + scroll.clientWidth;
    if (t < viewLeft + 40 || t > viewRight - 40) {
      const target = clamp(t - scroll.clientWidth * 0.7, 0, Math.max(0, scroll.scrollWidth - scroll.clientWidth));
      progTarget = target;
      scroll.scrollLeft = target;
      lastUserScroll = performance.now();
    }
  } else {
    const viewTop = scroll.scrollTop, viewBottom = viewTop + scroll.clientHeight;
    if (t < viewTop + 40 || t > viewBottom - 40) {
      const target = clamp(t - scroll.clientHeight * 0.3, 0, Math.max(0, scroll.scrollHeight - scroll.clientHeight));
      progTarget = target;
      scroll.scrollTop = target;
      lastUserScroll = performance.now();
    }
  }
}
function chainEntries(L) {
  const entries = [];
  for (const [id, ch] of L.chainById) {
    if (!ch || !ch.name) continue;
    const lane = L.laneOfChain.get(id);
    if (lane === undefined) continue;
    let t = -Infinity;
    for (const hash of ch.commits) t = Math.max(t, L.timeOf.get(hash) ?? -Infinity);
    entries.push({ id, lane, t });
  }
  return entries;
}

// —— 自动停在最新 ——
let historyPinned = false;
let lastUserScroll = -Infinity;
let progTarget = -1;
function scrollToNewest() {
  if (!lastLayout) return;
  if (historyPinned || performance.now() - lastUserScroll < 6000) return;
  const scroll = $('#scroll');
  const horizontal = isH();
  const target = horizontal ? scrollGeometry(scroll, horizontal).max : 0;
  const cur = horizontal ? scroll.scrollLeft : scroll.scrollTop;
  if (Math.abs(cur - target) < 2) return;
  progTarget = target;
  if (horizontal) scroll.scrollLeft = target; else scroll.scrollTop = target;
}

// Provenance is intentionally separate from frontEdges/frontRemote: it is not
// an ancestry edge and must never persist when the pointer, repo or view changes.
function clearPickTrace() {
  hoveredHit = null;
  const trace = $('#pickTrace');
  if (trace?.hasChildNodes()) trace.replaceChildren();
}

function showPickTrace(hash) {
  clearPickTrace();
  const L = lastLayout, pick = L?.picks.get(hash);
  if (!pick?.source) return '';
  const point = h => L.laneOf.has(h) ? L.pt(h) : L.remoteRings.find(r => r.hash === h);
  const source = point(pick.source), target = point(hash);
  if (!source || !target) return '来源位于当前历史窗口外';
  const scroll = $('#scroll');
  const viewport = { left: scroll.scrollLeft, top: scroll.scrollTop,
    right: scroll.scrollLeft + scroll.clientWidth, bottom: scroll.scrollTop + scroll.clientHeight };
  const clearance = h => L.remoteReach.has(h) ? 10
    : L.picks.has(h) ? (isH() ? 6.5 : 5.5) : currentTheme().nodeRadius + 2;
  const d = traceGeometry(source, target, viewport, isH(), { source: clearance(pick.source), target: clearance(hash) });
  if (!d) return '来源或摘取节点位于当前屏幕外';
  // Do not add circular hover halos: a circle already means "published".
  $('#pickTrace').innerHTML = `<path class="pick-provenance" data-source="${esc(pick.source)}" data-picked="${esc(hash)}" d="${d}"/>`;
  return '';
}

// —— 交互 ——
const tip = $('#tip');
function bindUi() {
  document.addEventListener('mousemove', event => {
    if (!event.target.closest?.('.hit')) {
      clearPickTrace();
      if (!tip.contains(event.target)) tip.hidden = true;
    }
  });
  document.addEventListener('mouseleave', () => { clearPickTrace(); tip.hidden = true; });
  const scroll = $('#scroll');
  scroll.addEventListener('scroll', () => {
    const horizontal = isH();
    const pos = horizontal ? scroll.scrollLeft : scroll.scrollTop;
    if (Math.abs(pos - progTarget) > 3) {
      lastUserScroll = performance.now();
      const newest = horizontal ? scrollGeometry(scroll, horizontal).max : 0;
      historyPinned = Math.abs(pos - newest) > 3;
    }
    tip.hidden = true;
    clearPickTrace();
    const d = $('#detail');
    if (d) d.hidden = true;
    updateTlView();
  }, { passive: true });

  const tlEl = $('#timeline');
  let tlDrag = false;
  tlEl.addEventListener('pointerdown', (e) => {
    tlDrag = true;
    try { tlEl.setPointerCapture(e.pointerId); } catch {}
    tlSeek(e.clientX, e.clientY);
    e.preventDefault();
  });
  tlEl.addEventListener('pointermove', (e) => { if (tlDrag) tlSeek(e.clientX, e.clientY); });
  tlEl.addEventListener('pointerup', () => { tlDrag = false; });
  tlEl.addEventListener('pointercancel', () => { tlDrag = false; });

  const hoverHit = (e) => {
    const el = e.target.closest('.hit');
    if (!el) return;
    lastHitHoverAt = performance.timeOrigin + e.timeStamp;
    if (hoveredHit === el && !tip.hidden) return;
    const provenanceHint = showPickTrace(el.dataset.hash);
    const d = new Date(Number(el.dataset.time) * 1000);
    const when = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const tagLine = el.dataset.tags ? `<em>tag: ${esc(el.dataset.tags)}</em>` : '';
    const relations = (el.dataset.relations || '').split('\n').filter(Boolean).map(text=>`<em class="relation-detail">${esc(text)}</em>`).join('');
    tip.innerHTML = `<b>${esc(el.dataset.tag)} · ${esc(el.dataset.hash.slice(0, 7))}</b><span>${esc(el.dataset.subject)}</span><em>${when}</em>${relations}${tagLine}`
      + (provenanceHint ? `<em class="relation-detail">${esc(provenanceHint)}</em>` : '') + '<em>双击查看详情</em>';
    tip.hidden = false;
    const rect = el.getBoundingClientRect();
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let left = rect.right + 12;
    let top = rect.bottom + 6;
    if (left + tw > window.innerWidth - 8) left = rect.left - tw - 12;
    if (left < 8) left = Math.min(rect.right + 12, window.innerWidth - tw - 8);
    if (top + th > window.innerHeight - 8) top = rect.top - th - 6;
    if (top < 8) top = Math.max(8, window.innerHeight - th - 8);
    tip.style.left = `${Math.max(8, left)}px`;
    tip.style.top = `${top}px`;
    hoveredHit = el;
  };
  $('#hits').addEventListener('mouseover', hoverHit);
  // OOPIFs in WebView2 may omit both exit and re-entry events. A real move
  // over the same hit must restore a hover cleared by the shared header.
  $('#hits').addEventListener('mousemove', hoverHit);
  $('#hits').addEventListener('mouseout', (e) => { clearPickTrace(); if (!tip.contains(e.relatedTarget)) tip.hidden = true; });
  window.addEventListener('blur', () => { clearPickTrace(); tip.hidden = true; });
  tip.addEventListener('mouseleave', () => { tip.hidden = true; });

  let hitClickTimer = 0;
  $('#hits').addEventListener('click', (e) => {
    const el = e.target.closest('.hit');
    if (!el || !el.dataset.chain) return;
    clearTimeout(hitClickTimer);
    hitClickTimer = setTimeout(() => {
      setFocus(focusChain === el.dataset.chain ? null : el.dataset.chain);
    }, 220);
  });
  $('#hits').addEventListener('dblclick', (e) => {
    const el = e.target.closest('.hit');
    if (!el) return;
    clearTimeout(hitClickTimer);
    openDetail(el.dataset.hash, el);
  });

  $('#chips').addEventListener('click', (e) => {
    const el = e.target.closest('[data-chain]');
    if (!el) return;
    const id = el.getAttribute('data-chain');
    if (!id) return;
    setFocus(focusChain === id ? null : id);
  });

  document.addEventListener('click', (e) => {
    const d = $('#detail');
    if (d && !d.hidden) {
      if (!d.contains(e.target) && !(e.target.closest && e.target.closest('.hit'))) d.hidden = true;
    }
    if (focusChain && !(e.target.closest && e.target.closest('[data-chain]'))) setFocus(null);
    const menu = $('#repo-menu');
    if (menu && !menu.hidden && !(e.target.closest && e.target.closest('.repo-wrap'))) menu.hidden = true;
  });

  const toggle = $('#mode-toggle');
  toggle.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-mode]');
    if (!btn) return;
    setMode(btn.dataset.mode);
  });

  $('#orient')?.addEventListener('click', () => {
    setOrientation(isH() ? 'v' : 'h');
  });
  $('#orient-toggle')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-orient]');
    if (btn) setOrientation(btn.dataset.orient);
  });

  window.addEventListener('keydown', (e) => {
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    const k = e.key.toLowerCase();
    if (k === 't') setMode(document.documentElement.dataset.mode === 'local' ? 'remote' : 'local');
    else if (k === 'r') doFetch(false);
    else if (k === 'f') {
      const cur = lastData && (lastData.refs.find((x) => x.current) || {}).name;
      const id = cur ? 'h:' + cur : null;
      if (id && knownChains.has(id)) setFocus(focusChain === id ? null : id);
    } else if (e.key === 'Escape') {
      setFocus(null);
      tip.hidden = true;
      const d = $('#detail'); if (d) d.hidden = true;
      const menu = document.getElementById('repo-menu'); if (menu) menu.hidden = true;
    } else if (e.key === 'End') {
      historyPinned = false;
      lastUserScroll = -Infinity;
      if (lastData) render(lastData);
    } else if (e.key.startsWith('Arrow') && focusChain && lastLayout) {
      e.preventDefault();
      const entries = chainEntries(lastLayout);
      const cur = entries.find((x) => x.id === focusChain);
      if (!cur) return;
      const horizontal = isH();
      const prevKey = horizontal ? 'ArrowLeft' : 'ArrowUp';
      const nextKey = horizontal ? 'ArrowRight' : 'ArrowDown';
      const laneKeyDown = horizontal ? 'ArrowDown' : 'ArrowRight';
      const laneKeyUp = horizontal ? 'ArrowUp' : 'ArrowLeft';
      if (e.key === prevKey || e.key === nextKey) {
        const same = entries.filter((x) => x.lane === cur.lane).sort((a, b) => a.t - b.t);
        const i = same.findIndex((x) => x.id === cur.id);
        const j = i + (e.key === prevKey ? -1 : 1);
        if (i >= 0 && j >= 0 && j < same.length) setFocus(same[j].id);
      } else if (e.key === laneKeyDown || e.key === laneKeyUp) {
        const lanes = [...new Set(entries.map((x) => x.lane))].sort((a, b) => a - b);
        const i = lanes.indexOf(cur.lane);
        const j = i + (e.key === laneKeyDown ? 1 : -1);
        if (j < 0 || j >= lanes.length) return;
        const candidates = entries.filter((x) => x.lane === lanes[j]);
        candidates.sort((a, b) => Math.abs(a.t - cur.t) - Math.abs(b.t - cur.t));
        if (candidates[0]) setFocus(candidates[0].id);
      }
    }
  });

  if (!embedded) {
    $('#split-toggle')?.addEventListener('click', () => { location.href = '/split.html'; });
  }
  // 仓库切换
  const repoMenu = $('#repo-menu');
  const openMenu = async () => {
    repoMenu.hidden = false;
    const list = $('#repo-list');
    list.innerHTML = '<div class="repo-menu-title">读取中…</div>';
    try {
      const d = await apiFetch(`${API}/api/repos`, { cache: 'no-store' }).then((r) => r.json());
      list.innerHTML = (d.recent || []).length
        ? d.recent.map((p) => `<button type="button" class="repo-item${p === d.current ? ' current' : ''}" data-path="${esc(p)}" title="${esc(p)}">${esc(p)}</button>`).join('')
        : '<div class="repo-menu-title">还没有最近仓库</div>';
    } catch (error) {
      list.innerHTML = `<div class="repo-menu-title">${esc(error.message)}</div>`;
    }
  };
  async function switchRepo(path) {
    try {
      const d = await apiFetch(`${API}/api/repo`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }) }).then((r) => r.json());
      if (!d.ok) throw new Error(d.error);
      repoMenu.hidden = true;
      repoGeneration++;
      refresh();
      if (embedded) window.parent.postMessage({ type: 'gitty-pane-repo-result', ok: true }, '*');
    } catch (error) {
      if (!embedded) showNotice(error.message);
      if (embedded) window.parent.postMessage({ type: 'gitty-pane-repo-result', ok: false, error: error.message }, '*');
    }
  }
  $('#repo').addEventListener('click', (e) => {
    e.stopPropagation();
    if (repoMenu.hidden) openMenu(); else repoMenu.hidden = true;
  });
  $('#repo-list').addEventListener('click', (e) => {
    const item = e.target.closest('.repo-item');
    if (item && item.dataset.path) switchRepo(item.dataset.path);
  });
  $('#repo-path').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const v = e.target.value.trim();
      if (v) switchRepo(v);
    }
  });
  // 从系统文件管理器选择仓库目录
  $('#repo-browse').addEventListener('click', async (e) => {
    e.stopPropagation();
    const options = { directory: true, multiple: false, title: '选择 Git 仓库' };
    if (lastData && lastData.repo) options.defaultPath = lastData.repo;
    try {
      let picked = null;
      if (window.__TAURI__ && window.__TAURI__.dialog && window.__TAURI__.dialog.open) {
        picked = await window.__TAURI__.dialog.open(options);
      } else {
        const inv = (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke)
          || (window.__TAURI__ && (window.__TAURI__.core?.invoke || window.__TAURI__.invoke));
        if (inv) picked = await inv('plugin:dialog|open', { options });
      }
      if (embedded) picked = await new Promise((resolvePick, rejectPick) => {
        const requestId = Math.random().toString(36).slice(2);
        const timer = setTimeout(() => { window.removeEventListener('message', receivePick); rejectPick(Error('File picker timed out')); }, 30000);
        const receivePick = event => {
          if (event.source !== window.parent || event.data?.type !== 'gitty-pane-picked' || event.data.requestId !== requestId) return;
          clearTimeout(timer); window.removeEventListener('message', receivePick);
          if (event.data.error) rejectPick(Error(event.data.error)); else resolvePick(event.data.path);
        };
        window.addEventListener('message', receivePick);
        window.parent.postMessage({ type: 'gitty-pane-browse', pane, requestId, options }, '*');
      });
      const path = Array.isArray(picked) ? picked[0] : picked;
      if (typeof path === 'string' && path) switchRepo(path);
      else if (!isTauri && !embedded) {
        $('#repo-path').focus();
        showNotice('浏览器版请手动输入仓库路径');
      }
    } catch (err) {
      showNotice(err && err.message ? err.message : String(err));
      console.error(err);
    }
  });

  // fetch
  let autoTimer = 0, autoOn = false, autoLastRepo = null, fetchingRepo = null, pendingAuto = false;
  scheduleAutoFetch = repo => {
    if (autoOn && repo && repo !== autoLastRepo) { autoLastRepo = repo; queueMicrotask(() => doFetch(false)); }
  };
  async function doFetch(verbose = true) {
    if (remoteBusy) {
      if (!verbose && lastData?.repo !== fetchingRepo) pendingAuto = true;
      return;
    }
    fetchingRepo = lastData?.repo;
    let fetchSucceeded = false;
    if (embedded) window.parent.postMessage({ type: 'gitty-pane-fetch', pane, state: 'start' }, '*');
    remoteBusy = true;
    remoteDetail = ''; remoteTransport = '';
    const badge = $('#remote-status');
    badge.textContent = '检查远端…'; badge.dataset.state = 'checking';
    badge.title = '正在检查远端更新';
    $('#status').dataset.remote = 'checking'; $('#status').title = badge.title;
    reportPaneState(lastData);
    try {
      const d = await apiFetch(`${API}/api/fetch`, { method: 'POST', signal: AbortSignal.timeout(190000) }).then((r) => r.json());
      fetchSucceeded = !!d.ok;
      if (d.ok) clientFetchFailure = null;
      await refresh(); // A failed remote must not hide another remote's new refs.
      const recovered = (d.remotes || []).filter(r => r.fallback && r.ok).map(r => r.remote);
      const recovery = recovered.length ? `${recovered.join('、')}：SSH 失败，已通过 HTTPS 完成 fetch（远程地址未修改）` : '';
      const summary = d.ok ? (recovery || '已 fetch') : [recovery, d.error].filter(Boolean).join('\n');
      remoteDetail = [d.repo, summary].filter(Boolean).join('\n');
      remoteTransport = recovered.length ? 'https-fallback' : '';
      if (!d.ok) throw new Error(summary);
      if (verbose || recovered.length) showNotice(summary, recovered.length ? 8000 : 2600);
    } catch (error) {
      const msg = String(error.message || error);
      const hint = /ssh|could not read|permission denied|resolve host|connection timed out|network is unreachable|proxy/i.test(msg)
        ? '（检查 SSH 密钥 / 网络 / 代理）'
        : '';
      clientFetchFailure = { repo: fetchingRepo, time: Date.now(), error: msg };
      remoteDetail = msg + hint;
      showNotice(msg + hint, 10000);
      console.error(error);
    }
    finally {
      remoteBusy = false;
      if (embedded) window.parent.postMessage({ type: 'gitty-pane-fetch', pane, state: 'end', ok: fetchSucceeded, detail: remoteDetail }, '*');
      updateRemoteStatus(lastData);
      reportPaneState(lastData);
      if (pendingAuto && autoOn) { pendingAuto = false; queueMicrotask(() => doFetch(false)); }
    }
  }
  window.__gittyFetch = () => doFetch(true);
  function setAuto(on) {
    autoOn = on;
    document.documentElement.dataset.autoFetch = on ? 'on' : 'off';
    try { localStorage.setItem('gitty-auto-fetch', on ? '1' : '0'); } catch {}
    clearInterval(autoTimer);
    autoTimer = on ? setInterval(() => { if (lastData?.ok) doFetch(false); }, 60_000) : 0;
    autoLastRepo = null;
    if (on) scheduleAutoFetch(lastData?.repo);
    updateRemoteStatus(lastData);
  }
  window.__gittySetAuto = setAuto;
  try { setAuto(!embedded && localStorage.getItem('gitty-auto-fetch') !== '0'); } catch { setAuto(!embedded); }

  const styleBtn = $('#style-toggle');
  if (styleBtn) {
    styleBtn.addEventListener('click', () => {
      applyStyle(currentThemeName() === 'bauhaus' ? 'default' : 'bauhaus');
    });
  }
  syncStyleButton();
  if (embedded) {
    window.addEventListener('message', event => {
      if (event.source !== window.parent || event.data?.type !== 'gitty-pane-command') return;
      const { command, value } = event.data;
      if (command === 'fetch') doFetch(true);
      else if (command === 'auto' && autoOn !== !!value) setAuto(!!value);
      else if (command === 'orient' && (value === 'h' || value === 'v')) setOrientation(value);
      else if (command === 'style' && (value === 'default' || value === 'bauhaus')) applyStyle(value);
      else if (command === 'refresh') refresh();
      else if (command === 'clear-hover' && (!Number.isFinite(value) || value >= lastHitHoverAt)) { clearPickTrace(); tip.hidden = true; }
      else if (command === 'scroll') seekScroll(value);
      else if (command === 'scroll-state') { lastTimelineReport = ''; reportTimeline(); }
      else if (command === 'mode' && ['local', 'remote'].includes(value)) setMode(value);
      else if (command === 'switch-repo' && typeof value === 'string') switchRepo(value);
      else if (command === 'key' && ['t', 'f', 'r', 'Escape'].includes(value))
        window.dispatchEvent(new KeyboardEvent('keydown', { key: value }));
      else if (command === 'fold') setFold(value);
    });
    document.addEventListener('pointerdown', () => window.parent.postMessage({ type: 'gitty-pane-activity', pane }, '*'));
    document.addEventListener('pointerover', event => window.parent.postMessage({ type: 'gitty-pane-pointer', pane, at: performance.timeOrigin + event.timeStamp }, '*'));
    window.parent.postMessage({ type: 'gitty-pane-ui-ready', pane }, '*');
  }

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (lastData) render(lastData); }, 80);
  });

  bindNativeResize();

  placeTimeline();
  updateOrientButton();
  setMode(document.documentElement.dataset.mode || 'local');
}

function placeTimeline() {
  const tl = $('#timeline');
  if (isH()) document.querySelector('header').insertBefore(tl, document.querySelector('.h-right'));
  else $('#graph').appendChild(tl);
}
function setFold(next) {
  foldMerged = !!next;
  if (lastData) render(lastData);
  showNotice(foldMerged ? '已隐藏已删除分支' : '已显示已删除分支');
}
// 供 Linux 托盘菜单通过 eval 调用
window.__gittySetFold = setFold;
function updateOrientButton() {
  const btn = $('#orient');
  if (btn) {
    btn.textContent = isH() ? '竖' : '横';
    btn.title = isH() ? '切换到竖版' : '切换到横版';
  }
  const toggle = $('#orient-toggle');
  if (!toggle) return;
  toggle.dataset.active = orientation;
  toggle.querySelectorAll('button[data-orient]').forEach((b) => {
    const on = b.dataset.orient === orientation;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  });
}
function setOrientation(next) {
  if (next !== orientation || embedded) { historyPinned = false; lastUserScroll = -Infinity; progTarget = -1; }
  orientation = next;
  if (!embedded) try { localStorage.setItem('gitty-orient', next); } catch {}
  document.documentElement.dataset.orient = next;
  placeTimeline();
  updateOrientButton();
  if (isTauri) {
    const api = window.__TAURI__;
    const inv = api && (api.core?.invoke || api.invoke);
    if (inv) inv('set_orientation', { orientation: next }).catch((e) => console.error(e));
  }
  if (lastData) render(lastData);
}
// 供 Linux 托盘菜单通过 eval 调用
window.__gittySetOrientation = setOrientation;

function setMode(mode) {
  clearPickTrace();
  $('#tip').hidden = true;
  document.documentElement.dataset.mode = mode;
  const toggle = $('#mode-toggle');
  paintMode(toggle, mode);
  if (embedded) window.parent.postMessage({ type: 'gitty-pane-mode', mode }, '*');
  // 两套视角的名字/当前分支标记靠 CSS 显隐，切换后重新量一次
  if (isH()) requestAnimationFrame(() => {
    fitHorizontalChips(lastLayout ? lastLayout.svgW : 0);
    if (lastLayout) {
      const expandedW = expandSvgForChips(lastLayout.svgW, lastLayout.svgH);
      if (expandedW) lastLayout.svgW = expandedW;
    }
    placeHorizontalCones();
    placeRefTicks();
  });
  else if (lastLayout) requestAnimationFrame(() => { fitVerticalChips(lastLayout.svgW); placeRefTicks(); });
}

function syncStyleButton() {
  const btn = $('#style-toggle');
  if (!btn) return;
  const bauhaus = currentThemeName() === 'bauhaus';
  btn.textContent = bauhaus ? '原版' : '包豪斯';
  btn.title = bauhaus ? '切换到原版风格' : '切换到包豪斯风格';
  btn.dataset.style = bauhaus ? 'bauhaus' : 'default';
}

window.__gittySetStyle = style => applyStyle(style);

function applyStyle(style, persist = true) {
  applyTheme(style, persist);
  syncStyleButton();
  // 调色板、节点/玻璃带/标签的 JS 内联样式也要按主题重算
  chainColors.clear();
  if (lastData) render(lastData);
}

let remoteBusy = false, remoteDetail = '', remoteTransport = '';
let scheduleAutoFetch = () => {};
let clientFetchFailure = null;
function updateRemoteStatus(data) {
  const badge = $('#remote-status');
  if (!badge || remoteBusy) return;
  let state = data?.remoteSync;
  if (clientFetchFailure && clientFetchFailure.repo === data?.repo && clientFetchFailure.time > (state?.checkedAt || 0)) {
    state = { ...state, ok: false, error: clientFetchFailure.error };
  }
  const stamp = time => time ? new Date(time).toLocaleTimeString('zh-CN', { hour12: false }) : '尚无';
  if (!state) {
    badge.textContent = '远端未检查'; badge.dataset.state = 'unknown';
    badge.title = '当前显示本地保存的远端快照；后台每 60 秒自动检查，R 立即刷新远端。';
  } else if (!state.ok) {
    badge.textContent = '远端检查失败'; badge.dataset.state = 'error';
    badge.title = `远端状态可能过期；上次成功：${stamp(state.lastSuccessAt)}\n${state.error || ''}`;
  } else if (!state.remotes?.some(r => !r.skipped)) {
    badge.textContent = '无可检查远端'; badge.dataset.state = 'unknown';
    badge.title = '没有远程仓库，或所有远程仓库均设置为跳过 fetch。';
  } else {
    badge.textContent = '远端已检查'; badge.dataset.state = 'ok';
    badge.title = `最近成功检查：${new Date(state.checkedAt).toLocaleString()}。圆圈表示该远端快照已包含提交；不是推送按钮。`;
  }
  if (remoteTransport && remoteDetail) badge.title += '\n' + remoteDetail;
  $('#status').dataset.remote = badge.dataset.state;
  $('#status').dataset.transport = remoteTransport;
  $('#status').title = badge.title;
}

let lastPaneState = '';
function reportPaneState(data, error = '') {
  if (!embedded) return;
  const state = { repo: data?.repo || '', error, remote: $('#status').dataset.remote || 'unknown', title: $('#status').title };
  const key = JSON.stringify(state);
  if (key === lastPaneState) return;
  lastPaneState = key;
  window.parent.postMessage({ type: 'gitty-pane-repo', ...state }, '*');
}
let refreshInFlight = null;
let refreshQueued = false;
let repoGeneration = 0;
function refresh() {
  if (refreshInFlight) { refreshQueued = true; return refreshInFlight; }
  refreshInFlight = refreshOnce().finally(() => {
    refreshInFlight = null;
    if (refreshQueued) { refreshQueued = false; refresh(); }
  });
  return refreshInFlight;
}
async function refreshOnce() {
  const generation = repoGeneration;
  try {
    const data = await apiFetch(`${API}/api/graph`, { cache: 'no-store' }).then((r) => r.json());
    if (generation !== repoGeneration) return;
    if (!data.ok) throw new Error(data.error);
    // 数据没变就不重绘：避免每 2.2 秒重建 SVG 导致时间轴/图层周期性闪烁
    const same = lastData
      && typeof data.graphKey === 'string'
      && data.graphKey === lastData.graphKey
      && data.repo === lastRepo
      && (!data.commits.length || (lastLayout?.viewportW === $('#scroll').clientWidth
        && lastLayout?.viewportH === $('#scroll').clientHeight));
    lastRevision = data.revision;
    if (data.repo !== lastRepo) { historyPinned = false; lastUserScroll = -Infinity; progTarget = -1; }
    lastRepo = data.repo;
    if (same) {
      lastData = data;
      updateWt(data);
      scrollToNewest();
    } else {
      render(data);
    }
    updateRemoteStatus(data);
    scheduleAutoFetch(data.repo);
    $('#status').className = 'status';
    $('#status').title = $('#remote-status')?.title || '已连接';
    $('#status').dataset.remote = $('#remote-status')?.dataset.state || 'unknown';
    reportPaneState(data);
  } catch (error) {
    if (generation !== repoGeneration) return;
    $('#status').className = 'status offline';
    $('#status').title = error.message;
    reportPaneState(lastData, error.message);
    if (!lastData) {
      const empty = $('#empty');
      empty.hidden = false;
      empty.innerHTML = `<div class="empty-title">${connection.error ? '本地服务未能启动' : '点击上方路径框选择一个 Git 仓库'}</div><div class="empty-hint">${esc(error.message)}</div>`;
      $('#graph').hidden = true;
      $('#timeline').hidden = true;
      tlGeom = { len: 0, view: 0, total: 0 }; reportTimeline();
      $('#repo-label').textContent = '选择 Git 仓库';
      $('#repo').classList.add('needs-repo');
    }
    console.error(error);
  }
}

bindUi();
// Linux 首次 map 后 WM 可能覆盖掉窗口尺寸，页面加载完再确认一次当前方向；
// Windows/macOS 维持原来的「仅竖版启动时重新定位」行为。
const isLinuxTauri = document.documentElement.classList.contains('tauri-linux');
if (isTauri && (orientation === 'v' || isLinuxTauri || document.documentElement.classList.contains('tauri-windows'))) {
  const api = window.__TAURI__;
  const inv = api && (api.core?.invoke || api.invoke);
  if (inv) inv('set_orientation', { orientation }).catch(() => {});
}
// 同步系统托盘里的“隐藏已删除分支”勾选状态
if (isTauri) {
  const api = window.__TAURI__;
  const inv = api && (api.core?.invoke || api.invoke);
  if (inv) {
    inv('get_fold').then((folded) => {
      if (typeof folded === 'boolean' && folded !== foldMerged) {
        foldMerged = folded;
        if (lastData) render(lastData);
      }
    }).catch(() => {});
  }
}
refresh();
setInterval(() => { if (!document.hidden) refresh(); }, 2200);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
