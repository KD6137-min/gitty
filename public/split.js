// One native window, two independently authenticated repository panels and shared controls.
const $ = id => document.getElementById(id);
const invoke = window.__TAURI__?.core?.invoke || window.__TAURI_INTERNALS__?.invoke;
const connection = invoke ? await invoke('get_server_connection').catch(error => ({ error: String(error) }))
  : { url: location.origin, token: '' };
const frames = { left: $('left'), right: $('right') };
const origin = connection.error ? location.origin : new URL(connection.url).origin;
const ready = new Set();
const checking = new Set();
const health = { left: '未检查', right: '未检查' };
let activePane = 'left';
let orientation = localStorage.getItem('gitty-orient') === 'v' ? 'v' : 'h';
let style = localStorage.getItem('gitty-style') === 'bauhaus' ? 'bauhaus' : 'default';
let auto = localStorage.getItem('gitty-auto-fetch') !== '0';
const panes = $('panes'), divider = $('divider');
let ratio = Number(localStorage.getItem('gitty-split-ratio')) || 50;
function paintHealth() {
  const el = $('health');
  el.textContent = `左 ${health.left} · 右 ${health.right}`;
  el.title = `左：${health.left}\n右：${health.right}`;
  el.dataset.state = Object.values(health).some(value => value === '失败') ? 'error' : 'ok';
  $('fetch').classList.toggle('busy', checking.size > 0);
  $('fetch').textContent = checking.size ? 'FETCH…' : 'FETCH';
}
function command(pane, name, value) {
  if (ready.has(pane)) frames[pane].contentWindow.postMessage({ type: 'gitty-pane-command', command: name, value }, origin);
}
function broadcast(name, value) { for (const pane of Object.keys(frames)) command(pane, name, value); }
function setRatio(value) {
  ratio = Math.max(28, Math.min(72, value));
  const vertical = orientation === 'v';
  $('left-pane').style.width = vertical ? '100%' : `calc((100% - 7px) * ${ratio / 100})`;
  $('right-pane').style.width = vertical ? '100%' : `calc((100% - 7px) * ${(100-ratio) / 100})`;
  $('left-pane').style.height = vertical ? `calc((100% - 7px) * ${ratio / 100})` : '100%';
  $('right-pane').style.height = vertical ? `calc((100% - 7px) * ${(100-ratio) / 100})` : '100%';
  divider.setAttribute('aria-valuenow', String(Math.round(ratio)));
  divider.setAttribute('aria-orientation', vertical ? 'horizontal' : 'vertical');
}
function setOrientation(next, updateNative = true) {
  if (next !== 'h' && next !== 'v') return;
  orientation = next;
  localStorage.setItem('gitty-orient', next);
  panes.classList.toggle('vertical', next === 'v');
  $('orientation').querySelectorAll('button').forEach(button => {
    const on = button.dataset.orient === next;
    button.classList.toggle('on', on); button.setAttribute('aria-pressed', String(on));
  });
  setRatio(ratio);
  broadcast('orient', next);
  if (updateNative && invoke) invoke('set_orientation', { orientation: next }).catch(console.error);
}
function setStyle(next) {
  style = next;
  document.documentElement.dataset.style = next;
  localStorage.setItem('gitty-style', next);
  $('style').textContent = next === 'bauhaus' ? '原版' : '包豪斯';
  broadcast('style', next);
}
function setAuto(next) {
  auto = !!next;
  localStorage.setItem('gitty-auto-fetch', auto ? '1' : '0');
  $('auto').classList.toggle('on', auto);
  $('auto').setAttribute('aria-pressed', String(auto));
  broadcast('auto', auto);
}
window.__gittySetOrientation = next => setOrientation(next, false); // Native tray and reset.
window.__gittySetFold = next => broadcast('fold', next);
setOrientation(orientation);
setStyle(style);
setAuto(auto);
paintHealth();
if (connection.error) {
  const message = document.createElement('div'); message.id = 'error';
  message.textContent = `Gitty server: ${connection.error}`;
  panes.replaceChildren(message);
} else {
  window.addEventListener('message', async event => {
    if (event.origin !== origin) return;
    const pane = Object.keys(frames).find(key => frames[key].contentWindow === event.source);
    if (!pane) return;
    if (event.data?.type === 'gitty-pane-ready') {
      ready.delete(pane); checking.delete(pane); health[pane] = '未检查'; paintHealth();
      event.source.postMessage({ type: 'gitty-pane-connection', connection }, origin);
    } else if (event.data?.type === 'gitty-pane-ui-ready') {
      ready.add(pane);
      command(pane, 'orient', orientation); command(pane, 'style', style); command(pane, 'auto', auto);
      $('fetch').disabled = ready.size < 2;
    } else if (event.data?.type === 'gitty-pane-fetch') {
      if (event.data.state === 'start') { checking.add(pane); health[pane] = '检查中'; }
      else if (event.data.state === 'end') { checking.delete(pane); health[pane] = event.data.ok ? '已更新' : '失败';
        $(`${pane}-pane`).title = event.data.detail || ''; }
      paintHealth();
    } else if (event.data?.type === 'gitty-pane-activity') {
      activePane = pane; $('graph-key').open = false;
    } else if (event.data?.type === 'gitty-pane-browse') {
      let path = null, error = '';
      try {
        if (!invoke) throw Error('请在上方输入仓库路径');
        path = await invoke('plugin:dialog|open', { options: event.data.options });
      } catch (e) { error = String(e); }
      event.source.postMessage({ type: 'gitty-pane-picked', requestId: event.data.requestId, path, error }, origin);
    }
  });
  $('fetch').disabled = true;
  for (const [pane, frame] of Object.entries(frames)) frame.src = `${connection.url}/?pane=${pane}&embedded=1&fold=1`;
}
$('fetch').onclick = () => { if (ready.size !== 2 || checking.size) return; checking.add('left'); checking.add('right'); paintHealth(); broadcast('fetch'); };
$('auto').onclick = () => setAuto(!auto);
$('style').onclick = () => setStyle(style === 'bauhaus' ? 'default' : 'bauhaus');
$('orientation').onclick = event => { const next = event.target.closest('button[data-orient]')?.dataset.orient; if (next) setOrientation(next); };
$('single').onclick = () => { location.href = '/index.html'; };
document.addEventListener('pointerdown', event => { if (!$('graph-key').contains(event.target)) $('graph-key').open = false; }, true);
window.addEventListener('keydown', event => {
  if (event.key === 'Escape') $('graph-key').open = false;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName) || event.ctrlKey || event.metaKey || event.altKey) return;
  if (['t', 'f', 'r'].includes(event.key.toLowerCase())) command(activePane, 'key', event.key.toLowerCase());
});
for (const [pane, frame] of Object.entries(frames)) frame.addEventListener('pointerdown', () => { activePane = pane; });
setRatio(ratio);
divider.addEventListener('pointerdown', event => { divider.setPointerCapture(event.pointerId); event.preventDefault(); });
divider.addEventListener('pointermove', event => {
  if (!divider.hasPointerCapture(event.pointerId)) return;
  const box = panes.getBoundingClientRect();
  setRatio(orientation === 'v'
    ? (event.clientY - box.top) / (panes.clientHeight - divider.offsetHeight) * 100
    : (event.clientX - box.left) / (panes.clientWidth - divider.offsetWidth) * 100);
});
divider.addEventListener('pointerup', () => localStorage.setItem('gitty-split-ratio', String(ratio)));
divider.addEventListener('keydown', event => {
  const direction = orientation === 'v' ? { ArrowUp: -5, ArrowDown: 5 } : { ArrowLeft: -5, ArrowRight: 5 };
  if (!(event.key in direction)) return;
  event.preventDefault(); setRatio(ratio + direction[event.key]);
  localStorage.setItem('gitty-split-ratio', String(ratio));
});