// Layout may follow first-parent to draw a neat line. State must follow ALL
// parents, and must never infer exact counts from a truncated display window.
export function ancestry(tips, byHash) {
  const hashes = new Set(), stack = [...tips]; let complete = true;
  while (stack.length) {
    const hash = stack.pop();
    if (hashes.has(hash)) continue;
    const commit = byHash.get(hash);
    if (!commit) { complete = false; continue; }
    hashes.add(hash); stack.push(...commit.parents);
  }
  return { hashes, complete };
}

export function membership(commits, refs, kind) {
  // Production data is computed by Git against full history, not these 150 nodes.
  if (commits.every(c => typeof c[kind] === 'boolean')) return new Set(commits.filter(c => c[kind]).map(c => c.hash));
  return ancestry(refs.filter(r => r.kind === kind).map(r => r.hash), new Map(commits.map(c => [c.hash, c]))).hashes;
}

export function compareBranch(head, upstream, byHash) {
  if (!upstream) return { ahead: null, behind: null };
  if (Number.isInteger(head.ahead) && Number.isInteger(head.behind)) return { ahead: head.ahead, behind: head.behind };
  const local = ancestry([head.hash], byHash), remote = ancestry([upstream.hash], byHash);
  if (!local.complete || !remote.complete) return { ahead: null, behind: null };
  return { ahead: [...local.hashes].filter(h => !remote.hashes.has(h)).length,
    behind: [...remote.hashes].filter(h => !local.hashes.has(h)).length };
}

export function branchSummary(head) {
  if (head.tracking === 'gone') return '上游已不存在';
  if (!head.upstream) return '未设置上游';
  if (!Number.isInteger(head.ahead) || !Number.isInteger(head.behind)) return '同步状态未知';
  const parts = [];
  if (head.ahead) parts.push(`↑${head.ahead}`);
  if (head.behind) parts.push(`↓${head.behind}`);
  return parts.join(' ') || '已同步';
}

// One real parent path from ancestor to tip. A merge's second/octopus parent is
// eligible; no path is invented when the display window does not contain it.
export function ancestorPath(ancestor, tip, byHash) {
  if (!byHash.has(ancestor) || !byHash.has(tip)) return [];
  const queue = [tip], next = new Map([[tip, null]]);
  for (let i = 0; i < queue.length; i++) {
    const hash = queue[i];
    if (hash === ancestor) {
      const path = []; let cur = hash;
      while (cur !== null) { path.push(cur); cur = next.get(cur); }
      return path;
    }
    for (const parent of byHash.get(hash)?.parents || []) {
      if (!byHash.has(parent) || next.has(parent)) continue;
      next.set(parent, hash); queue.push(parent);
    }
  }
  return [];
}

// Layout ownership is NOT exclusive branch membership. Prefer the furthest
// downstream tracked tip for shared updates, independent of ref input order.
export function planContinuations(commits, refs) {
  const byHash = new Map(commits.map(c => [c.hash, c]));
  const remotes = new Map(refs.filter(r => r.kind === 'remote' && !/\/HEAD$/.test(r.name)).map(r => [r.name, r]));
  const tracks = refs.filter(r => r.kind === 'local' && remotes.has(r.upstream)).map(head => {
    const upstream = remotes.get(head.upstream);
    return { head, upstream, path: ancestorPath(head.hash, upstream.hash, byHash) };
  }).filter(t => t.path.length > 1);
  const tips = [...new Set(tracks.map(t => t.upstream.hash))];
  const reachable = new Map(tips.map(tip => [tip, ancestry([tip], byHash).hashes]));
  for (const t of tracks) t.rank = tips.filter(tip => tip !== t.upstream.hash && reachable.get(t.upstream.hash).has(tip)).length;
  tracks.sort((a, b) => b.rank - a.rank || a.path.length - b.path.length
    || a.upstream.name.localeCompare(b.upstream.name) || a.head.name.localeCompare(b.head.name));
  const local = membership(commits, refs, 'local'), owners = new Map(), shared = new Map();
  const info = hash => {
    if (!shared.has(hash)) shared.set(hash, { paths: [], localRefs: [], remoteRefs: [] });
    return shared.get(hash);
  };
  for (const t of tracks) for (const hash of t.path) {
    const paths = info(hash).paths;
    if (!paths.includes(t.upstream.name)) paths.push(t.upstream.name);
    if (!local.has(hash) && !owners.has(hash)) owners.set(hash, t.head.hash);
  }
  for (const ref of refs) {
    if (!byHash.has(ref.hash) || /\/HEAD$/.test(ref.name)) continue;
    if (ref.kind === 'local') info(ref.hash).localRefs.push(ref.name);
    if (ref.kind === 'remote') info(ref.hash).remoteRefs.push(ref.name);
  }
  for (const [hash, value] of shared) {
    for (const key of ['paths', 'localRefs', 'remoteRefs']) value[key].sort();
    if (value.paths.length < 2 && value.localRefs.length < 2 && value.remoteRefs.length < 2) shared.delete(hash);
  }
  return { tracks, owners, shared };
}

// Mark the newest commit of each contiguous shared update segment. Repeating
// a badge on every commit turns a shared line into a row of misleading labels.
// Alias tips and shared merge junctions remain individually identifiable.
export function sharedMarkers(commits, shared) {
  const children = new Map();
  for (const c of commits) for (const parent of c.parents || []) {
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(c.hash);
  }
  return [...shared].filter(([hash, info]) => {
    if (info.localRefs.length > 1 || info.remoteRefs.length > 1) return true;
    if (commits.find(c => c.hash === hash)?.parents?.length > 1) return true;
    return !(children.get(hash) || []).some(child => {
      const newer = shared.get(child);
      return newer && newer.paths.length > 1 && newer.paths.join('\0') === info.paths.join('\0');
    });
  }).map(([hash]) => hash);
}
