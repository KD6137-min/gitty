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
