export function selectSmnIngestor(env, { legacy, v2, v3 = null }) {
  if (env?.SMN_V3_ENABLED === "true") {
    if (typeof v3 !== "function") throw new Error("SMN_V3_HANDLER_MISSING");
    return v3;
  }
  return env?.SMN_V2_ENABLED === "true" ? v2 : legacy;
}

export function selectSmnAlertsReader(env, { v2, v3 = null }) {
  if (env?.SMN_V3_ENABLED === "true") {
    if (typeof v3 !== "function") throw new Error("SMN_V3_READER_MISSING");
    return v3;
  }
  return v2;
}
