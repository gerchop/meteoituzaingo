const LEASE_GUARD = "EXISTS (SELECT 1 FROM smn_ingestion_state WHERE id=1 AND lease_owner=? AND lease_fence=? AND lease_until>strftime('%Y-%m-%dT%H:%M:%fZ','now'))";

function stamp(now = Date.now()) { return new Date(now).toISOString(); }
function leaseLost() { const error = new Error("SMN_LEASE_LOST"); error.code = "SMN_LEASE_LOST"; return error; }
function changes(result) { return Number(result?.meta?.changes || 0); }
const NOT_QUARANTINED = "NOT EXISTS (SELECT 1 FROM smn_cap_quarantine q WHERE q.cap_url=? AND q.released_at IS NULL)";
const TRANSIENT_RETRY_MS = 5 * 60 * 1000;
const UNVERIFIABLE_MAX_AGE_MS = 72 * 60 * 60 * 1000;
const METRIC_COLUMNS = new Set([
  "new_discovered", "first_attempt_success", "retry_required", "retry_success", "retry_failed",
  "discarded_absent", "discarded_permanent", "discarded_exhausted", "discarded_expired", "http_429",
  "cooldowns_activated", "cooldown_ms_total", "cycle_errors", "operational_pending"
]);

export function createSmnV2D1Store(db, lease, { now = Date.now, sourceUrl = null } = {}) {
  if (!db || !lease) throw new Error("SMN_V2_D1_STORE_REQUIRES_LEASE");
  const guarded = async (statement) => {
    const result = await statement.run();
    if (changes(result) !== 1) throw leaseLost();
    return result;
  };
  return {
    async filterProcessableCandidates(candidates) {
      if (!candidates.length) return { processable: [], quarantined: [] };
      const urls = JSON.stringify(candidates.map((candidate) => candidate.url));
      const rows = await db.prepare(`SELECT cap_url FROM smn_cap_quarantine WHERE released_at IS NULL AND cap_url IN (SELECT value FROM json_each(?))
        UNION SELECT cap_url FROM smn_cap_operational_discard WHERE cap_url IN (SELECT value FROM json_each(?))`)
        .bind(urls, urls).all();
      const blocked = new Set((rows.results || []).map((row) => row.cap_url));
      return { processable: candidates.filter((candidate) => !blocked.has(candidate.url)), quarantined: candidates.filter((candidate) => blocked.has(candidate.url)) };
    },
    async isProcessableCandidate(candidate) {
      const row = await db.prepare(`SELECT NOT EXISTS(SELECT 1 FROM smn_cap_quarantine WHERE cap_url=? AND released_at IS NULL)
        AND NOT EXISTS(SELECT 1 FROM smn_cap_operational_discard WHERE cap_url=?) AS allowed`)
        .bind(candidate.url, candidate.url).first();
      return Boolean(row?.allowed);
    },
    async getHttpCache(url) {
      return db.prepare("SELECT etag,last_modified AS lastModified,updated_at AS contentUpdatedAt FROM smn_v2_http_cache WHERE resource_url=?").bind(url).first();
    },
    async getLastIndex(sourceId) {
      const row = await db.prepare("SELECT index_json FROM smn_v2_http_cache WHERE resource_url=? AND resource_class='index'").bind(sourceUrl || `source:${sourceId}`).first();
      if (!row?.index_json) return null;
      try { return JSON.parse(row.index_json); } catch { return null; }
    },
    async rememberIndex(sourceId, index, metadata = {}) {
      const at = stamp(now());
      await guarded(db.prepare(`INSERT INTO smn_v2_http_cache(resource_url,resource_class,etag,last_modified,index_json,updated_at)
        SELECT ?,'index',?,?,?,? WHERE ${LEASE_GUARD}
        ON CONFLICT(resource_url) DO UPDATE SET etag=excluded.etag,last_modified=excluded.last_modified,index_json=excluded.index_json,updated_at=excluded.updated_at
        WHERE ${LEASE_GUARD}`)
        .bind(sourceUrl || `source:${sourceId}`, metadata.etag || null, metadata.lastModified || null, JSON.stringify(index), at, lease.owner, lease.fence, lease.owner, lease.fence));
    },
    async knownIdentities(identities) {
      if (!identities.length) return new Set();
      const encoded = JSON.stringify(identities);
      const rows = await db.prepare(`SELECT cap_url AS identity FROM smn_cap_items WHERE processing_status='success' AND cap_url IN (SELECT value FROM json_each(?))
        UNION SELECT json_extract(index_json,'$.identity') AS identity FROM smn_v2_http_cache
        WHERE resource_class='cap-document' AND json_extract(index_json,'$.identity') IN (SELECT value FROM json_each(?))
        UNION SELECT cap_url AS identity FROM smn_cap_operational_discard WHERE cap_url IN (SELECT value FROM json_each(?))`)
        .bind(encoded, encoded, encoded).all();
      return new Set((rows.results || []).map((row) => row.identity).filter(Boolean));
    },
    async candidateStates(candidates) {
      if (!candidates.length) return new Map();
      const rows = await db.prepare(`SELECT cap_url,processing_status,attempts,next_retry_at,last_error,first_seen_at
        FROM smn_cap_items WHERE cap_url IN (SELECT value FROM json_each(?))`)
        .bind(JSON.stringify(candidates.map((candidate) => candidate.url))).all();
      return new Map((rows.results || []).map((row) => [row.cap_url, row]));
    },
    async scheduleLegacyRetry(candidate, delayMs = TRANSIENT_RETRY_MS) {
      const at = stamp(now()), retryAt = stamp(now() + delayMs);
      await guarded(db.prepare(`UPDATE smn_cap_items SET next_retry_at=?,updated_at=?
        WHERE cap_url=? AND processing_status='retry' AND attempts=1 AND next_retry_at IS NULL
        AND ${LEASE_GUARD} AND ${NOT_QUARANTINED}`)
        .bind(retryAt, at, candidate.url, lease.owner, lease.fence, candidate.url));
      return retryAt;
    },
    async discardCandidate(candidate, reason = "attempts_exhausted") {
      const at = stamp(now());
      const row = await db.prepare("SELECT first_seen_at,attempts,last_error FROM smn_cap_items WHERE cap_url=?").bind(candidate.url).first();
      const results = await db.batch([db.prepare(`INSERT INTO smn_cap_operational_discard(cap_url,first_seen_at,attempts,last_error,discarded_at,discard_reason)
        SELECT ?,?,?,?,?,? WHERE ${LEASE_GUARD}
        ON CONFLICT(cap_url) DO NOTHING`).bind(candidate.url, row?.first_seen_at || at, Number(row?.attempts || 0), row?.last_error || null, at, reason, lease.owner, lease.fence),
      db.prepare("UPDATE smn_ingestion_state SET lease_fence=lease_fence WHERE id=1 AND lease_owner=? AND lease_fence=? AND lease_until>strftime('%Y-%m-%dT%H:%M:%fZ','now')").bind(lease.owner, lease.fence)]);
      if (changes(results[1]) !== 1) throw leaseLost();
      const discarded = changes(results[0]) === 1;
      return { discarded, reason };
    },
    async discardMissingRetries(presentCandidates) {
      const at = stamp(now());
      const present = JSON.stringify(presentCandidates.map((candidate) => candidate.url));
      const rows = await db.prepare(`SELECT i.cap_url,i.first_seen_at,i.attempts,i.last_error
        FROM smn_cap_items i
        WHERE i.processing_status='retry' AND i.is_quarantined=0
          AND NOT EXISTS(SELECT 1 FROM smn_cap_quarantine q WHERE q.cap_url=i.cap_url AND q.released_at IS NULL)
          AND NOT EXISTS(SELECT 1 FROM smn_cap_operational_discard d WHERE d.cap_url=i.cap_url)
          AND i.cap_url NOT IN (SELECT value FROM json_each(?))
        LIMIT 32`).bind(present).all();
      const missing = rows.results || [];
      if (!missing.length) return 0;
      const statements = missing.map((row) => db.prepare(`INSERT INTO smn_cap_operational_discard(cap_url,first_seen_at,attempts,last_error,discarded_at,discard_reason)
        SELECT ?,?,?,?,?, 'absent_from_fresh_rss' WHERE ${LEASE_GUARD}
        ON CONFLICT(cap_url) DO NOTHING`).bind(row.cap_url, row.first_seen_at, Number(row.attempts || 0), row.last_error, at, lease.owner, lease.fence));
      statements.push(db.prepare("UPDATE smn_ingestion_state SET lease_fence=lease_fence WHERE id=1 AND lease_owner=? AND lease_fence=? AND lease_until>strftime('%Y-%m-%dT%H:%M:%fZ','now')").bind(lease.owner, lease.fence));
      const results = await db.batch(statements);
      if (changes(results.at(-1)) !== 1) throw leaseLost();
      return missing.length;
    },
    async expireUnverifiableRetries({ maxAgeMs = UNVERIFIABLE_MAX_AGE_MS, limit = 32 } = {}) {
      const at = stamp(now()), cutoff = stamp(now() - maxAgeMs);
      const rows = await db.prepare(`SELECT i.cap_url,i.first_seen_at,i.attempts,i.last_error
        FROM smn_cap_items i
        WHERE i.processing_status='retry' AND i.is_quarantined=0
          AND i.first_seen_at<=?
          AND NOT EXISTS(SELECT 1 FROM smn_cap_quarantine q WHERE q.cap_url=i.cap_url AND q.released_at IS NULL)
          AND NOT EXISTS(SELECT 1 FROM smn_cap_operational_discard d WHERE d.cap_url=i.cap_url)
        ORDER BY i.first_seen_at,i.cap_url LIMIT ?`).bind(cutoff, Math.min(32, Math.max(0, Number(limit) || 0))).all();
      const expired = rows.results || [];
      if (!expired.length) return 0;
      const statements = expired.map((row) => db.prepare(`INSERT INTO smn_cap_operational_discard(cap_url,first_seen_at,attempts,last_error,discarded_at,discard_reason)
        SELECT ?,?,?,?,?, 'unverifiable_expired' WHERE ${LEASE_GUARD}
        ON CONFLICT(cap_url) DO NOTHING`).bind(row.cap_url, row.first_seen_at, Number(row.attempts || 0), row.last_error, at, lease.owner, lease.fence));
      statements.push(db.prepare(`UPDATE smn_v2_operational_metrics
        SET discarded_expired=discarded_expired+?,operational_pending=MAX(0,operational_pending-?),updated_at=?
        WHERE id=1 AND ${LEASE_GUARD}`).bind(expired.length, expired.length, at, lease.owner, lease.fence));
      statements.push(db.prepare("UPDATE smn_ingestion_state SET lease_fence=lease_fence WHERE id=1 AND lease_owner=? AND lease_fence=? AND lease_until>strftime('%Y-%m-%dT%H:%M:%fZ','now')").bind(lease.owner, lease.fence));
      const results = await db.batch(statements);
      if (changes(results.at(-1)) !== 1) throw leaseLost();
      return expired.length;
    },
    async nextGeneration() {
      const row = await db.prepare("SELECT scan_generation FROM smn_ingestion_state WHERE id=1").first();
      return Number(row?.scan_generation || 0);
    },
    async recordFailure(candidate, error, metadata = null, { permanent = false, retryAt = null } = {}) {
      if (!await this.isProcessableCandidate(candidate)) return { skipped: "quarantined" };
      const at = stamp(now());
      const current = await db.prepare("SELECT attempts,first_seen_at FROM smn_cap_items WHERE cap_url=?").bind(candidate.url).first();
      const nextAttempts = Number(current?.attempts || 0) + 1;
      const terminal = permanent || nextAttempts >= 2;
      const reason = permanent ? "permanent_error" : "attempts_exhausted";
      const next = terminal ? null : (retryAt || stamp(now() + TRANSIENT_RETRY_MS));
      const statements = [db.prepare(`INSERT INTO smn_cap_items(cap_url,processing_status,priority,attempts,next_retry_at,last_error,first_seen_at,updated_at)
        SELECT ?,'retry',1,1,?,?,?,? WHERE ${LEASE_GUARD} AND ${NOT_QUARANTINED}
        ON CONFLICT(cap_url) DO UPDATE SET processing_status='retry',attempts=MIN(attempts+1,2),next_retry_at=excluded.next_retry_at,last_error=excluded.last_error,updated_at=excluded.updated_at
        WHERE ${LEASE_GUARD} AND ${NOT_QUARANTINED}`)
        .bind(candidate.url, next, String(error).slice(0, 180), current?.first_seen_at || at, at, lease.owner, lease.fence, candidate.url, lease.owner, lease.fence, candidate.url)];
      if (terminal) statements.push(db.prepare(`INSERT INTO smn_cap_operational_discard(cap_url,first_seen_at,attempts,last_error,discarded_at,discard_reason)
        SELECT ?,?,?,?,?,? WHERE ${LEASE_GUARD} ON CONFLICT(cap_url) DO NOTHING`)
        .bind(candidate.url, current?.first_seen_at || at, Math.min(nextAttempts, 2), String(error).slice(0, 180), at, reason, lease.owner, lease.fence));
      statements.push(db.prepare("UPDATE smn_ingestion_state SET lease_fence=lease_fence WHERE id=1 AND lease_owner=? AND lease_fence=? AND lease_until>strftime('%Y-%m-%dT%H:%M:%fZ','now')").bind(lease.owner, lease.fence));
      const results = await db.batch(statements);
      if (changes(results.at(-1)) !== 1) throw leaseLost();
      return { stored: true, terminal, attempts: Math.min(nextAttempts, 2), nextRetryAt: next, metadata };
    },
    async persistCap(candidate, cap, metadata = {}) {
      const at = stamp(now());
      const first = cap.infos[0] || {};
      const payload = cap.infos.map((info) => ({
        id: cap.identifier, source: "SMN", type: "alert", event: info.event,
        headline: info.headline, description: info.description, instructions: info.instruction,
        effective: info.effective, onset: info.onset, expires: info.expires,
        severity: info.severity, urgency: info.urgency, certainty: info.certainty,
        sent: cap.sent, msgType: cap.msgType, references: cap.references.join(","),
        officialUrl: "https://www.smn.gob.ar/alertas", capUrl: candidate.url
      }));
      const itemResult = await db.prepare(`INSERT INTO smn_cap_items(cap_url,cap_identifier,msg_type,references_text,sent_at,onset_at,expires_at,applicable_to_ituzaingo,public_payload_json,processing_status,priority,attempts,next_retry_at,last_error,processed_at,first_seen_at,updated_at)
        SELECT ?,?,?,?,?,?,?,?,?, 'success',1,1,NULL,NULL,?,?,? WHERE ${LEASE_GUARD} AND ${NOT_QUARANTINED}
        ON CONFLICT(cap_url) DO UPDATE SET cap_identifier=excluded.cap_identifier,msg_type=excluded.msg_type,references_text=excluded.references_text,sent_at=excluded.sent_at,onset_at=excluded.onset_at,expires_at=excluded.expires_at,applicable_to_ituzaingo=excluded.applicable_to_ituzaingo,public_payload_json=excluded.public_payload_json,processing_status='success',attempts=MIN(attempts+1,2),next_retry_at=NULL,last_error=NULL,processed_at=excluded.processed_at,updated_at=excluded.updated_at
        WHERE ${LEASE_GUARD} AND ${NOT_QUARANTINED}`)
        .bind(candidate.url, cap.identifier, cap.msgType, cap.references.join(","), cap.sent, first.onset || first.effective || null, first.expires || null, cap.applicable ? 1 : 0, JSON.stringify(payload), at, at, at, lease.owner, lease.fence, candidate.url, lease.owner, lease.fence, candidate.url).run();
      if (changes(itemResult) !== 1) {
        if (!await this.isProcessableCandidate(candidate)) return { skipped: "quarantined" };
        throw leaseLost();
      }
      const statements = [];
      for (const referenced of cap.references) if (["Update", "Cancel"].includes(cap.msgType)) {
        statements.push(db.prepare(`INSERT OR IGNORE INTO smn_cap_references(source_identifier,referenced_identifier,relation_type,created_at)
          SELECT ?,?,?,? WHERE ${LEASE_GUARD}`).bind(cap.identifier, referenced, cap.msgType.toUpperCase(), at, lease.owner, lease.fence));
      }
      const versionIdentity = candidate.url;
      statements.push(db.prepare(`INSERT INTO smn_v2_http_cache(resource_url,resource_class,etag,last_modified,index_json,updated_at)
        SELECT ?,'cap-document',?,?,?,? WHERE ${LEASE_GUARD}
        ON CONFLICT(resource_url) DO UPDATE SET etag=excluded.etag,last_modified=excluded.last_modified,index_json=excluded.index_json,updated_at=excluded.updated_at
        WHERE ${LEASE_GUARD}`)
        .bind(candidate.url, metadata.etag || null, metadata.lastModified || null, JSON.stringify({ identity: versionIdentity }), at, lease.owner, lease.fence, lease.owner, lease.fence));
      statements.push(db.prepare("UPDATE smn_ingestion_state SET lease_fence=CASE WHEN lease_owner=? AND lease_fence=? AND lease_until>strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN lease_fence ELSE NULL END WHERE id=1").bind(lease.owner, lease.fence));
      const results = await db.batch(statements);
      if (changes(results.at(-1)) !== 1) throw leaseLost();
      return { stored: true };
    },
    async incrementMetrics(delta) {
      const entries = Object.entries(delta || {}).filter(([key, value]) => METRIC_COLUMNS.has(key) && Number.isFinite(Number(value)) && (key === "operational_pending" || Number(value) !== 0));
      if (!entries.length) return;
      const at = stamp(now());
      const assignments = entries.map(([key]) => key === "operational_pending" ? `${key}=?` : `${key}=${key}+?`).join(",");
      await guarded(db.prepare(`UPDATE smn_v2_operational_metrics SET ${assignments},updated_at=? WHERE id=1 AND ${LEASE_GUARD}`)
        .bind(...entries.map(([, value]) => Number(value)), at, lease.owner, lease.fence));
    },
    async operationalPendingCount() {
      const row = await db.prepare(`SELECT COUNT(*) AS count FROM smn_cap_items i
        WHERE i.processing_status IN ('pending','retry') AND i.is_quarantined=0
          AND NOT EXISTS(SELECT 1 FROM smn_cap_quarantine q WHERE q.cap_url=i.cap_url AND q.released_at IS NULL)
          AND NOT EXISTS(SELECT 1 FROM smn_cap_operational_discard d WHERE d.cap_url=i.cap_url)`).first();
      return Number(row?.count || 0);
    },
    async relationsComplete() {
      const row = await db.prepare(`SELECT NOT EXISTS(
        SELECT 1 FROM smn_cap_references r
        WHERE NOT EXISTS(SELECT 1 FROM smn_cap_items i WHERE i.cap_identifier=r.referenced_identifier OR i.cap_identifier LIKE r.referenced_identifier||'.%')
      ) AS complete`).first();
      return Boolean(row?.complete);
    }
  };
}
