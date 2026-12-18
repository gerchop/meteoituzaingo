const clone = (value) => structuredClone(value);
const time = (value) => Date.parse(value || "");

export function emptySnapshot() {
  return { generation: 0, alerts: {}, tombstones: {}, source: { status: "never_synchronized", lastAttemptAt: null, lastSuccessAt: null, lastError: null } };
}

function newestKnownSent(snapshot, identifier) {
  const candidates = [time(snapshot.alerts[identifier]?.sent), ...Object.entries(snapshot.tombstones || {})
    .filter(([reference]) => reference === identifier || identifier.startsWith(`${reference}.`) || reference.startsWith(`${identifier}.`))
    .map(([, tombstone]) => time(tombstone.sent))].filter(Number.isFinite);
  return candidates.length ? Math.max(...candidates) : Number.NEGATIVE_INFINITY;
}

function referencedAlertIdentifiers(snapshot, reference) {
  const matches = Object.keys(snapshot.alerts || {}).filter((identifier) => identifier === reference || identifier.startsWith(`${reference}.`) || reference.startsWith(`${identifier}.`));
  return matches.length ? matches : [reference];
}

function publicInfos(document) {
  return document.infos.filter((info) => ["ema_confirmed", "municipality_partial", "municipality_full"].includes(info.coverageStatus) && Number.isFinite(time(info.expires)));
}

export function applyCapDocuments(previous, documents, { synchronizedAt = new Date().toISOString() } = {}) {
  const next = clone(previous || emptySnapshot());
  const ordered = [...documents].filter((document) => document?.ok).sort((left, right) => time(left.sent) - time(right.sent));
  let changed = 0;
  for (const document of ordered) {
    const documentSent = time(document.sent);
    if (!Number.isFinite(documentSent)) continue;
    if (documentSent <= newestKnownSent(next, document.identifier)) continue;
    if (document.msgType === "Cancel") {
      for (const reference of document.references) {
        for (const target of referencedAlertIdentifiers(next, reference)) {
          if (documentSent <= newestKnownSent(next, target)) continue;
          delete next.alerts[target];
          next.tombstones[target] = { sent: document.sent, successor: document.identifier, type: "Cancel" };
          changed++;
        }
      }
      next.tombstones[document.identifier] = { sent: document.sent, successor: document.identifier, type: "Cancel" };
      continue;
    }
    if (document.msgType === "Update") {
      for (const reference of document.references) {
        for (const target of referencedAlertIdentifiers(next, reference)) {
          if (documentSent <= newestKnownSent(next, target)) continue;
          delete next.alerts[target];
          next.tombstones[target] = { sent: document.sent, successor: document.identifier, type: "Update" };
          changed++;
        }
      }
    }
    const infos = publicInfos(document);
    if (!infos.length) continue;
    next.alerts[document.identifier] = {
      identifier: document.identifier, sender: document.sender, sent: document.sent, msgType: document.msgType,
      references: document.references, sourceUrl: document.sourceUrl || null, infos
    };
    changed++;
  }
  next.generation += 1;
  next.source = { status: "available", lastAttemptAt: synchronizedAt, lastSuccessAt: synchronizedAt, lastError: null };
  return { snapshot: next, changed };
}

export function markSourceFailure(previous, { attemptedAt = new Date().toISOString(), reason = "unavailable" } = {}) {
  const next = clone(previous || emptySnapshot());
  next.source = { ...next.source, status: "unavailable", lastAttemptAt: attemptedAt, lastError: reason };
  return next;
}

export function projectSnapshot(snapshot, { now = Date.now(), staleAfterMs = 4 * 60 * 60 * 1000 } = {}) {
  const active = [];
  for (const alert of Object.values(snapshot?.alerts || {})) {
    for (const info of alert.infos) {
      const onset = time(info.onset);
      const expires = time(info.expires);
      if (!Number.isFinite(expires) || expires <= now) continue;
      active.push({ ...info, identifier: alert.identifier, sent: alert.sent, state: Number.isFinite(onset) && onset > now ? "upcoming" : "active" });
    }
  }
  active.sort((left, right) => time(left.onset) - time(right.onset) || left.identifier.localeCompare(right.identifier));
  const lastSuccess = time(snapshot?.source?.lastSuccessAt);
  const sourceStatus = snapshot?.source?.status === "available" && Number.isFinite(lastSuccess) && now - lastSuccess <= staleAfterMs
    ? "available" : Number.isFinite(lastSuccess) ? "stale" : "unavailable";
  return {
    ok: sourceStatus !== "unavailable" || active.length > 0,
    alerts: active,
    sourceStatus,
    lastSuccessfulSyncAt: snapshot?.source?.lastSuccessAt || null,
    verification: active.length === 0 && sourceStatus !== "available" ? "unknown" : "known_snapshot"
  };
}
