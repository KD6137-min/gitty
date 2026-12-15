// Single and split views share UI components, platform setup and theme application.
export function initPlatform(embedded = false) {
  const native = !embedded && !!(window.__TAURI__ || window.__TAURI_INTERNALS__);
  if (embedded) document.documentElement.classList.add('embedded');
  if (native) {
    const os = /Macintosh/.test(navigator.userAgent) ? 'macos' : /Windows/.test(navigator.userAgent) ? 'windows' : 'linux';
    document.documentElement.classList.add('tauri', `tauri-${os}`);
  }
  return native;
}
export function applyTheme(style, persist = true) {
  const next = style === 'bauhaus' ? 'bauhaus' : 'default';
  document.documentElement.dataset.style = next;
  document.getElementById('theme-default').media = next === 'bauhaus' ? 'not all' : 'all';
  document.getElementById('theme-bauhaus').media = next === 'bauhaus' ? 'all' : 'not all';
  if (persist) try { localStorage.setItem('gitty-style', next); } catch {}
  return next;
}
export function paintMode(toggle, mode) {
  toggle.dataset.active = mode;
  toggle.querySelectorAll('[data-mode]').forEach(button => {
    const on = button.dataset.mode === mode;
    button.classList.toggle('on', on); button.setAttribute('aria-pressed', String(on));
  });
}
const brand = `<div class="brand"><span class="brand-mark"></span><span>GITTY</span></div>`;
function modeToggle(id, label) {
  return `<div class="mode-toggle" id="${id}" data-active="local" role="group" aria-label="${label}" data-tauri-drag-region="false">
    <span class="pill" aria-hidden="true"></span>
    <button type="button" data-mode="local" class="on" aria-pressed="true">本地</button>
    <button type="button" data-mode="remote" aria-pressed="false">远端</button>
  </div>`;
}
// Keep the toggle and connection dot as one shared, fixed-gap component.
export function viewControls(pane = '') {
  const modeId = pane ? `mode-${pane}` : 'mode-toggle';
  const statusId = pane ? `status-${pane}` : 'status';
  const label = `${pane ? (pane === 'left' ? '左仓' : '右仓') : ''}视角：本地 / 远端`;
  return `<div class="view-controls${pane ? ' pane-view' : ''}"${pane ? ` data-view-pane="${pane}"` : ''}>${modeToggle(modeId, label)}<div id="${statusId}" class="status" title="正在连接"></div></div>`;
}
function repoPicker(split) {
  return `<div class="repo-wrap" data-tauri-drag-region="false">
    <button id="repo" class="repo" title="切换仓库" aria-expanded="false">${split ? '<span id="repo-side">左</span>' : ''}<span id="repo-label">选择仓库</span><i>▾</i></button>
    <div id="repo-menu" class="repo-menu" hidden data-tauri-drag-region="false">
      ${split ? '<div class="repo-targets" role="group" aria-label="选择仓库面板"><button type="button" class="tool-btn" data-pane="left">左仓</button><button type="button" class="tool-btn" data-pane="right">右仓</button></div>' : '<div class="repo-menu-title">最近仓库</div>'}
      <div id="repo-list" class="repo-list"></div>
      <div class="repo-menu-input"><input id="repo-path" class="repo-path" placeholder="输入仓库路径，回车打开" aria-label="仓库路径" /><button type="button" id="repo-browse" class="repo-browse" title="从文件管理器选择文件夹">浏览…</button></div>
      ${split ? '<div id="repo-notice" role="status" hidden></div>' : ''}
    </div></div>`;
}
function workspaceToggle(split) {
  return `<button id="${split ? 'single' : 'split-toggle'}" class="tool-btn workspace-toggle" title="切换到${split ? '单仓' : '双仓'}模式" data-tauri-drag-region="false"><span class="workspace-icon" aria-hidden="true"></span>${split ? '单仓' : '双仓'}</button>`;
}
export function timelineMarkup(id = 'timeline', label = '拖动查看历史，实心点是 release / tag', pane = '') {
  const suffix = pane ? `-${pane}` : '';
  return `<div id="${id}" class="timeline${pane ? ' pane-timeline static' : ''}" title="${label}" data-tauri-drag-region="false"${pane ? ` role="scrollbar" tabindex="0" aria-label="${label}" aria-orientation="horizontal" aria-controls="${pane}" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0" aria-disabled="true"` : ''}>
    <svg class="tl-rule" aria-hidden="true"><line x1="0" y1="50%" x2="100%" y2="50%" /></svg>
    <div id="tl-marks${suffix}" class="tl-marks"></div>
    <div id="tl-view${suffix}" class="tl-view" aria-hidden="true"></div>
  </div>`;
}
export function mountHeader(split = false) {
  const header = document.querySelector('header');
  const left = `<div class="h-left">${brand}${repoPicker(split)}${split ? '' : '<div id="wt" class="wt" hidden></div>'}</div>`;
  if (split) {
    header.innerHTML = `${left}<div class="split-navigation">${viewControls('left')}${timelineMarkup('timeline-left', '左仓历史滚动条', 'left')}${timelineMarkup('timeline-right', '右仓历史滚动条', 'right')}</div><div class="h-right">${viewControls('right')}${workspaceToggle(true)}</div>`;
  } else {
    header.innerHTML = `${left}${timelineMarkup()}<div class="h-right"><span id="remote-status" class="remote-status" role="status" aria-live="polite"></span><div id="notice" class="notice" hidden></div>${viewControls()}${workspaceToggle(false)}</div>`;
  }
}
export function bindNativeResize() {
  for (const [id, direction] of [['resize-e', 'East'], ['resize-w', 'West']]) {
    document.getElementById(id)?.addEventListener('pointerdown', event => {
      if (!document.documentElement.matches('.tauri-linux, .tauri-windows')) return;
      event.preventDefault(); event.stopPropagation();
      const invoke = window.__TAURI_INTERNALS__?.invoke || window.__TAURI__?.core?.invoke;
      invoke?.('plugin:window|start_resize_dragging', { direction }).catch(console.error);
    });
  }
}
