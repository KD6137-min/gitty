// A single native window, with two sandboxed repository views and one Node service.
const $ = id => document.getElementById(id);
const invoke = window.__TAURI__?.core?.invoke || window.__TAURI_INTERNALS__?.invoke;
const connection = invoke ? await invoke('get_server_connection').catch(error => ({ error: String(error) }))
  : { url: location.origin, token: '' };
if (connection.error) {
  const message = document.createElement('div');message.id = 'error';message.textContent = `Gitty server: ${connection.error}`;
  $('panes').replaceChildren(message);
} else {
  const origin = new URL(connection.url).origin;
  const frames = { left: $('left'), right: $('right') };
  window.addEventListener('message', async event => {
    if (event.origin !== origin || !Object.values(frames).some(f => f.contentWindow === event.source)) return;
    if (event.data?.type === 'gitty-pane-ready') {
      event.source.postMessage({ type: 'gitty-pane-connection', connection }, origin);
    } else if (event.data?.type === 'gitty-pane-browse') {
      let path = null, error = '';
      try {
        if (!invoke) throw Error('Type the repository path in the field above');
        path = await invoke('plugin:dialog|open', { options: event.data.options });
      } catch (e) { error = String(e); }
      event.source.postMessage({ type: 'gitty-pane-picked', requestId: event.data.requestId, path, error }, origin);
    }
  });
  for (const [pane, frame] of Object.entries(frames)) frame.src = `${connection.url}/?pane=${pane}&embedded=1&fold=1`;
  if (invoke) invoke('set_orientation', { orientation: 'h' }).catch(() => {});
}
$('single').onclick = () => { location.href = '/index.html'; };
const divider = $('divider'), panes = $('panes');
let ratio = Number(localStorage.getItem('gitty-split-ratio')) || 50;
function setRatio(value){
  ratio = Math.max(28, Math.min(72, value));
  $('left-pane').style.width = `calc((100% - 7px) * ${ratio / 100})`;
  $('right-pane').style.width = `calc((100% - 7px) * ${(100-ratio) / 100})`;
  divider.setAttribute('aria-valuenow', String(Math.round(ratio)));
}
setRatio(ratio);
divider.addEventListener('pointerdown', event => { divider.setPointerCapture(event.pointerId); event.preventDefault(); });
divider.addEventListener('pointermove', event => {
  if (!divider.hasPointerCapture(event.pointerId)) return;
  setRatio((event.clientX - panes.getBoundingClientRect().left) / (panes.clientWidth - divider.offsetWidth) * 100);
});
divider.addEventListener('pointerup', () => { localStorage.setItem('gitty-split-ratio', String(ratio)); });
divider.addEventListener('keydown', event => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();setRatio(ratio + (event.key === 'ArrowRight' ? 5 : -5));
  localStorage.setItem('gitty-split-ratio', String(ratio));
});
