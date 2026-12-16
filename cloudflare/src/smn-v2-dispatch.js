export function selectSmnIngestor(env, { legacy, v2 }) {
  return env?.SMN_V2_ENABLED === "true" ? v2 : legacy;
}
