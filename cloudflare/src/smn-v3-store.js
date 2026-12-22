import { emptySnapshot } from "./smn-v3-snapshot.js";

const iso = (value = Date.now()) => new Date(value).toISOString();
const GUARD = "EXISTS (SELECT 1 FROM smn_v3_source_state WHERE id=1 AND lease_owner=? AND lease_fence=? AND lease_until>?)";

export async function ensureSmnV3State(db, now = Date.now()) {
  const stamp = iso(now);
  await db.prepare("INSERT OR IGNORE INTO smn_v3_source_state(id,updated_at) VALUES(1,?)").bind(stamp).run();
}

export async function acquireSmnV3Lease(db, { now = Date.now(), ttlMs = 120000, owner = crypto.randomUUID() } = {}) {
  await ensureSmnV3State(db, now);
  const stamp = iso(now), until = iso(now + ttlMs);
  const result = await db.prepare(`UPDATE smn_v3_source_state SET lease_owner=?,lease_until=?,lease_fence=lease_fence+1,updated_at=?
    WHERE id=1 AND (lease_owner IS NULL OR lease_until IS NULL OR lease_until<=?)`).bind(owner, until, stamp, stamp).run();
  if (Number(result.meta?.changes || 0) !== 1) return null;
  const row = await db.prepare("SELECT lease_owner AS owner,lease_fence AS fence,lease_until AS leaseUntil FROM smn_v3_source_state WHERE id=1").first();
  return row?.owner === owner ? row : null;
}

export async function renewSmnV3Lease(db, lease, { now = Date.now(), ttlMs = 120000 } = {}) {
  const stamp = iso(now), until = iso(now + ttlMs);
  const result = await db.prepare("UPDATE smn_v3_source_state SET lease_until=?,updated_at=? WHERE id=1 AND lease_owner=? AND lease_fence=? AND lease_until>?")
    .bind(until, stamp, lease.owner, lease.fence, stamp).run();
  return Number(result.meta?.changes || 0) === 1 ? { ...lease, leaseUntil: until } : null;
}

export async function releaseSmnV3Lease(db, lease, now = Date.now()) {
  if (!lease) return false;
  const result = await db.prepare("UPDATE smn_v3_source_state SET lease_owner=NULL,lease_until=NULL,updated_at=? WHERE id=1 AND lease_owner=? AND lease_fence=?")
    .bind(iso(now), lease.owner, lease.fence).run();
  return Number(result.meta?.changes || 0) === 1;
}

export async function loadSmnV3SourceState(db, origin = "ssl.smn.gob.ar") {
  return db.prepare(`SELECT state.*,
    (SELECT retry_after FROM smn_origin_control WHERE origin=?) AS origin_retry_after
    FROM (SELECT 1 AS id) seed LEFT JOIN smn_v3_source_state state ON state.id=seed.id`).bind(origin).first();
}

export async function loadSmnV3ChannelState(db, channel, origin) {
  return db.prepare(`SELECT channel.*,
    (SELECT retry_after FROM smn_origin_control WHERE origin=?) AS origin_retry_after
    FROM (SELECT ? AS wanted) seed LEFT JOIN smn_v3_channel_state channel ON channel.channel=seed.wanted`)
    .bind(origin, channel).first();
}

export async function reserveSmnV3SatRequests(db, lease, { date, requested, dailyLimit, now = Date.now() }) {
  const stamp = iso(now);
  const result = await db.prepare(`UPDATE smn_v3_channel_state SET
    request_budget_date=?,requests_reserved=CASE WHEN request_budget_date=? THEN requests_reserved+? ELSE ? END,updated_at=?
    WHERE channel='sat' AND ${GUARD}
      AND (request_budget_date<>? OR request_budget_date IS NULL OR requests_reserved+?<=?)`)
    .bind(date, date, requested, requested, stamp, lease.owner, lease.fence, stamp, date, requested, dailyLimit).run();
  if (Number(result.meta?.changes || 0) !== 1) return null;
  return db.prepare("SELECT request_budget_date AS date,requests_reserved AS reserved FROM smn_v3_channel_state WHERE channel='sat'").first();
}

