const clean = (value) => typeof value === "string" ? value.trim() : "";
const time = (value) => Number.isFinite(Date.parse(value || "")) ? Date.parse(value) : Number.NEGATIVE_INFINITY;

export function rssSignature(candidate) {
  return `${clean(candidate?.url)}\u0000${clean(candidate?.publishedAt)}\u0000${clean(candidate?.title)}`;
}

function geographicRank(candidate) {
  if (candidate.geographicPriority === "confirmed") return 0;
  if (candidate.geographicPriority === "probable") return 1;
  return 2;
}

function messageRank(candidate) {
  const hint = clean(candidate.messageTypeHint).toLowerCase();
  return hint === "cancel" ? 0 : hint === "update" ? 1 : 2;
}

export function selectProgressiveCandidates(candidates, states = new Map(), {
  now = Date.now(), limit = 4, revalidateAfterMs = 24 * 60 * 60 * 1000, revalidationLimit = 1
} = {}) {
  const unique = new Map();
  for (const candidate of candidates || []) if (candidate?.url && !unique.has(candidate.url)) unique.set(candidate.url, candidate);
  const eligible = [];
  const revalidation = [];
  let terminalKnown = 0;
  let retryDeferred = 0;
  for (const candidate of unique.values()) {
    const state = states.get(candidate.url);
    const signature = rssSignature(candidate);
    const changed = state && state.rss_signature !== signature;
    if (state && !changed && ["applied", "not_applicable", "indeterminate", "rejected"].includes(state.outcome)) {
      const processedAt = time(state.processed_at);
      if (state.outcome !== "rejected" && Number.isFinite(processedAt) && now - processedAt >= revalidateAfterMs) {
        revalidation.push({ ...candidate, rssSignature: signature, attemptKind: "revalidate" });
        continue;
      }
      terminalKnown++;
      continue;
    }
    if (state && !changed && state.outcome === "retry" && time(state.next_retry_at) > now) {
      retryDeferred++;
      continue;
    }
    eligible.push({ ...candidate, rssSignature: signature, attemptKind: state ? changed ? "changed" : "retry" : "new" });
  }
  eligible.sort((left, right) => geographicRank(left) - geographicRank(right)
    || messageRank(left) - messageRank(right)
    || time(right.publishedAt) - time(left.publishedAt)
    || left.url.localeCompare(right.url));
  revalidation.sort((left, right) => time(states.get(left.url)?.processed_at) - time(states.get(right.url)?.processed_at) || left.url.localeCompare(right.url));
  const selected = eligible.slice(0, limit);
  selected.push(...revalidation.slice(0, Math.min(revalidationLimit, limit - selected.length)));
  return {
    selected,
    pending: Math.max(0, eligible.length - selected.length),
    coverage: eligible.length > selected.filter((item) => item.attemptKind !== "revalidate").length || retryDeferred > 0 ? "partial" : "evaluated_current_rss",
    terminalKnown,
    retryDeferred,
    totalCurrent: unique.size,
    revalidationDeferred: Math.max(0, revalidation.length - selected.filter((item) => item.attemptKind === "revalidate").length)
  };
}
