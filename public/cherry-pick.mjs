// Small pure geometry helpers: decorations never enter the Git-parent edge set.
export function pickedCommit(commit) {
  return commit?.parents?.length <= 1
    && ['reflog', 'reflog+patch', 'trailer+patch'].includes(commit.cherryPick?.evidence);
}

export function pagePath(x, y) {
  return `M ${x - 3.5} ${y - 5} H ${x + .5} L ${x + 3.5} ${y - 2} V ${y + 5} H ${x - 3.5} Z`;
}

export function refTickPath(x, y, horizontal, picked = false) {
  const p = (time, lane) => horizontal ? `${x + time} ${y + lane}` : `${x + lane} ${y + time}`;
  // Two short external ends retain the tip mark without crossing the page glyph
  // or filling the remote ring's centre with an unrelated branch colour.
  return picked ? `M ${p(0, -11)} L ${p(0, -8)} M ${p(0, 8)} L ${p(0, 11)}`
    : `M ${p(0, -6)} L ${p(0, 6)}`;
}

export function traceGeometry(source, target, viewport, horizontal, clearance = { source: 11, target: 12 }) {
  const inside = p => p && Number.isFinite(p.x) && Number.isFinite(p.y)
    && p.x >= viewport.left + 12 && p.x <= viewport.right - 12
    && p.y >= viewport.top + 12 && p.y <= viewport.bottom - 12;
  if (!inside(source) || !inside(target)) return null;
  if (Math.hypot(source.x - target.x, source.y - target.y) < 25) return null;
  const axis = p => horizontal ? { t: p.x, l: p.y } : { t: p.y, l: p.x };
  const a = axis(source), b = axis(target);
  const low = horizontal ? viewport.top : viewport.left;
  const high = horizontal ? viewport.bottom : viewport.right;
  let bend = Math.min(a.l, b.l) - 34;
  if (bend < low + 8) bend = Math.max(a.l, b.l) + 34;
  bend = Math.max(low + 8, Math.min(high - 8, bend));
  const start = { t: a.t, l: a.l + Math.sign(bend - a.l) * clearance.source };
  const end = { t: b.t, l: b.l + Math.sign(bend - b.l) * clearance.target };
  const side = Math.abs(a.t - b.t) < 20 ? 30 : 0;
  const temporal = t => Math.max((horizontal ? viewport.left : viewport.top) + 8,
    Math.min((horizontal ? viewport.right : viewport.bottom) - 8, t));
  const p = (t, l) => horizontal ? `${t.toFixed(1)} ${l.toFixed(1)}` : `${l.toFixed(1)} ${t.toFixed(1)}`;
  return `M ${p(start.t, start.l)} C ${p(temporal(a.t + side), bend)} ${p(temporal(b.t + side), bend)} ${p(end.t, end.l)}`;
}