export async function loadSmnV3Snapshot(db) {
  const snapshot = emptySnapshot();
  const [rows, state] = await Promise.all([
    db.prepare("SELECT * FROM smn_v3_alert_snapshot ORDER BY identifier,info_index").all(),
    loadSmnV3SourceState(db)
  ]);
  snapshot.generation = Number(state?.generation || 0);
  snapshot.source = {
    status: state?.source_status || "never_synchronized", lastAttemptAt: state?.last_attempt_at || null,
    lastSuccessAt: state?.last_success_at || null, lastError: state?.last_error_code || null
  };
  for (const row of rows.results || []) {
    const alert = snapshot.alerts[row.identifier] ||= {
      identifier: row.identifier, sender: row.sender, sent: row.sent_at, msgType: row.msg_type,
      references: JSON.parse(row.references_json || "[]"), sourceUrl: row.source_url, infos: []
    };
    alert.infos.push({
      infoIndex: row.info_index, event: row.event, severity: row.severity, urgency: row.urgency,
      certainty: row.certainty, effective: row.effective_at, onset: row.onset_at, expires: row.expires_at,
      headline: row.headline, description: row.description, instruction: row.instruction,
      coverageStatus: row.coverage_status, coverage: JSON.parse(row.coverage_json || "[]")
    });
  }
  return snapshot;
}

