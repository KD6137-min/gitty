// Split mode only composes graph views; the UI and material are shared with index.html.
import { bindPaneTimeline } from './pane-timeline.mjs';
import { timelineColumns } from './workspace-layout.mjs';
import { initPlatform, mountHeader, applyTheme, paintMode, bindNativeResize } from './ui-shell.mjs';
initPlatform();
mountHeader(true);
bindNativeResize();
const $ = id => document.getElementById(id);
const invoke = window.__TAURI__?.core?.invoke || window.__TAURI_INTERNALS__?.invoke;
const connection = invoke ? await invoke('get_server_connection').catch(error => ({ error: String(error) }))
  : { url: location.origin, token: '' };
const frames = { left: $('left'), right: $('right') };
const origin = connection.error ? location.origin : new URL(connection.url).origin;
const ready = new Set();
const repoState = { left: {}, right: {} };
const modeState = { left: 'local', right: 'local' };
let activePane = 'left';
let orientation = localStorage.getItem('gitty-orient') === 'v' ? 'v' : 'h';
let style = document.documentElement.dataset.style === 'bauhaus' ? 'bauhaus' : 'default';
let auto = localStorage.getItem('gitty-auto-fetch') !== '0';
let folded = true;
const panes = $('panes'), divider = $('divider');
let ratio = Number(localStorage.getItem('gitty-split-ratio')) || 50;
function command(pane, name, value) {
  if (ready.has(pane)) frames[pane].contentWindow.postMessage({ type: 'gitty-pane-command', command: name, value }, origin);
}
function broadcast(name, value) { for (const pane of Object.keys(frames)) command(pane, name, value); }
const timelines = Object.fromEntries(Object.keys(frames).map(pane => [pane,
  bindPaneTimeline($(`timeline-${pane}`), position => { selectPane(pane); command(pane, 'scroll', position); })]));
