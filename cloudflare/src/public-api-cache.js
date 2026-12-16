const ART = "America/Argentina/Buenos_Aires";
const CACHEABLE = new Set([
  "/api/current", "/api/history", "/api/history/info", "/api/daily-summary",
  "/api/statistics", "/api/statistics/info", "/api/records", "/api/stats/today",
  "/api/stats/daily", "/api/compare", "/api/alerts", "/api/advisories",
  "/api/forecast/hourly", "/api/forecast/daily"
]);
const inFlight = new Map();
const CURRENT_STALE_MS = 30 * 60 * 1000;
const SMN_STALE_MS = 25 * 60 * 1000;

function artDate(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: ART, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function publicApiCacheTtl(url, now = new Date()) {
  const path = url.pathname;
  if (!CACHEABLE.has(path)) return 0;
  if (["/api/alerts", "/api/advisories"].includes(path)) return 60;
  if (path === "/api/current") return 30;
  if (path.startsWith("/api/forecast/")) return 300;
  if (["/api/history/info", "/api/statistics/info"].includes(path)) return 600;
  if (path === "/api/records") return 600;
  if (["/api/stats/today", "/api/compare"].includes(path)) return 120;
  if (path === "/api/stats/daily") return 3600;
  if (path === "/api/daily-summary") {
    const date = url.searchParams.get("date");
    return date && date < artDate(now) ? 3600 : 120;
  }
  if (path === "/api/history") return url.searchParams.has("date") ? 3600 : url.searchParams.get("hours") === "24" ? 120 : 600;
  if (path === "/api/statistics") {
    const value = url.searchParams.get("value");
    return value && !artDate(now).startsWith(value) ? 3600 : 300;
  }
  return 0;
}

function cacheKey(request) {
  const url = new URL(request.url); url.hash = "";
  const allowed={"/api/history":["hours","days"],"/api/daily-summary":["date"],"/api/statistics":["period","value"],"/api/stats/daily":["date"],"/api/compare":["period","date"]}[url.pathname]||[];
  if(CACHEABLE.has(url.pathname)){const normalized=new URLSearchParams();for(const key of allowed){if(!url.searchParams.has(key))continue;let value=url.searchParams.get(key);if(url.pathname==="/api/history"&&["hours","days"].includes(key)&&value!==""&&Number.isFinite(Number(value)))value=String(Number(value));normalized.set(key,value);}url.search=normalized.toString();}
  url.searchParams.sort();
  const origin = request.headers.get("Origin") || "";
  if (origin) url.searchParams.set("__meteo_origin", origin);
  return new Request(url.toString(), { method: "GET" });
}

function marked(response, outcome) {
  const copy = new Response(response.body, response); copy.headers.set("X-Meteo-Cache", outcome); return copy;
}

async function temporalSafe(response, path, now) {
  if (!["/api/current", "/api/alerts"].includes(path) || !response.headers.get("Content-Type")?.includes("application/json")) return response;
  let body;
  try { body = await response.clone().json(); } catch { return response; }
  if (path === "/api/current" && body?.sourceStatus === "available") {
    const observedAt = Date.parse(body?.observation?.observedAt || body?.data?.observedAt || "");
    if (!Number.isFinite(observedAt) || now.getTime() - observedAt > CURRENT_STALE_MS) body.sourceStatus = Number.isFinite(observedAt) ? "stale" : "unavailable";
  }
  if (path === "/api/alerts") {
    if (Array.isArray(body?.alerts)) body.alerts = body.alerts.filter((alert) => Number.isFinite(Date.parse(alert?.expires || "")) && Date.parse(alert.expires) > now.getTime());
    const lastSuccess = Date.parse(body?.source?.lastSuccessAt || body?.updatedAt || "");
    const cooldown = Date.parse(body?.source?.cooldownUntil || "");
    if (body?.sourceStatus === "available" && (!Number.isFinite(lastSuccess) || now.getTime() - lastSuccess > SMN_STALE_MS || Number.isFinite(cooldown) && cooldown > now.getTime())) {
      body.sourceStatus = Number.isFinite(lastSuccess) ? "stale" : "unavailable";
      if (body.source) body.source.status = body.sourceStatus;
    }
  }
  return new Response(JSON.stringify(body), response);
}

export async function withPublicApiCache(request, ctx, handler, cacheStorage = globalThis.caches, now = new Date()) {
  const ttl = publicApiCacheTtl(new URL(request.url), now);
  const publicGet = request.method === "GET" && !request.headers.has("Authorization") && !request.headers.has("Cookie");
  if (!ttl || !publicGet || !cacheStorage?.default) return handler();
  const url = new URL(request.url); const key = cacheKey(request); let hit = null;
  try { hit = await cacheStorage.default.match(key); } catch (error) { console.warn("[public-cache] match failed", error?.message || "unknown"); }
  if (hit) return marked(await temporalSafe(hit, url.pathname, now), "HIT");
  const pending = inFlight.get(key.url);
  if (pending) return marked((await pending).clone(), "COALESCED");
  const work = (async () => {
    const response = await temporalSafe(await handler(), url.pathname, now); const contentType = response.headers.get("Content-Type") || ""; const policy = response.headers.get("Cache-Control") || "";
    const privateResponse = /(?:^|,)\s*(?:private|no-store)\b/i.test(policy) || response.headers.has("Set-Cookie");
    if (!response.ok || !contentType.includes("application/json") || privateResponse) return marked(response, "BYPASS");
    const stored = new Response(response.clone().body, response);
    stored.headers.set("Cache-Control", `public, max-age=${Math.min(ttl, 120)}, s-maxage=${ttl}`);
    stored.headers.set("X-Meteo-Cache", "MISS");
    const write = cacheStorage.default.put(key, stored.clone()).catch((error) => console.warn("[public-cache] put failed", error?.message || "unknown"));
    if (ctx?.waitUntil) ctx.waitUntil(write); else await write;
    return stored;
  })();
  inFlight.set(key.url, work);
  try { return await work; } finally { if (inFlight.get(key.url) === work) inFlight.delete(key.url); }
}