export async function loadSmnV3DocumentStates(db, urls) {
  if (!urls.length) return new Map();
  const rows = await db.prepare("SELECT * FROM smn_v3_document_version WHERE source_url IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(urls)).all();
  return new Map((rows.results || []).map((row) => [row.source_url, row]));
}

export async function loadSmnV3Tombstones(db, identifiers) {
  const unique = [...new Set(identifiers.filter(Boolean))];
  if (!unique.length) return {};
  const rows = await db.prepare(`SELECT * FROM smn_v3_alert_tombstone t WHERE EXISTS (
    SELECT 1 FROM json_each(?) j WHERE t.identifier=j.value OR t.identifier LIKE j.value || '.%' OR j.value LIKE t.identifier || '.%')`)
    .bind(JSON.stringify(unique)).all();
  return Object.fromEntries((rows.results || []).map((row) => [row.identifier, { sent: row.sent_at, successor: row.successor_identifier, type: row.relation_type }]));
}

function guardedInsert(db, sql, values, lease, stamp) {
  return db.prepare(`${sql} SELECT ${values.map(() => "?").join(",")} WHERE ${GUARD}`)
    .bind(...values, lease.owner, lease.fence, stamp);
}

export async function persistSmnV3Cycle(db, lease, {
  snapshot, documentResults = [], source, coverageStatus = "partial", candidateCount = 0,
  pendingCount = 0, replaceSnapshot = true, channel = "primary", metrics = {}, indexCandidates, now = Date.now()
}) {
  const stamp = iso(now);
  const statements = [db.prepare(`UPDATE smn_v3_source_state SET updated_at=updated_at WHERE id=1 AND lease_owner=? AND lease_fence=? AND lease_until>?`).bind(lease.owner, lease.fence, stamp)];
  if (replaceSnapshot) {
    statements.push(db.prepare(`DELETE FROM smn_v3_alert_snapshot WHERE ${GUARD}`).bind(lease.owner, lease.fence, stamp));
    for (const alert of Object.values(snapshot.alerts || {})) for (const info of alert.infos) {
      const values = [alert.identifier, info.infoIndex, alert.sender, alert.sent, alert.msgType, info.event, info.severity, info.urgency,
        info.certainty, info.effective, info.onset, info.expires, info.headline, info.description, info.instruction,
        info.coverageStatus, JSON.stringify(info.coverage || []), JSON.stringify(alert.references || []), alert.sourceUrl || "", snapshot.generation, stamp];
      statements.push(guardedInsert(db, `INSERT INTO smn_v3_alert_snapshot(identifier,info_index,sender,sent_at,msg_type,event,severity,urgency,certainty,effective_at,onset_at,expires_at,headline,description,instruction,coverage_status,coverage_json,references_json,source_url,generation,updated_at)`, values, lease, stamp));
    }
    for (const [identifier, tombstone] of Object.entries(snapshot.tombstones || {})) {
      statements.push(db.prepare(`INSERT INTO smn_v3_alert_tombstone(identifier,successor_identifier,relation_type,sent_at,updated_at)
        SELECT ?,?,?,?,? WHERE ${GUARD}
        ON CONFLICT(identifier) DO UPDATE SET successor_identifier=excluded.successor_identifier,relation_type=excluded.relation_type,sent_at=excluded.sent_at,updated_at=excluded.updated_at
        WHERE excluded.sent_at>smn_v3_alert_tombstone.sent_at`)
        .bind(identifier, tombstone.successor, tombstone.type, tombstone.sent, stamp, lease.owner, lease.fence, stamp));
    }
  }
  for (const result of documentResults) {
    const retryAt = result.outcome === "retry" ? iso(now + Math.min(6 * 60 * 60 * 1000, 15 * 60 * 1000 * 2 ** Math.min(4, Number(result.attempts || 0)))) : null;
    statements.push(db.prepare(`INSERT INTO smn_v3_document_version(source_url,rss_signature,etag,last_modified,identifier,sent_at,outcome,attempts,next_retry_at,last_seen_generation,processed_at,reason)
      SELECT ?,?,?,?,?,?,?,1,?,?,?,? WHERE ${GUARD}
      ON CONFLICT(source_url) DO UPDATE SET rss_signature=excluded.rss_signature,etag=COALESCE(excluded.etag,smn_v3_document_version.etag),last_modified=COALESCE(excluded.last_modified,smn_v3_document_version.last_modified),identifier=COALESCE(excluded.identifier,smn_v3_document_version.identifier),sent_at=COALESCE(excluded.sent_at,smn_v3_document_version.sent_at),outcome=excluded.outcome,attempts=CASE WHEN excluded.outcome='retry' THEN smn_v3_document_version.attempts+1 ELSE 1 END,next_retry_at=excluded.next_retry_at,last_seen_generation=excluded.last_seen_generation,processed_at=excluded.processed_at,reason=excluded.reason`)
      .bind(result.sourceUrl, result.rssSignature, result.etag || null, result.lastModified || null, result.identifier || null, result.sent || null,
        result.outcome, retryAt, snapshot.generation, stamp, result.reason || null, lease.owner, lease.fence, stamp));
  }
  if (source.origin) {
    if (source.retryAfter) {
      statements.push(db.prepare(`INSERT INTO smn_origin_control(origin,consecutive_failures,retry_after,updated_at)
        SELECT ?,1,?,? WHERE ${GUARD}
        ON CONFLICT(origin) DO UPDATE SET consecutive_failures=smn_origin_control.consecutive_failures+1,
          retry_after=CASE WHEN excluded.retry_after>COALESCE(smn_origin_control.retry_after,'') THEN excluded.retry_after ELSE smn_origin_control.retry_after END,
          updated_at=excluded.updated_at`)
        .bind(source.origin, source.retryAfter, stamp, lease.owner, lease.fence, stamp));
    } else if (source.success) {
      statements.push(db.prepare(`UPDATE smn_origin_control SET consecutive_failures=0,retry_after=NULL,updated_at=?
        WHERE origin=? AND ${GUARD}`).bind(stamp, source.origin, lease.owner, lease.fence, stamp));
    }
  }
  if (channel === "primary") {
    statements.push(db.prepare(`UPDATE smn_v3_source_state SET generation=?,source_status=?,coverage_status=?,etag=COALESCE(?,etag),last_modified=COALESCE(?,last_modified),retry_after=CASE WHEN ? THEN ? ELSE retry_after END,last_attempt_at=?,last_revalidated_at=CASE WHEN ? THEN ? ELSE last_revalidated_at END,last_success_at=CASE WHEN ? THEN ? ELSE last_success_at END,last_useful_sync_at=CASE WHEN ?>0 THEN ? ELSE last_useful_sync_at END,last_error_code=?,current_candidate_count=?,current_pending_count=?,updated_at=? WHERE id=1 AND lease_owner=? AND lease_fence=? AND lease_until>?`)
      .bind(snapshot.generation, source.status, coverageStatus, source.etag || null, source.lastModified || null,
        source.updateStateRetryAfter === false ? 0 : 1, source.retryAfter || null,
        stamp, source.revalidated ? 1 : 0, stamp, source.success ? 1 : 0, stamp, Number(source.changed || 0), stamp,
        source.error || null, candidateCount, pendingCount, stamp, lease.owner, lease.fence, stamp));
  } else {
    statements.push(db.prepare(`UPDATE smn_v3_source_state SET generation=?,updated_at=? WHERE id=1 AND lease_owner=? AND lease_fence=? AND lease_until>?`)
      .bind(snapshot.generation, stamp, lease.owner, lease.fence, stamp));
    statements.push(db.prepare(`INSERT INTO smn_v3_channel_state(channel,source_status,coverage_status,etag,last_modified,retry_after,last_attempt_at,last_revalidated_at,last_success_at,last_useful_sync_at,last_error_code,current_candidate_count,current_pending_count,requests_last_cycle,response_bytes_last_cycle,duration_ms_last_cycle,index_candidates_json,updated_at)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE ${GUARD}
      ON CONFLICT(channel) DO UPDATE SET source_status=excluded.source_status,coverage_status=excluded.coverage_status,etag=COALESCE(excluded.etag,smn_v3_channel_state.etag),last_modified=COALESCE(excluded.last_modified,smn_v3_channel_state.last_modified),retry_after=excluded.retry_after,last_attempt_at=excluded.last_attempt_at,last_revalidated_at=CASE WHEN ? THEN excluded.last_revalidated_at ELSE smn_v3_channel_state.last_revalidated_at END,last_success_at=CASE WHEN ? THEN excluded.last_success_at ELSE smn_v3_channel_state.last_success_at END,last_useful_sync_at=CASE WHEN ?>0 THEN excluded.last_useful_sync_at ELSE smn_v3_channel_state.last_useful_sync_at END,last_error_code=excluded.last_error_code,current_candidate_count=excluded.current_candidate_count,current_pending_count=excluded.current_pending_count,requests_last_cycle=excluded.requests_last_cycle,response_bytes_last_cycle=excluded.response_bytes_last_cycle,duration_ms_last_cycle=excluded.duration_ms_last_cycle,index_candidates_json=COALESCE(excluded.index_candidates_json,smn_v3_channel_state.index_candidates_json),updated_at=excluded.updated_at`)
      .bind(channel, source.status, coverageStatus, source.etag || null, source.lastModified || null, source.retryAfter || null,
        stamp, stamp, stamp, stamp, source.error || null, candidateCount, pendingCount, Number(metrics.requests || 0),
        Number(metrics.indexBytes || 0) + Number(metrics.capBytes || 0), Number(metrics.durationMs || 0), Array.isArray(indexCandidates) ? JSON.stringify(indexCandidates) : null, stamp,
        lease.owner, lease.fence, stamp, source.revalidated ? 1 : 0, source.success ? 1 : 0, Number(source.changed || 0)));
  }
  const results = await db.batch(statements);
  if (Number(results[0]?.meta?.changes || 0) !== 1 || Number(results.at(-1)?.meta?.changes || 0) !== 1) throw new Error("SMN_V3_LEASE_LOST");
  return { statements: statements.length, rowsWritten: results.reduce((sum, result) => sum + Number(result.meta?.changes || 0), 0) };
}