const navigation = document.querySelector('.split-navigation');
let timelineLayoutFrame = 0;
function layoutTimelines() {
  if (timelineLayoutFrame) cancelAnimationFrame(timelineLayoutFrame);
  timelineLayoutFrame = 0;
  // Stacked panes have no shared X boundary; keep their header tracks balanced.
  if (orientation === 'v') { navigation.style.removeProperty('--left-timeline-width'); return; }
  const rightPane = $('right-pane');
  if (!rightPane) return; // The connection-error view has no panes.
  const { left } = timelineColumns({
    boundary: rightPane.getBoundingClientRect().left,
    start: $('timeline-left').getBoundingClientRect().left,
    end: navigation.getBoundingClientRect().right,
    gap: parseFloat(getComputedStyle(navigation).columnGap) || 0,
  });
  const width = `${left}px`;
  if (navigation.style.getPropertyValue('--left-timeline-width') !== width)
    navigation.style.setProperty('--left-timeline-width', width);
}
function scheduleTimelineLayout() {
  if (!timelineLayoutFrame) timelineLayoutFrame = requestAnimationFrame(layoutTimelines);
}
// Observe actual geometry, including repo-name/font/theme changes. Do not
// resize the header or move the shared right controls to align the timelines.
// ResizeObserver runs before paint: align immediately when async repo/font
// updates change the header, instead of leaving the old split for one frame.
const timelineResize = new ResizeObserver(layoutTimelines);
for (const element of [panes, navigation, document.querySelector('.h-left'), document.querySelector('.h-right'), document.querySelector('[data-view-pane="left"]')]) timelineResize.observe(element);
document.fonts.ready.then(scheduleTimelineLayout);
function setRatio(value) {
  ratio = Math.max(28, Math.min(72, value));
  const vertical = orientation === 'v';
  panes.style.setProperty('--split-ratio', `${ratio}%`);
  $('left-pane').style.width = vertical ? '100%' : `${ratio}%`;
  $('right-pane').style.width = vertical ? '100%' : `${100 - ratio}%`;
  $('left-pane').style.height = vertical ? `${ratio}%` : '100%';
  $('right-pane').style.height = vertical ? `${100 - ratio}%` : '100%';
  divider.setAttribute('aria-valuenow', String(Math.round(ratio)));
  divider.setAttribute('aria-orientation', vertical ? 'horizontal' : 'vertical');
  scheduleTimelineLayout();
}
function setOrientation(next) {
  if (next !== 'h' && next !== 'v') return;
  orientation = next;
  document.documentElement.dataset.orient = next;
  localStorage.setItem('gitty-orient', next);
  panes.classList.toggle('vertical', next === 'v');
  setRatio(ratio); broadcast('orient', next);
  if (invoke) invoke('set_orientation', { orientation: next }).catch(console.error);
}
function setStyle(next) { style = applyTheme(next); broadcast('style', style); scheduleTimelineLayout(); }
function setAuto(next) {
  auto = !!next;
  localStorage.setItem('gitty-auto-fetch', auto ? '1' : '0');
  document.documentElement.dataset.autoFetch = auto ? 'on' : 'off';
  broadcast('auto', auto);
}
function paintStatus(pane) {
  const state = repoState[pane], dot = $(`status-${pane}`);
  dot.className = state.error ? 'status offline' : 'status';
  dot.dataset.remote = state.remote || 'unknown';
  dot.title = state.error || state.title || '正在连接';
}
window.__gittySetOrientation = setOrientation;
window.__gittySetStyle = setStyle;
window.__gittySetAuto = setAuto;
window.__gittyFetch = () => broadcast('fetch');
window.__gittySetFold = next => { folded = !!next; broadcast('fold', folded); };
setOrientation(orientation); setStyle(style); setAuto(auto);
if (invoke) invoke('get_fold').then(window.__gittySetFold).catch(console.error);
if (connection.error) {
  const message = document.createElement('div'); message.id = 'error';
  message.textContent = `Gitty server: ${connection.error}`; panes.replaceChildren(message);
} else {
  window.addEventListener('message', async event => {
    if (event.origin !== origin) return;
    const pane = Object.keys(frames).find(key => frames[key].contentWindow === event.source);
    if (!pane) return;
    if (event.data?.type === 'gitty-pane-ready') {
      ready.delete(pane); repoState[pane] = {}; timelines[pane].update({}); paintRepo(); paintStatus(pane);
      event.source.postMessage({ type: 'gitty-pane-connection', connection }, origin);
    } else if (event.data?.type === 'gitty-pane-ui-ready') {
      ready.add(pane);
      command(pane, 'orient', orientation); command(pane, 'style', style);
      command(pane, 'mode', modeState[pane]); command(pane, 'fold', folded); command(pane, 'auto', auto); command(pane, 'scroll-state');
    } else if (event.data?.type === 'gitty-pane-scroll') {
      timelines[pane].update(event.data.state);
    } else if (event.data?.type === 'gitty-pane-mode' && ready.has(pane)) {
      const mode = event.data.mode;
      if (mode === 'local' || mode === 'remote') { modeState[pane] = mode; paintMode($(`mode-${pane}`), mode); }
    } else if (event.data?.type === 'gitty-pane-activity') {
      selectPane(pane); closeRepo();
    } else if (event.data?.type === 'gitty-pane-pointer') {
      command(pane === 'left' ? 'right' : 'left', 'clear-hover', event.data.at);
    } else if (event.data?.type === 'gitty-pane-repo') {
      repoState[pane] = event.data; paintRepo(); paintStatus(pane);
    } else if (event.data?.type === 'gitty-pane-repo-result') {
      if (event.data.ok) { if (pane === activePane) closeRepo(); }
      else { selectPane(pane); $('repo-menu').hidden = false; showRepoNotice(event.data.error); }
    } else if (event.data?.type === 'gitty-pane-browse') {
      let path = null, error = '';
      try {
        if (!invoke) throw Error('请在上方输入仓库路径');
        path = await invoke('plugin:dialog|open', { options: event.data.options });
      } catch (e) { error = String(e); }
      event.source.postMessage({ type: 'gitty-pane-picked', requestId: event.data.requestId, path, error }, origin);
    }
  });
  for (const [pane, frame] of Object.entries(frames)) frame.src = `${connection.url}/?pane=${pane}&embedded=1&fold=1`;
}
for (const pane of Object.keys(frames)) {
  $(`mode-${pane}`).onclick = event => {
    const mode = event.target.closest('button[data-mode]')?.dataset.mode;
    if (mode) { selectPane(pane); command(pane, 'mode', mode); }
  };
}
$('single').onclick = () => { location.href = '/index.html'; };
// WebView2's cross-origin child sometimes misses mouseout when the pointer
// returns to native draggable chrome. Parent mousemove still arrives, so the
// shared header explicitly clears both pane hovers instead of leaving a trace.
function clearPaneHover(event) {
  if (event.target?.closest?.('iframe')) return;
  // Timestamp the original event across processes. An old queued header move
  // must not erase a newer hover that has already entered a child WebView.
  broadcast('clear-hover', performance.timeOrigin + event.timeStamp);
}
document.addEventListener('mousemove', clearPaneHover);
document.addEventListener('mouseleave', clearPaneHover);
window.addEventListener('blur', clearPaneHover);
document.addEventListener('pointerdown', event => { if (!event.target.closest('.repo-wrap')) closeRepo(); }, true);
window.addEventListener('keydown', event => {
  if (event.key === 'Escape') closeRepo();
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName) || event.ctrlKey || event.metaKey || event.altKey) return;
  if (['t', 'f', 'r'].includes(event.key.toLowerCase())) command(activePane, 'key', event.key.toLowerCase());
});
divider.addEventListener('pointerdown', event => { divider.setPointerCapture(event.pointerId); event.preventDefault(); });
divider.addEventListener('pointermove', event => {
  if (!divider.hasPointerCapture(event.pointerId)) return;
  const box = panes.getBoundingClientRect();
  setRatio(orientation === 'v' ? (event.clientY - box.top) / panes.clientHeight * 100 : (event.clientX - box.left) / panes.clientWidth * 100);
});
divider.addEventListener('pointerup', () => localStorage.setItem('gitty-split-ratio', String(ratio)));
divider.addEventListener('keydown', event => {
  const direction = orientation === 'v' ? { ArrowUp: -5, ArrowDown: 5 } : { ArrowLeft: -5, ArrowRight: 5 };
  if (!(event.key in direction)) return;
  event.preventDefault(); setRatio(ratio + direction[event.key]);
  localStorage.setItem('gitty-split-ratio', String(ratio));
});
// One compact repository picker for the active pane, authenticated on the native host.
function paintRepo() {
  const state = repoState[activePane];
  $('repo-side').textContent = activePane === 'left' ? '左' : '右';
  $('repo-label').textContent = state.repo?.replaceAll('\\', '/').split('/').filter(Boolean).pop() || '选择仓库';
  $('repo').title = `${activePane === 'left' ? '左仓' : '右仓'}：${state.repo || '尚未选择'}${state.error ? '\n' + state.error : ''}`;
  document.querySelectorAll('[data-pane]').forEach(button => {
    const on = button.dataset.pane === activePane;
    button.classList.toggle('on', on); button.setAttribute('aria-pressed', String(on));
  });
}
function selectPane(pane) { activePane = pane; paintRepo(); }
function closeRepo() { $('repo-menu').hidden = true; $('repo').setAttribute('aria-expanded', 'false'); }
function showRepoNotice(text) { $('repo-notice').textContent = text; $('repo-notice').hidden = !text; }
let pickerRequest = 0;
async function openRepo() {
  $('repo-menu').hidden = false; $('repo').setAttribute('aria-expanded', 'true');
  showRepoNotice('');
  const target = activePane, request = ++pickerRequest;
  $('repo-list').textContent = '读取中…';
  try {
    const response = await fetch(`${connection.url}/api/repos?pane=${target}`, {
      cache: 'no-store', headers: connection.token ? { 'X-Gitty-Token': connection.token } : {}, signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw Error(`读取仓库失败（HTTP ${response.status}）`);
    const data = await response.json();
    if (request !== pickerRequest || target !== activePane) return;
    $('repo-list').replaceChildren(...(data.recent || []).map(path => {
      const button = document.createElement('button'); button.type = 'button';
      button.className = 'repo-item'; button.textContent = path; button.title = path; button.classList.toggle('current', path === data.current);
      button.onclick = () => command(target, 'switch-repo', path);
      return button;
    }));
  } catch (error) { if (request === pickerRequest) showRepoNotice(error.message); }
}
$('repo').onclick = () => { if ($('repo-menu').hidden) openRepo(); else closeRepo(); };
document.querySelector('.repo-targets').onclick = event => {
  const pane = event.target.closest('[data-pane]')?.dataset.pane;
  if (pane) { selectPane(pane); openRepo(); }
};
$('repo-path').onkeydown = event => {
  if (event.key === 'Enter' && event.target.value.trim()) command(activePane, 'switch-repo', event.target.value.trim());
};
$('repo-browse').onclick = async () => {
  const target = activePane;
  try {
    if (!invoke) { $('repo-path').focus(); showRepoNotice('浏览器预览请输入仓库路径'); return; }
    const options = { directory: true, multiple: false, title: '选择 Git 仓库', ...(repoState[target].repo ? { defaultPath: repoState[target].repo } : {}) };
    const picked = await invoke('plugin:dialog|open', { options });
    const path = Array.isArray(picked) ? picked[0] : picked;
    if (path) command(target, 'switch-repo', path);
  } catch (error) { showRepoNotice(String(error)); }
};
paintRepo();
