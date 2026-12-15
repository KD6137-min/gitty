// The split shell renders the same timeline as single mode. Each iframe owns
// its scroll position; the shell only projects that state and sends user seeks.
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const finite = n => Number.isFinite(n) ? n : 0;
export function timelineState(raw = {}) {
  const total = Math.max(0, finite(raw.total));
  const view = clamp(finite(raw.view), 0, total);
  const max = Math.max(0, total - view);
  const position = clamp(finite(raw.position), 0, max);
  return { total, view, max, position, axis: raw.axis === 'v' ? 'v' : 'h',
    color: typeof raw.color === 'string' ? raw.color : '',
    marks: Array.isArray(raw.marks) ? raw.marks.filter(m => Number.isFinite(m.r) && m.r >= 0 && m.r <= 1) : [],
    center: total ? (position + view / 2) / total : .5 };
}
export function seekPosition(state, fraction) {
  // Match single-view timeline seeking, including release/tag snapping.
  for (const mark of state.marks) {
    if (Math.abs(mark.r - fraction) < .03) { fraction = mark.r; break; }
  }
  return clamp(fraction * state.total - state.view / 2, 0, state.max);
}
export function bindPaneTimeline(element, seek) {
  let state = timelineState(), drag = false, marksKey = '';
  const cursor = element.querySelector('.tl-view');
  const marks = element.querySelector('.tl-marks');
  const label = element.getAttribute('aria-label');
  function update(raw) {
    state = timelineState(raw);
    element.classList.toggle('static', state.max <= 2);
    element.setAttribute('aria-disabled', String(state.max <= 2));
    element.setAttribute('aria-valuemax', String(Math.round(state.max)));
    element.setAttribute('aria-valuenow', String(Math.round(state.position)));
    element.title = `${label} · ${state.max > 2 ? '拖动查看历史' : '历史未超出窗口，无需滚动'}`;
    cursor.style.left = `${state.center * 100}%`;
    cursor.style.top = '50%';
    cursor.style.setProperty('--dot', state.color);
    const key = JSON.stringify(state.marks);
    if (key !== marksKey) {
      marksKey = key;
      marks.replaceChildren(...state.marks.map(m => {
        const dot = document.createElement('span'); dot.className = 'tl-mark';
        dot.style.left = `${m.r * 100}%`; dot.style.top = '50%'; dot.style.background = m.color;
        return dot;
      }));
    }
  }
  function move(event) {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0) return;
    const position = seekPosition(state, (event.clientX - rect.left) / rect.width);
    // Optimistic paint keeps dragging responsive across native cross-origin IPC.
    update({ ...state, position }); seek(position);
  }
  element.addEventListener('pointerdown', event => {
    if (event.button !== 0 || state.max <= 2) return;
    event.preventDefault(); element.focus({ preventScroll: true });
    drag = true;
    element.setPointerCapture(event.pointerId); move(event);
  });
  element.addEventListener('pointermove', event => { if (drag) move(event); });
  const stop = () => { drag = false; };
  element.addEventListener('pointerup', stop);
  element.addEventListener('pointercancel', stop);
  element.addEventListener('lostpointercapture', stop);
  element.addEventListener('keydown', event => {
    const targets = { ArrowLeft: state.position - 40, ArrowRight: state.position + 40,
      PageUp: state.position - state.view * .85, PageDown: state.position + state.view * .85,
      Home: 0, End: state.max };
    if (!(event.key in targets)) return;
    event.preventDefault(); event.stopPropagation();
    if (state.max <= 2) return;
    const position = clamp(targets[event.key], 0, state.max);
    update({ ...state, position }); seek(position);
  });
  update({});
  return { update };
}
