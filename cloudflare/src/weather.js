const WEATHER_ENDPOINT = "https://api.weather.com/v2/pws/observations/current";
export const WEATHER_TIMEOUT_MS = 8000;
const DIRECTIONS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSO", "SO", "OSO", "O", "ONO", "NO", "NNO"];

export class WeatherAcquisitionError extends Error {
  constructor(category, phase, { status = null, durationMs = null } = {}) {
    super(category); this.name = "WeatherAcquisitionError"; this.captureCategory = category;
    this.capturePhase = phase; this.httpStatus = status; this.durationMs = durationMs;
  }
}

function finiteOrNull(value) { return Number.isFinite(value) ? value : null; }

export function normalizeWeatherObservation(payload) {
  const observation = payload && Array.isArray(payload.observations) ? payload.observations[0] : null;
  if (!observation || !observation.metric || !Number.isFinite(observation.metric.temp)) throw new Error("Respuesta Weather.com sin observación métrica válida");
  const timestamp = Date.parse(observation.obsTimeUtc || observation.obsTimeLocal || "");
  if (!Number.isFinite(timestamp)) throw new Error("Observación Weather.com sin timestamp válido");
  const metric = observation.metric;
  const feelsLike = Number.isFinite(metric.windChill) ? metric.windChill : metric.heatIndex;
  return {
    observedAt: new Date(timestamp).toISOString(),
    temperature: metric.temp,
    feelsLike: finiteOrNull(feelsLike),
    humidity: finiteOrNull(observation.humidity),
    pressure: finiteOrNull(metric.pressure),
    windSpeed: finiteOrNull(metric.windSpeed),
    windGust: finiteOrNull(metric.windGust),
    windDirection: Number.isFinite(observation.winddir) ? DIRECTIONS[Math.round(observation.winddir / 22.5) % 16] : typeof observation.winddir === "string" ? observation.winddir : null,
    windDirectionDegrees: finiteOrNull(observation.winddir),
    precipRate: finiteOrNull(metric.precipRate),
    precipTotal: finiteOrNull(metric.precipTotal),
    dewPoint: finiteOrNull(metric.dewpt),
    weatherCondition: observation.wxPhraseMedium || observation.wxPhraseLong || observation.wxPhraseShort || null
  };
}

export async function fetchWeatherObservation(env, { fetcher = fetch, now = Date.now, timeoutMs = WEATHER_TIMEOUT_MS } = {}) {
  const started = now();
  const fail = (category, phase, details = {}) => new WeatherAcquisitionError(category, phase, { durationMs: Math.max(0, now() - started), ...details });
  if (!env.WEATHER_API_KEY || !env.WEATHER_STATION_ID) throw fail("WEATHER_CONFIG", "config");
  const params = new URLSearchParams({ stationId: env.WEATHER_STATION_ID, format: "json", units: "m", numericPrecision: "decimal", apiKey: env.WEATHER_API_KEY });
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response;
    try { response = await fetcher(`${WEATHER_ENDPOINT}?${params.toString()}`, { signal: controller.signal }); }
    catch (error) {
      throw fail(error?.name === "AbortError" ? "WEATHER_TIMEOUT" : error instanceof TypeError ? "WEATHER_NETWORK" : "CAPTURE_ERROR", "fetch");
    }
    if (!response.ok) throw fail([401, 403].includes(response.status) ? "WEATHER_AUTH" : "WEATHER_HTTP", "http", { status: response.status });
    let text;
    try { text = await response.text(); }
    catch (error) {
      throw fail(error?.name === "AbortError" ? "WEATHER_TIMEOUT" : error instanceof TypeError ? "WEATHER_NETWORK" : "CAPTURE_ERROR", "body");
    }
    let payload;
    try { payload = JSON.parse(text); } catch { throw fail("WEATHER_JSON", "json"); }
    try {
      const observation = normalizeWeatherObservation(payload);
      return { ...observation, acquisition: { phase: "complete", result: "received", httpStatus: response.status, durationMs: Math.max(0, now() - started) } };
    } catch (error) { throw fail("WEATHER_PAYLOAD", /timestamp/i.test(String(error?.message || "")) ? "validation" : "normalization"); }
  } finally { clearTimeout(timer); }
}
