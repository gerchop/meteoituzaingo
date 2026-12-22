import { corsHeaders } from "./cors.js";

export const PRODUCT_VERSION = "1.20.0";
export const BACKEND_VERSION = "1.22.0";
export const BACKEND_RELEASE = "RC16-SMN-DUAL";
export const RELEASE_DATE = "2026-12-22";
export const API_CONTRACT_VERSION = "1";
export const SCHEMA_COMPATIBILITY = "0001-0025";

export function versionResponse(request, env) {
  const metadata = env?.CF_VERSION_METADATA;
  const headers = corsHeaders(request, env);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "public, max-age=300");
  return new Response(JSON.stringify({
    ok: true,
    productVersion: PRODUCT_VERSION,
    backendVersion: BACKEND_VERSION,
    release: BACKEND_RELEASE,
    buildId: typeof metadata?.id === "string" ? metadata.id : null,
    releaseDate: RELEASE_DATE,
    apiContractVersion: API_CONTRACT_VERSION,
    schemaCompatibility: SCHEMA_COMPATIBILITY
  }), { status: 200, headers });
}
