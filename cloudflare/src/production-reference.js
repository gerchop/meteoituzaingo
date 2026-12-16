var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/cors.js
var DEFAULT_ORIGINS = ["https://gerchop.github.io"];
function permittedOrigins(env) {
  const configured = (env.ALLOWED_ORIGINS || "").split(",").map(function(origin) {
    return origin.trim();
  }).filter(Boolean);
  return Array.from(new Set(DEFAULT_ORIGINS.concat(configured)));
}
__name(permittedOrigins, "permittedOrigins");
function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const headers = new Headers({ "Vary": "Origin" });
  if (origin && permittedOrigins(env).includes(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
    headers.set("Access-Control-Max-Age", "86400");
  }
  return headers;
}
__name(corsHeaders, "corsHeaders");
function jsonResponse(request, env, body, status = 200) {
  const headers = corsHeaders(request, env);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "public, max-age=60");
  return new Response(JSON.stringify(body), { status, headers });
}
__name(jsonResponse, "jsonResponse");

// src/database.js
async function insertObservation(database, observation) {
  const createdAt = (/* @__PURE__ */ new Date()).toISOString();
  const result = await database.prepare(`INSERT OR IGNORE INTO weather_observations (
    observed_at, temperature, feels_like, humidity, pressure, wind_speed, wind_gust,
    wind_direction, wind_direction_degrees, precip_rate, precip_total, dew_point,
    weather_condition, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(observation.observedAt, observation.temperature, observation.feelsLike, observation.humidity, observation.pressure, observation.windSpeed, observation.windGust, observation.windDirection, observation.windDirectionDegrees, observation.precipRate, observation.precipTotal, observation.dewPoint, observation.weatherCondition, createdAt).run();
  return { inserted: result.meta.changes === 1, observedAt: observation.observedAt };
}
__name(insertObservation, "insertObservation");
function serializeObservation(row) {
  if (!row) return null;
  return {
    observedAt: row.observed_at,
    temperature: row.temperature,
    feelsLike: row.feels_like,
    humidity: row.humidity,
    pressure: row.pressure,
    windSpeed: row.wind_speed,
    windGust: row.wind_gust,
    windDirection: row.wind_direction,
    windDirectionDegrees: row.wind_direction_degrees,
    precipRate: row.precip_rate,
    precipTotal: row.precip_total,
    dewPoint: row.dew_point,
    weatherCondition: row.weather_condition
  };
}
__name(serializeObservation, "serializeObservation");

// src/weather.js
var WEATHER_ENDPOINT = "https://api.weather.com/v2/pws/observations/current";
var DIRECTIONS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSO", "SO", "OSO", "O", "ONO", "NO", "NNO"];
function finiteOrNull(value) {
  return Number.isFinite(value) ? value : null;
}
__name(finiteOrNull, "finiteOrNull");
function normalizeWeatherObservation(payload) {
  const observation = payload && Array.isArray(payload.observations) ? payload.observations[0] : null;
  if (!observation || !observation.metric || !Number.isFinite(observation.metric.temp)) throw new Error("Respuesta Weather.com sin observaci\xF3n m\xE9trica v\xE1lida");
  const timestamp4 = Date.parse(observation.obsTimeUtc || observation.obsTimeLocal || "");
  if (!Number.isFinite(timestamp4)) throw new Error("Observaci\xF3n Weather.com sin timestamp v\xE1lido");
  const metric = observation.metric;
  const feelsLike = Number.isFinite(metric.windChill) ? metric.windChill : metric.heatIndex;
  return {
    observedAt: new Date(timestamp4).toISOString(),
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
__name(normalizeWeatherObservation, "normalizeWeatherObservation");
async function fetchWeatherObservation(env) {
  if (!env.WEATHER_API_KEY) throw new Error("WEATHER_API_KEY no est\xE1 configurado");
  const params = new URLSearchParams({ stationId: env.WEATHER_STATION_ID, format: "json", units: "m", numericPrecision: "decimal", apiKey: env.WEATHER_API_KEY });
  const response = await fetch(`${WEATHER_ENDPOINT}?${params.toString()}`);
  if (!response.ok) throw new Error(`Weather.com respondi\xF3 ${response.status}`);
  return normalizeWeatherObservation(await response.json());
}
__name(fetchWeatherObservation, "fetchWeatherObservation");

// src/social-forecast.js
var TIME_ZONE = "America/Argentina/Buenos_Aires";
var BLOG_URL = "https://meteoituzaingo.blogspot.com/";
var MAX_POST_LENGTH = 270;
var POP_RELEVANT = 40;
var POP_WITH_PRECIPITATION = 20;
var GUST_RELEVANT_KMH = 35;
var WINDY_SPEED_KMH = 30;
var WINDY_GUST_KMH = 45;
var FEELS_LIKE_DIFFERENCE_C = 3;
var COLD_C = 10;
var VERY_COLD_C = 5;
var HOT_C = 30;
var VERY_HOT_C = 35;
var MIN_SYMBOL_COVERAGE = 0.6;
var METEORED_REFRESH_INTERVAL_MS = 4 * 60 * 60 * 1e3;
var METEORED_ART_REFRESH_HOURS = [0, 4, 8, 12, 16, 20];
var METEORED_LOCK_MS = 5 * 60 * 1e3;
var METEORED_QUOTA_BACKOFF_MS = 24 * 60 * 60 * 1e3;
var METEORED_AUTH_BACKOFF_MS = 24 * 60 * 60 * 1e3;
var METEORED_FAILURE_BACKOFF_MS = 60 * 60 * 1e3;
var METEORED_MAX_STALE_MS = { hourly: 12 * 60 * 60 * 1e3, daily: 48 * 60 * 60 * 1e3 };
var MIN_HOURLY_FUTURE_SLOTS = 1;
var HOURLY_MAX_START_AGE_AT_UPDATE_MS = 24 * 60 * 60 * 1e3;
var HOURLY_MAX_START_FUTURE_AT_UPDATE_MS = 2 * 60 * 60 * 1e3;
var HOURLY_MAX_SLOT_HORIZON_MS = 30 * 60 * 60 * 1e3;
var PERIODS = [
  { id: "dawn", label: "Madrugada", hours: [0, 1, 2, 3, 4, 5] },
  { id: "morning", label: "Ma\xF1ana", hours: [6, 7, 8, 9, 10, 11] },
  { id: "afternoon", label: "Tarde", hours: [12, 13, 14, 15, 16, 17] },
  { id: "night", label: "Noche", hours: [18, 19, 20, 21, 22, 23] }
];
var VALIDATED_SYMBOLS = {
  3: { text: "Nubes y claros.", kind: "partly" },
  4: { text: "Parcialmente nuboso.", kind: "partly" },
  5: { text: "Cubierto.", kind: "covered" },
  12: { text: "Lluvia d\xE9bil con cielo parcialmente nuboso.", kind: "light-rain" },
  13: { text: "Lluvia d\xE9bil con cielo cubierto.", kind: "light-rain" }
};
var DIRECTIONS2 = { N: "Norte", NNE: "Norte", NE: "Noreste", ENE: "Noreste", E: "Este", ESE: "Este", SE: "Sudeste", SSE: "Sudeste", S: "Sur", SSO: "Sudoeste", SO: "Sudoeste", OSO: "Oeste", O: "Oeste", ONO: "Noroeste", NO: "Noroeste", NNO: "Noroeste", W: "Oeste", SW: "Sudoeste", NW: "Noroeste" };
var PROHIBITED_SOCIAL_TERMS = ["chaparrones", "tormentas", "tormentas fuertes", "tormentas severas", "granizo", "posible granizo", "niebla", "neblina", "heladas", "probables heladas", "tiempo severo", "tiempo grave", "lluvia torrencial", "lluvia intensa", "temporal"];
function localParts(value) {
  return Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(value).filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
}
__name(localParts, "localParts");
function argentinaDate(value = /* @__PURE__ */ new Date()) {
  const parts = localParts(value);
  return `${parts.year}-${parts.month}-${parts.day}`;
}
__name(argentinaDate, "argentinaDate");
function getNextMeteoredRefreshSlot(now = Date.now()) {
  const parts = localParts(new Date(now));
  const hour = Number(parts.hour);
  const nextHour = METEORED_ART_REFRESH_HOURS.find((slot2) => slot2 > hour);
  const date = nextHour === void 0 ? new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day) + 1)).toISOString().slice(0, 10) : `${parts.year}-${parts.month}-${parts.day}`;
  const slot = nextHour === void 0 ? 0 : nextHour;
  return Date.parse(`${date}T${String(slot).padStart(2, "0")}:00:00-03:00`);
}
__name(getNextMeteoredRefreshSlot, "getNextMeteoredRefreshSlot");
function number(value) {
  return Number.isFinite(value) ? value : null;
}
__name(number, "number");
function timestamp(value) {
  return typeof value === "number" ? value : Number(value);
}
__name(timestamp, "timestamp");
function intervalStart(hour) {
  const start = timestamp(hour?.start);
  const end = timestamp(hour?.end);
  if (Number.isFinite(start)) return !Number.isFinite(end) || end - start === 60 * 60 * 1e3 ? start : NaN;
  return Number.isFinite(end) ? end - 60 * 60 * 1e3 : NaN;
}
__name(intervalStart, "intervalStart");
function localHour(hour) {
  const time = intervalStart(hour);
  return Number.isFinite(time) ? Number(localParts(new Date(time)).hour) : null;
}
__name(localHour, "localHour");
function localIntervalDate(hour) {
  const time = intervalStart(hour);
  return Number.isFinite(time) ? argentinaDate(new Date(time)) : null;
}
__name(localIntervalDate, "localIntervalDate");
function values(hours, field) {
  return hours.map((hour) => number(hour[field])).filter((value) => value !== null);
}
__name(values, "values");
function min(list) {
  return list.length ? Math.min(...list) : null;
}
__name(min, "min");
function max(list) {
  return list.length ? Math.max(...list) : null;
}
__name(max, "max");
function roundedWind(value) {
  return Math.max(0, Math.round(value / 5) * 5);
}
__name(roundedWind, "roundedWind");
function formatNumber(value) {
  return Number.isFinite(value) ? value.toFixed(1).replace(".", ",").replace(",0", "") : null;
}
__name(formatNumber, "formatNumber");
function formatTemperature(value) {
  return Number.isFinite(value) ? `${Math.round(value)}\xB0` : null;
}
__name(formatTemperature, "formatTemperature");
function dominantDirection(hours) {
  const directions = hours.map((hour) => DIRECTIONS2[String(hour.wind_direction || "").toUpperCase()]).filter(Boolean);
  if (!directions.length) return null;
  const counts = directions.reduce((result, direction) => ({ ...result, [direction]: (result[direction] || 0) + 1 }), {});
  const predominant = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return predominant && predominant[1] / directions.length >= 0.55 ? predominant[0] : "variables";
}
__name(dominantDirection, "dominantDirection");
function symbols(hours) {
  return hours.map((hour) => Number(hour.symbol)).filter(Number.isFinite);
}
__name(symbols, "symbols");
function unknownSymbols(hours) {
  return [...new Set(symbols(hours).filter((symbol) => !VALIDATED_SYMBOLS[symbol]))];
}
__name(unknownSymbols, "unknownSymbols");
function dominantSymbol(hours) {
  const known = symbols(hours).filter((symbol) => VALIDATED_SYMBOLS[symbol]);
  if (!known.length) return null;
  const counts = known.reduce((result, symbol) => ({ ...result, [symbol]: (result[symbol] || 0) + 1 }), {});
  return Number(Object.entries(counts).sort((a, b) => b[1] - a[1] || Number(a[0]) - Number(b[0]))[0][0]);
}
__name(dominantSymbol, "dominantSymbol");
function hasCompleteCoverage(hours, expectedHours) {
  const received = hours.map(localHour).filter((hour) => Number.isInteger(hour));
  return expectedHours.every((hour) => received.filter((value) => value === hour).length === 1) && received.length === expectedHours.length;
}
__name(hasCompleteCoverage, "hasCompleteCoverage");
function summarizePeriod(definition, dayHours) {
  const hours = dayHours.filter((hour) => definition.hours.includes(localHour(hour)));
  const complete = hasCompleteCoverage(hours, definition.hours);
  const temperatures = values(hours, "temperature");
  const feelsLike = values(hours, "temperature_feels_like");
  const winds = values(hours, "wind_speed");
  const gusts = values(hours, "wind_gust");
  const pops = values(hours, "rain_probability");
  const rains = values(hours, "rain");
  const rainTotalMm = complete && rains.length === definition.hours.length ? rains.reduce((total, value) => total + value, 0) : null;
  const periodSymbols = symbols(hours);
  const unknown = unknownSymbols(hours);
  const knownSymbolHours = periodSymbols.filter((symbol) => VALIDATED_SYMBOLS[symbol]).length;
  const unknownSymbolHours = Math.max(0, hours.length - knownSymbolHours);
  const symbolCoverage = hours.length ? knownSymbolHours / hours.length : 0;
  const periodDominantSymbol = symbolCoverage >= MIN_SYMBOL_COVERAGE ? dominantSymbol(hours) : null;
  const precipitationSymbol = periodSymbols.some((symbol) => [12, 13].includes(symbol));
  const popMax = max(pops);
  const popMin = min(pops);
  const gustMax = max(gusts);
  const windMax = max(winds);
  const hasPrecipitation = precipitationSymbol || rainTotalMm !== null && rainTotalMm > 0;
  const showPop = Number.isFinite(popMax) && (popMax >= POP_RELEVANT || popMax >= POP_WITH_PRECIPITATION && hasPrecipitation);
  const windy = Number.isFinite(windMax) && windMax >= WINDY_SPEED_KMH || Number.isFinite(gustMax) && gustMax >= WINDY_GUST_KMH;
  const coldValue = min([min(temperatures), min(feelsLike)].filter(Number.isFinite));
  const heatValue = max([max(temperatures), max(feelsLike)].filter(Number.isFinite));
  const feelsDifference = hours.reduce((difference, hour) => Math.max(difference, Number.isFinite(hour.temperature) && Number.isFinite(hour.temperature_feels_like) ? Math.abs(hour.temperature - hour.temperature_feels_like) : 0), 0);
  const relevant = hasPrecipitation || Number.isFinite(popMax) && popMax >= POP_RELEVANT || windy || Number.isFinite(gustMax) && gustMax >= GUST_RELEVANT_KMH || Number.isFinite(coldValue) && coldValue <= COLD_C || Number.isFinite(heatValue) && heatValue >= HOT_C || feelsDifference >= FEELS_LIKE_DIFFERENCE_C;
  return { ...definition, hours, hoursCount: hours.length, complete, temperatureMin: min(temperatures), temperatureMax: max(temperatures), feelsLikeMin: min(feelsLike), feelsLikeMax: max(feelsLike), symbols: periodSymbols, knownSymbolHours, unknownSymbolHours, symbolCoverage, dominantSymbol: periodDominantSymbol, sky: periodDominantSymbol ? VALIDATED_SYMBOLS[periodDominantSymbol].text : null, unknownSymbols: unknown, precipitationProbabilityMin: popMin, precipitationProbabilityMax: popMax, rainTotalMm, windMin: min(winds), windMax, dominantWindDirection: dominantDirection(hours), gustMax, windy, feelsDifference, coldValue, heatValue, relevant, hasPrecipitation, showPop };
}
__name(summarizePeriod, "summarizePeriod");
function temperatureNote(period) {
  if (Number.isFinite(period.coldValue) && period.coldValue <= VERY_COLD_C) return "Muy fr\xEDo.";
  if (Number.isFinite(period.coldValue) && period.coldValue <= COLD_C) return "Fresco.";
  if (Number.isFinite(period.heatValue) && period.heatValue >= VERY_HOT_C) return "Muy caluroso.";
  if (Number.isFinite(period.heatValue) && period.heatValue >= HOT_C) return "Caluroso.";
  return null;
}
__name(temperatureNote, "temperatureNote");
function popNote(period) {
  if (!period.showPop) return null;
  const low = period.precipitationProbabilityMin;
  const high = period.precipitationProbabilityMax;
  if (!Number.isFinite(high)) return null;
  if (Number.isFinite(low) && low >= POP_RELEVANT && low !== high) return `Prob. de precipitaci\xF3n entre ${Math.round(low)} y ${Math.round(high)}%.`;
  return `Prob. de precipitaci\xF3n: hasta ${Math.round(high)}%.`;
}
__name(popNote, "popNote");
function windNote(period) {
  if (!Number.isFinite(period.windMin) || !Number.isFinite(period.windMax)) return null;
  const low = roundedWind(period.windMin);
  const high = roundedWind(period.windMax);
  const direction = period.dominantWindDirection === "variables" ? "variables" : period.dominantWindDirection ? `del ${period.dominantWindDirection}` : "";
  const gust = Number.isFinite(period.gustMax) && (period.windy || period.gustMax >= GUST_RELEVANT_KMH) ? ` R\xE1fagas de hasta ${Math.round(period.gustMax)} km/h.` : "";
  const text = period.windy ? `Ventoso, con vientos ${direction} de ${Math.min(low, high)} a ${Math.max(low, high)} km/h.${gust}` : `Vientos ${direction} de ${Math.min(low, high)} a ${Math.max(low, high)} km/h.${gust}`;
  return text.replace("  ", " ");
}
__name(windNote, "windNote");
function feelsLikeNote(period) {
  return period.feelsDifference >= FEELS_LIKE_DIFFERENCE_C && Number.isFinite(period.feelsLikeMin) ? `Sensaci\xF3n t\xE9rmica m\xEDnima de ${formatTemperature(period.feelsLikeMin)}.` : null;
}
__name(feelsLikeNote, "feelsLikeNote");
function periodBlock(period) {
  const lines = [period.sky, popNote(period), period.rainTotalMm !== null && period.rainTotalMm > 0 ? `Precipitaci\xF3n prevista: ${formatNumber(period.rainTotalMm)} mm.` : null, windNote(period), temperatureNote(period), feelsLikeNote(period)].filter(Boolean);
  return lines.length ? `${period.label}:
${lines.join("\n")}` : null;
}
__name(periodBlock, "periodBlock");
function mergeStablePeriods(periods) {
  const result = [];
  for (const period of periods) {
    const previous = result.at(-1);
    const canMerge = previous && !previous.relevant && !period.relevant && previous.sky && previous.sky === period.sky && !previous.unknownSymbols.length && !period.unknownSymbols.length && previous.id === "morning" && period.id === "afternoon";
    if (!canMerge) {
      result.push(period);
      continue;
    }
    const definition = { id: "morning-afternoon", label: "Ma\xF1ana y tarde", hours: previous.hours.concat(period.hours).map(localHour) };
    result[result.length - 1] = summarizePeriod(definition, previous.hours.concat(period.hours));
  }
  return result;
}
__name(mergeStablePeriods, "mergeStablePeriods");
function splitPosts(blocks2) {
  const posts = [];
  let current = "";
  blocks2.forEach((block) => {
    const candidate = current ? `${current}

${block}` : block;
    if (candidate.length <= MAX_POST_LENGTH) current = candidate;
    else {
      if (current) posts.push(current);
      current = block;
    }
  });
  if (current) posts.push(current);
  return posts.length > 1 ? posts.map((post, index) => `${index + 1}/${posts.length}
${post}`) : posts;
}
__name(splitPosts, "splitPosts");
function dayTemperatures(hours, daily, date) {
  const dailyItem = (daily.days || []).find((item) => argentinaDate(new Date(timestamp(item.start))) === date);
  if (dailyItem && number(dailyItem.temperature_min) !== null && number(dailyItem.temperature_max) !== null) return { min: dailyItem.temperature_min, max: dailyItem.temperature_max };
  const hourlyTemperatures = values(hours, "temperature");
  return hourlyTemperatures.length ? { min: Math.min(...hourlyTemperatures), max: Math.max(...hourlyTemperatures) } : null;
}
__name(dayTemperatures, "dayTemperatures");
function assertAllowedText(text) {
  const normalized = text.toLocaleLowerCase("es-AR");
  const forbidden = PROHIBITED_SOCIAL_TERMS.find((term) => normalized.includes(term));
  if (forbidden) throw new Error(`Texto social contiene un t\xE9rmino no validado: ${forbidden}`);
}
__name(assertAllowedText, "assertAllowedText");
function buildSocialForecastFromData(hourly, daily, date = argentinaDate()) {
  const hours = (hourly.hours || []).filter((hour) => localIntervalDate(hour) === date && Number.isFinite(localHour(hour)));
  const temperatures = dayTemperatures(hours, daily, date);
  const periods = PERIODS.map((definition) => summarizePeriod(definition, hours));
  const unknown = [...new Set(periods.flatMap((period) => period.unknownSymbols))];
  const dailyItem = (daily.days || []).find((item) => argentinaDate(new Date(timestamp(item.start))) === date);
  const dailyTemperatures = dailyItem && number(dailyItem.temperature_min) !== null && number(dailyItem.temperature_max) !== null ? { min: dailyItem.temperature_min, max: dailyItem.temperature_max } : null;
  const completePeriods = periods.filter((period) => period.complete);
  const isComplete = completePeriods.length === PERIODS.length && temperatures;
  const dailySky = VALIDATED_SYMBOLS[Number(dailyItem?.symbol)]?.text || null;
  const dailyPop = number(dailyItem?.rain_probability);
  if (!isComplete && !completePeriods.length && !dailyTemperatures) return { date, status: "incomplete", parts: [], originalText: "", sourceSummary: { hourlyHours: hours.length, unknownSymbols: unknown, periods, mode: "incomplete" } };
  const mode = isComplete ? "complete" : completePeriods.length ? "partial_hourly" : "daily_general";
  const renderedPeriods = mergeStablePeriods(isComplete ? periods : completePeriods).map(periodBlock).filter(Boolean);
  const general = mode === "daily_general" ? [dailySky, Number.isFinite(dailyPop) ? `Prob. de precipitaci\xF3n: hasta ${Math.round(dailyPop)}%.` : null].filter(Boolean) : [];
  const extrema = dailyTemperatures || temperatures;
  const blocks2 = [mode === "complete" ? "Pron\xF3stico para hoy:" : mode === "daily_general" ? "Pron\xF3stico general para hoy:" : "Pron\xF3stico parcial para hoy:", ...general, ...renderedPeriods, `Temp.: m\xEDn. ${formatTemperature(extrema.min)} / m\xE1x. ${formatTemperature(extrema.max)}`, `Blog: ${BLOG_URL}`];
  const originalText = blocks2.join("\n\n");
  assertAllowedText(originalText);
  return { date, status: isComplete ? "complete" : "partial", generatedAt: (/* @__PURE__ */ new Date()).toISOString(), originalText, parts: splitPosts(blocks2), minTemp: extrema.min, maxTemp: extrema.max, sourceSummary: { generatorVersion: "1.13.1", mode, hourlyHours: hours.length, sourceStart: hourly.start || null, relevant: periods.some((period) => period.relevant) ? "RELEVANT" : "NORMAL", symbols: hours.map((hour) => hour.symbol), unknownSymbols: unknown, periods } };
}
__name(buildSocialForecastFromData, "buildSocialForecastFromData");
var MeteoredUpstreamError = class extends Error {
  static {
    __name(this, "MeteoredUpstreamError");
  }
  constructor(status, retryAfterMs = null) {
    super(`Meteored respondi\xF3 ${status}`);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
};
function retryAfterMilliseconds(value, now) {
  if (!value) return null;
  if (/^\d+$/.test(value)) return Math.max(0, Number(value) * 1e3);
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? Math.max(0, parsed - now) : null;
}
__name(retryAfterMilliseconds, "retryAfterMilliseconds");
async function fetchAndStoreForecast(database, env, type, now) {
  if (!env.METEORED_API_KEY || !env.METEORED_LOCATION_HASH) throw new Error("Pron\xF3stico Meteored no configurado");
  const response = await fetch(`https://api.meteored.com/api/forecast/v1/${type}/${env.METEORED_LOCATION_HASH}`, { headers: { "X-API-Key": env.METEORED_API_KEY, Accept: "application/json" } });
  if (!response.ok) throw new MeteoredUpstreamError(response.status, retryAfterMilliseconds(response.headers.get("Retry-After"), now));
  const body = await response.json();
  if (!body.ok || !body.data || !Number.isFinite(body.expiracion)) throw new Error("Respuesta Meteored inv\xE1lida");
  await database.prepare("INSERT INTO social_forecast_cache (source_type, expires_at, payload_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(source_type) DO UPDATE SET expires_at=excluded.expires_at, payload_json=excluded.payload_json, updated_at=excluded.updated_at").bind(type, body.expiracion, JSON.stringify(body.data), (/* @__PURE__ */ new Date()).toISOString()).run();
  return body.data;
}
__name(fetchAndStoreForecast, "fetchAndStoreForecast");
function cacheAge(row, now) {
  const updated = Date.parse(row?.updated_at || "");
  return Number.isFinite(updated) ? Math.max(0, now - updated) : Infinity;
}
__name(cacheAge, "cacheAge");
var ForecastAvailabilityError = class extends Error {
  static {
    __name(this, "ForecastAvailabilityError");
  }
  constructor(state3, cache, message) {
    super(message);
    this.state = state3;
    this.cache = cache;
  }
};
function hourlyTimestamp(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : NaN;
}
__name(hourlyTimestamp, "hourlyTimestamp");
function hourlyCacheMetadata(row, stale, state3, futureSlots) {
  return { state: state3, stale, futureSlots, updatedAt: row.updated_at, upstreamExpiresAt: Number.isFinite(row.expires_at) ? new Date(row.expires_at).toISOString() : null };
}
__name(hourlyCacheMetadata, "hourlyCacheMetadata");
async function readPublicHourlyForecast(database, now) {
  const row = await database.prepare("SELECT payload_json, expires_at, updated_at FROM social_forecast_cache WHERE source_type = ? LIMIT 1").bind("hourly").first();
  if (!row) return null;
  const updatedAt = Date.parse(row.updated_at || "");
  let payload;
  try {
    payload = JSON.parse(row.payload_json);
  } catch {
    return null;
  }
  const start = hourlyTimestamp(payload?.start);
  if (!Number.isFinite(updatedAt) || !Number.isFinite(start) || !Array.isArray(payload?.hours) || !payload.hours.length || start < updatedAt - HOURLY_MAX_START_AGE_AT_UPDATE_MS || start > updatedAt + HOURLY_MAX_START_FUTURE_AT_UPDATE_MS) return null;
  const slots = /* @__PURE__ */ new Map();
  payload.hours.forEach((slot) => {
    const end = hourlyTimestamp(slot?.end);
    if (Number.isFinite(end) && end > start && end <= start + HOURLY_MAX_SLOT_HORIZON_MS && !slots.has(end)) slots.set(end, slot);
  });
  if (!slots.size) return null;
  const future = [...slots.entries()].filter(([end]) => end > now).sort(([left], [right]) => left - right).map(([, slot]) => slot);
  const stale = cacheAge(row, now) > METEORED_MAX_STALE_MS.hourly;
  const state3 = future.length >= MIN_HOURLY_FUTURE_SLOTS ? stale ? "STALE_USABLE" : "FRESH" : "EXHAUSTED";
  const cache = hourlyCacheMetadata(row, stale, state3, future.length);
  if (state3 === "EXHAUSTED") return { state: state3, cache };
  return { state: state3, data: { ...payload, hours: future }, cache };
}
__name(readPublicHourlyForecast, "readPublicHourlyForecast");
async function readForecastCache(database, type, now = Date.now()) {
  if (!Object.hasOwn(METEORED_MAX_STALE_MS, type)) throw new Error("Tipo de pron\xF3stico inv\xE1lido");
  const row = await database.prepare("SELECT payload_json, expires_at, updated_at FROM social_forecast_cache WHERE source_type = ? LIMIT 1").bind(type).first();
  if (!row || cacheAge(row, now) > METEORED_MAX_STALE_MS[type]) return null;
  try {
    return { data: JSON.parse(row.payload_json), cache: { stale: !Number.isFinite(row.expires_at) || row.expires_at <= now, updatedAt: row.updated_at, upstreamExpiresAt: Number.isFinite(row.expires_at) ? new Date(row.expires_at).toISOString() : null } };
  } catch {
    return null;
  }
}
__name(readForecastCache, "readForecastCache");
async function ensureRefreshState(database, now) {
  await database.prepare("INSERT OR IGNORE INTO meteored_refresh_state (id, next_refresh_at, updated_at) VALUES (1, ?, ?)").bind(getNextMeteoredRefreshSlot(now), new Date(now).toISOString()).run();
  const state3 = await refreshState(database);
  if (state3 && !state3.last_attempt_at && !state3.last_success_at && !state3.backoff_until && state3.next_refresh_at > now) {
    await database.prepare("UPDATE meteored_refresh_state SET next_refresh_at = ?, updated_at = ? WHERE id = 1 AND last_attempt_at IS NULL AND last_success_at IS NULL AND backoff_until IS NULL").bind(getNextMeteoredRefreshSlot(now), new Date(now).toISOString()).run();
  }
}
__name(ensureRefreshState, "ensureRefreshState");
async function refreshState(database) {
  return database.prepare("SELECT * FROM meteored_refresh_state WHERE id = 1 LIMIT 1").first();
}
__name(refreshState, "refreshState");
async function finalizeRefresh(database, fields, now) {
  await database.prepare("UPDATE meteored_refresh_state SET last_attempt_at = ?, last_success_at = ?, next_refresh_at = ?, backoff_until = ?, last_status = ?, lock_until = NULL, updated_at = ? WHERE id = 1").bind(now, fields.lastSuccessAt || null, fields.nextRefreshAt, fields.backoffUntil || null, fields.lastStatus || null, new Date(now).toISOString()).run();
}
__name(finalizeRefresh, "finalizeRefresh");
function failurePlan(error, now) {
  const status = error instanceof MeteoredUpstreamError ? error.status : null;
  if (status === 429) {
    const until = now + (error.retryAfterMs || METEORED_QUOTA_BACKOFF_MS);
    return { status, until, skipPair: true };
  }
  if (status === 401 || status === 403) return { status, until: now + METEORED_AUTH_BACKOFF_MS, skipPair: true };
  return { status, until: now + METEORED_FAILURE_BACKOFF_MS, skipPair: false };
}
__name(failurePlan, "failurePlan");
async function maintainForecastCache(database, env, now = Date.now()) {
  await ensureRefreshState(database, now);
  const before = await refreshState(database);
  if (!before || before.next_refresh_at > now || before.backoff_until > now) return { status: "not_due" };
  const leaseUntil = now + METEORED_LOCK_MS;
  const lock = await database.prepare("UPDATE meteored_refresh_state SET lock_until = ?, last_attempt_at = ?, updated_at = ? WHERE id = 1 AND (lock_until IS NULL OR lock_until <= ?) AND next_refresh_at <= ? AND (backoff_until IS NULL OR backoff_until <= ?)").bind(leaseUntil, now, new Date(now).toISOString(), now, now, now).run();
  if (!(lock?.meta?.changes > 0 || lock?.changes > 0)) return { status: "locked" };
  let hourly;
  try {
    hourly = { ok: true, data: await fetchAndStoreForecast(database, env, "hourly", now) };
  } catch (error) {
    hourly = { ok: false, error };
  }
  const hourlyFailure = hourly.ok ? null : failurePlan(hourly.error, now);
  let daily = { ok: false, skipped: Boolean(hourlyFailure?.skipPair) };
  if (!daily.skipped) {
    try {
      daily = { ok: true, data: await fetchAndStoreForecast(database, env, "daily", now) };
    } catch (error) {
      daily = { ok: false, error };
    }
  }
  const failed = [hourly, daily].find((item) => !item.ok && !item.skipped);
  const plan = failed ? failurePlan(failed.error, now) : hourlyFailure;
  const successes = [hourly, daily].filter((item) => item.ok).length;
  if (successes === 2) await finalizeRefresh(database, { lastSuccessAt: now, nextRefreshAt: getNextMeteoredRefreshSlot(now), lastStatus: 200 }, now);
  else if (successes) await finalizeRefresh(database, { lastSuccessAt: now, nextRefreshAt: plan.until, backoffUntil: plan.until, lastStatus: plan.status || 599 }, now);
  else await finalizeRefresh(database, { nextRefreshAt: plan.until, backoffUntil: plan.until, lastStatus: plan.status || 599 }, now);
  return { status: successes === 2 ? "refreshed" : successes ? "partial" : "failed", hourly: hourly.ok ? "fulfilled" : "rejected", daily: daily.ok ? "fulfilled" : daily.skipped ? "skipped" : "rejected" };
}
__name(maintainForecastCache, "maintainForecastCache");
async function publicForecast(database, type, now = Date.now()) {
  if (type === "hourly") {
    const hourly = await readPublicHourlyForecast(database, now);
    if (!hourly) throw new ForecastAvailabilityError("UNAVAILABLE", null, "Pron\xF3stico no disponible.");
    if (hourly.state === "EXHAUSTED") throw new ForecastAvailabilityError("EXHAUSTED", hourly.cache, "Pron\xF3stico horario temporalmente sin actualizaci\xF3n reciente.");
    return { data: hourly.data, cache: hourly.cache };
  }
  const cached = await readForecastCache(database, type, now);
  if (!cached) throw new ForecastAvailabilityError("UNAVAILABLE", null, "Pron\xF3stico no disponible.");
  return cached;
}
__name(publicForecast, "publicForecast");
async function buildSocialForecast(database, env, date = argentinaDate()) {
  const [hourly, daily] = await Promise.all([readForecastCache(database, "hourly"), readForecastCache(database, "daily")]);
  const forecast = buildSocialForecastFromData(hourly?.data || { hours: [] }, daily?.data || { days: [] }, date);
  forecast.sourceSummary.unknownSymbols.forEach((symbol) => console.warn(JSON.stringify({ event: "unknown_meteored_symbol", symbol, localDate: date })));
  return forecast;
}
__name(buildSocialForecast, "buildSocialForecast");
async function saveSocialForecast(database, forecast, force = false) {
  const existing = await database.prepare("SELECT * FROM social_forecasts WHERE forecast_date = ?").bind(forecast.date).first();
  if (existing && existing.status === "edited" && !force) return existing;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const finalText = forecast.originalText || "";
  const parts = forecast.parts || [];
  const summary = forecast.sourceSummary || {};
  await database.prepare(`INSERT INTO social_forecasts (forecast_date, generated_at, updated_at, source, source_timestamp, generator_version, morning_summary, morning_wind, night_summary, night_wind, min_temp, max_temp, original_text, final_text, parts_json, parts_count, status, source_summary_json) VALUES (?, ?, ?, 'Meteored', ?, '1.10', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(forecast_date) DO UPDATE SET generated_at=excluded.generated_at, updated_at=excluded.updated_at, source_timestamp=excluded.source_timestamp, generator_version=excluded.generator_version, morning_summary=excluded.morning_summary, morning_wind=excluded.morning_wind, night_summary=excluded.night_summary, night_wind=excluded.night_wind, min_temp=excluded.min_temp, max_temp=excluded.max_temp, original_text=excluded.original_text, final_text=excluded.final_text, parts_json=excluded.parts_json, parts_count=excluded.parts_count, status=excluded.status, source_summary_json=excluded.source_summary_json`).bind(forecast.date, forecast.generatedAt || now, now, summary.sourceStart || null, null, null, null, null, forecast.minTemp || null, forecast.maxTemp || null, finalText, finalText, JSON.stringify(parts), parts.length, forecast.status, JSON.stringify(summary)).run();
  return database.prepare("SELECT * FROM social_forecasts WHERE forecast_date = ?").bind(forecast.date).first();
}
__name(saveSocialForecast, "saveSocialForecast");
function serializeSocialForecast(row) {
  if (!row) return null;
  return { date: row.forecast_date, generatedAt: row.generated_at, updatedAt: row.updated_at, source: row.source, status: row.status, originalText: row.original_text, finalText: row.final_text, parts: JSON.parse(row.parts_json || "[]"), partsCount: row.parts_count, minTemp: row.min_temp, maxTemp: row.max_temp, morningSummary: row.morning_summary, morningWind: row.morning_wind, nightSummary: row.night_summary, nightWind: row.night_wind, sourceSummary: JSON.parse(row.source_summary_json || "{}") };
}
__name(serializeSocialForecast, "serializeSocialForecast");

// src/smn-alerts.js
var INDEX_URL = "https://ws2.smn.gob.ar/rss";
var FALLBACK_FEED = "https://ssl.smn.gob.ar/feeds/CAP/rss_alertaCAP_nuevo_2026.xml";
var SMN_HOSTS = /* @__PURE__ */ new Set(["ws2.smn.gob.ar", "ssl.smn.gob.ar"]);
var ITUZAINGO = { lat: -34.655, lon: -58.667 };
var TTL = 300;
var CAP_BATCH_SIZE = 8;
var CAP_CONCURRENCY = 3;
var CAP_TIMEOUT_MS = 8e3;
var CAP_FAST_PATH_QUOTA = 4;
var DISCOVERY_INTERVAL_MS = 6 * 60 * 60 * 1e3;
var LEASE_MS = 9 * 60 * 1e3;
var iso = /* @__PURE__ */ __name((ms = Date.now()) => new Date(ms).toISOString(), "iso");
function safeUrl(raw) {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && SMN_HOSTS.has(url.hostname) ? url : null;
  } catch {
    return null;
  }
}
__name(safeUrl, "safeUrl");
function xml(body) {
  if (/<!DOCTYPE|<!ENTITY/i.test(body)) throw new Error("XML inseguro");
  return body;
}
__name(xml, "xml");
function values2(source, tag) {
  const result = [];
  let start = 0;
  const open = `<${tag}>`, close2 = `</${tag}>`;
  while ((start = source.indexOf(open, start)) >= 0) {
    const end = source.indexOf(close2, start + open.length);
    if (end < 0) break;
    result.push(source.slice(start + open.length, end).replace(/&#x([0-9a-f]+);|&#(\d+);|&amp;|&lt;|&gt;/gi, (_, hex, dec) => hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : { "&amp;": "&", "&lt;": "<", "&gt;": ">" }[_] || _).trim());
    start = end + close2.length;
  }
  return result;
}
__name(values2, "values");
function blocks(source, tag) {
  const result = [];
  let start = 0;
  const open = `<${tag}`, close2 = `</${tag}>`;
  while ((start = source.indexOf(open, start)) >= 0) {
    const begin = source.indexOf(">", start), end = source.indexOf(close2, begin);
    if (begin < 0 || end < 0) break;
    result.push(source.slice(begin + 1, end));
    start = end + close2.length;
  }
  return result;
}
__name(blocks, "blocks");
function pointOnEdge(a, b) {
  const cross = (ITUZAINGO.lon - a.lon) * (b.lat - a.lat) - (ITUZAINGO.lat - a.lat) * (b.lon - a.lon);
  return Math.abs(cross) < 1e-9 && ITUZAINGO.lon >= Math.min(a.lon, b.lon) && ITUZAINGO.lon <= Math.max(a.lon, b.lon) && ITUZAINGO.lat >= Math.min(a.lat, b.lat) && ITUZAINGO.lat <= Math.max(a.lat, b.lat);
}
__name(pointOnEdge, "pointOnEdge");
function pointInPolygon(raw) {
  const p = raw.trim().split(/\s+/).map((pair) => pair.split(",").map(Number)).filter(([lat, lon]) => Number.isFinite(lat) && Number.isFinite(lon)).map(([lat, lon]) => ({ lat, lon }));
  if (p.length < 3) return false;
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    if (pointOnEdge(p[j], p[i])) return true;
    if (p[i].lat > ITUZAINGO.lat !== p[j].lat > ITUZAINGO.lat && ITUZAINGO.lon < (p[j].lon - p[i].lon) * (ITUZAINGO.lat - p[i].lat) / (p[j].lat - p[i].lat) + p[i].lon) inside = !inside;
  }
  return inside;
}
__name(pointInPolygon, "pointInPolygon");
function active(info, now) {
  const expires = values2(info, "expires")[0], onset = values2(info, "onset")[0] || values2(info, "effective")[0] || null;
  return expires && Date.parse(expires) > now && (!onset || Number.isFinite(Date.parse(onset)));
}
__name(active, "active");
function references(root) {
  return [...new Set((values2(root, "references")[0] || "").match(/urn:oid:[^,\s]+/g) || [])];
}
__name(references, "references");
async function fetchText(url, timeout = CAP_TIMEOUT_MS, fetcher = fetch) {
  const response = await fetcher(url, { signal: AbortSignal.timeout(timeout), headers: { Accept: "application/xml,text/xml,application/rss+xml,*/*", "User-Agent": "MeteoItuzaingo-SMNAlerts/1.13.2" } });
  if (!response.ok) throw new Error(`SMN ${response.status}`);
  return xml(await response.text());
}
__name(fetchText, "fetchText");
async function discoverFeed(fetcher = fetch) {
  const response = await fetcher(INDEX_URL, { signal: AbortSignal.timeout(CAP_TIMEOUT_MS), headers: { Accept: "text/html,*/*", "User-Agent": "MeteoItuzaingo-SMNAlerts/1.13.2" } });
  if (!response.ok) throw new Error(`SMN ${response.status}`);
  const candidate = ((await response.text()).match(/https:\/\/ssl\.smn\.gob\.ar\/feeds\/CAP\/rss_alertaCAP_nuevo_[^"'<\s]+\.xml/) || [])[0];
  if (!safeUrl(candidate)) throw new Error("Feed SMN no encontrado");
  return candidate;
}
__name(discoverFeed, "discoverFeed");
async function mapWithConcurrency(items, concurrency, handler) {
  const result = new Array(items.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      result[index] = await handler(items[index], index);
    }
  }));
  return result;
}
__name(mapWithConcurrency, "mapWithConcurrency");
function rssIdentities(rss) {
  return [...new Set(blocks(rss, "item").map((item) => safeUrl(values2(item, "guid")[0] || values2(item, "link")[0])).filter(Boolean).map(String))];
}
__name(rssIdentities, "rssIdentities");
function distributedCapSample(items, limit) {
  if (!Array.isArray(items) || limit <= 0) return [];
  if (items.length <= limit) return [...items];
  if (limit === 1) return [items[0]];
  return Array.from({ length: limit }, (_, index) => items[Math.round(index * (items.length - 1) / (limit - 1))]);
}
__name(distributedCapSample, "distributedCapSample");
function selectCapBatch(freshItems, regularItems, batchSize = CAP_BATCH_SIZE, fastPathQuota = CAP_FAST_PATH_QUOTA) {
  const fast = distributedCapSample(freshItems, Math.min(batchSize, fastPathQuota));
  const selected = new Set(fast.map((item) => item.cap_url));
  const regular = regularItems.filter((item) => !selected.has(item.cap_url)).slice(0, Math.max(0, batchSize - fast.length));
  return { items: [...fast, ...regular], fastPathCount: fast.length };
}
__name(selectCapBatch, "selectCapBatch");
function selectFastPathGeneration(generations, scanGeneration = 0) {
  if (!Array.isArray(generations) || !generations.length) return null;
  return generations[Math.abs(Number(scanGeneration) || 0) % generations.length];
}
__name(selectFastPathGeneration, "selectFastPathGeneration");
function normalizeCap(capUrl, root, now = Date.now()) {
  const msgType = values2(root, "msgType")[0] || "Alert", id = values2(root, "identifier")[0] || null;
  const infos = msgType === "Cancel" ? [] : blocks(root, "info").filter((info) => active(info, now)).map((info) => {
    const areas = blocks(info, "area"), geometry = areas.flatMap((area) => values2(area, "polygon"));
    if (!geometry.some(pointInPolygon)) return null;
    return { id, source: "SMN", type: "alert", event: values2(info, "event")[0] || "Alerta meteorol\xF3gica", headline: values2(info, "headline")[0] || null, description: values2(info, "description")[0] || null, instructions: values2(info, "instruction")[0] || null, areaDescription: areas.map((area) => values2(area, "areaDesc")[0]).filter(Boolean).join(" \xB7 ") || null, effective: values2(info, "effective")[0] || null, onset: values2(info, "onset")[0] || null, expires: values2(info, "expires")[0], severity: values2(info, "severity")[0] || null, urgency: values2(info, "urgency")[0] || null, certainty: values2(info, "certainty")[0] || null, sent: values2(root, "sent")[0] || null, msgType, references: values2(root, "references")[0] || null, officialUrl: "https://ws2.smn.gob.ar/alertas", capUrl };
  }).filter(Boolean);
  const first2 = blocks(root, "info")[0] || "";
  return { capUrl, identifier: id, msgType, refs: references(root), sentAt: values2(root, "sent")[0] || null, onsetAt: values2(first2, "onset")[0] || values2(first2, "effective")[0] || null, expiresAt: values2(first2, "expires")[0] || null, applicable: infos.length > 0, payload: infos };
}
__name(normalizeCap, "normalizeCap");
function chunks(items, size) {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, index * size + size));
}
__name(chunks, "chunks");
async function saveState(db, fields) {
  const keys = Object.keys(fields);
  await db.prepare(`UPDATE smn_ingestion_state SET ${keys.map((key) => `${key} = ?`).join(", ")} WHERE id = 1`).bind(...keys.map((key) => fields[key])).run();
}
__name(saveState, "saveState");
async function state(db) {
  return db.prepare("SELECT * FROM smn_ingestion_state WHERE id = 1").first();
}
__name(state, "state");
async function acquireLease(db, now) {
  await db.prepare("INSERT OR IGNORE INTO smn_ingestion_state (id, scan_generation, bootstrap_completed, updated_at) VALUES (1, 0, 0, ?)").bind(iso(now)).run();
  const result = await db.prepare("UPDATE smn_ingestion_state SET lease_until = ?, updated_at = ? WHERE id = 1 AND (lease_until IS NULL OR lease_until <= ?)").bind(iso(now + LEASE_MS), iso(now), iso(now)).run();
  return result.meta.changes === 1;
}
__name(acquireLease, "acquireLease");
async function registerItems(db, urls, priority, now) {
  for (const group of chunks(urls, 25)) {
    const placeholders = group.map(() => "(?, ?, 'pending', ?, ?)").join(",");
    await db.prepare(`INSERT OR IGNORE INTO smn_cap_items (cap_url, first_seen_at, processing_status, priority, updated_at) VALUES ${placeholders}`).bind(...group.flatMap((url) => [url, now, priority ? 1 : 0, now])).run();
  }
}
__name(registerItems, "registerItems");
function shouldDiscover(current, now) {
  return !current?.feed_url || !current.discovery_checked_at || Date.parse(current.discovery_checked_at) + DISCOVERY_INTERVAL_MS <= now || !current.feed_url.includes(`_${new Date(now).getUTCFullYear()}.xml`);
}
__name(shouldDiscover, "shouldDiscover");
function nextRetry(attempts, now) {
  return iso(now + Math.min(60, 5 * 2 ** Math.min(attempts, 4)) * 6e4);
}
__name(nextRetry, "nextRetry");
async function persistResult(db, result, now) {
  if (!result.ok) return db.prepare("UPDATE smn_cap_items SET processing_status = 'retry', attempts = attempts + 1, next_retry_at = ?, last_error = ?, updated_at = ? WHERE cap_url = ?").bind(nextRetry(result.item.attempts || 0, now), result.error, iso(now), result.item.cap_url).run();
  const cap = result.cap;
  await db.prepare("UPDATE smn_cap_items SET cap_identifier=?, msg_type=?, references_text=?, sent_at=?, onset_at=?, expires_at=?, applicable_to_ituzaingo=?, public_payload_json=?, processing_status='success', attempts=attempts+1, next_retry_at=NULL, last_error=NULL, processed_at=?, updated_at=? WHERE cap_url=?").bind(cap.identifier, cap.msgType, cap.refs.join(","), cap.sentAt, cap.onsetAt, cap.expiresAt, cap.applicable ? 1 : 0, JSON.stringify(cap.payload), iso(now), iso(now), cap.capUrl).run();
  if (cap.identifier && ["Update", "Cancel"].includes(cap.msgType)) for (const referenced of cap.refs) await db.prepare("INSERT OR IGNORE INTO smn_cap_references (source_identifier, referenced_identifier, relation_type, created_at) VALUES (?, ?, ?, ?)").bind(cap.identifier, referenced, cap.msgType.toUpperCase(), iso(now)).run();
}
__name(persistResult, "persistResult");
async function ingestSmnAlerts(env, { now = Date.now(), fetcher = fetch } = {}) {
  const db = env.HISTORY_DB;
  if (!await acquireLease(db, now)) return { status: "locked" };
  const started = Date.now(), nowIso = iso(now);
  try {
    let current = await state(db), feedUrl = current.feed_url;
    if (shouldDiscover(current, now)) {
      try {
        feedUrl = await discoverFeed(fetcher);
        await saveState(db, { feed_url: feedUrl, discovery_checked_at: nowIso, last_error_code: null, updated_at: nowIso });
      } catch (error) {
        if (!feedUrl) feedUrl = FALLBACK_FEED;
        else console.warn("[smn] discovery failed; using persisted feed", error?.message || String(error));
      }
    }
    const rss = await fetchText(safeUrl(feedUrl), CAP_TIMEOUT_MS, fetcher), urls = rssIdentities(rss);
    if (!urls.length) throw new Error("RSS SMN sin items v\xE1lidos");
    current = await state(db);
    await registerItems(db, urls, Boolean(current.bootstrap_completed), nowIso);
    await saveState(db, { feed_fetched_at: nowIso, last_success_at: nowIso, scan_generation: Number(current.scan_generation || 0) + 1, last_error_code: null, updated_at: nowIso });
    const [freshRows, generations, regularRows] = await Promise.all([db.prepare("SELECT cap_url FROM smn_cap_items WHERE first_seen_at = ? AND processing_status IN ('pending', 'retry') AND (next_retry_at IS NULL OR next_retry_at <= ?)").bind(nowIso, nowIso).all(), db.prepare("SELECT first_seen_at, COUNT(*) AS pending_count FROM smn_cap_items WHERE processing_status IN ('pending', 'retry') AND (next_retry_at IS NULL OR next_retry_at <= ?) GROUP BY first_seen_at HAVING COUNT(*) > ? ORDER BY first_seen_at ASC").bind(nowIso, CAP_FAST_PATH_QUOTA).all(), db.prepare("SELECT cap_url, attempts FROM smn_cap_items WHERE processing_status IN ('pending', 'retry') AND (next_retry_at IS NULL OR next_retry_at <= ?) ORDER BY first_seen_at ASC, cap_url ASC LIMIT ?").bind(nowIso, CAP_BATCH_SIZE + CAP_FAST_PATH_QUOTA).all()]);
    const fastPathGeneration = selectFastPathGeneration(generations.results, current.scan_generation);
    const fastRows = fastPathGeneration ? await db.prepare("SELECT cap_url, attempts FROM smn_cap_items WHERE first_seen_at = ? AND processing_status IN ('pending', 'retry') AND (next_retry_at IS NULL OR next_retry_at <= ?) ORDER BY cap_url ASC").bind(fastPathGeneration.first_seen_at, nowIso).all() : { results: [] };
    const selection = selectCapBatch(fastRows.results, regularRows.results);
    const fastPathRemaining = Math.max(0, Number(fastPathGeneration?.pending_count || 0) - selection.fastPathCount);
    const results = await mapWithConcurrency(selection.items, CAP_CONCURRENCY, async (item) => {
      try {
        return { ok: true, item, cap: normalizeCap(item.cap_url, await fetchText(safeUrl(item.cap_url), CAP_TIMEOUT_MS, fetcher), now) };
      } catch (error) {
        console.warn("[smn] CAP failed", item.cap_url, error?.message || String(error));
        return { ok: false, item, error: String(error?.message || error) };
      }
    });
    for (const result of results) await persistResult(db, result, now);
    const pending = await db.prepare("SELECT COUNT(*) AS count FROM smn_cap_items WHERE processing_status IN ('pending', 'retry')").first();
    if (!pending?.count) await saveState(db, { bootstrap_completed: 1, last_complete_scan_at: iso(now), updated_at: iso(now) });
    console.log(JSON.stringify({ event: "smn_ingestion", discovered: urls.length, newlyDiscovered: freshRows.results.length, fastPath: selection.fastPathCount, fifo: selection.items.length - selection.fastPathCount, fastPathGeneration: fastPathGeneration?.first_seen_at || null, fastPathGenerationPending: Number(fastPathGeneration?.pending_count || 0), fastPathRemaining, processed: results.filter((result) => result.ok).length, failed: results.filter((result) => !result.ok).length, pending: pending?.count || 0, applicable: results.filter((result) => result.ok && result.cap.applicable).length, durationMs: Date.now() - started }));
    return { status: "ok", discovered: urls.length, newlyDiscovered: freshRows.results.length, fastPath: selection.fastPathCount, fifo: selection.items.length - selection.fastPathCount, fastPathGeneration: fastPathGeneration?.first_seen_at || null, fastPathRemaining, processed: results.length, failed: results.filter((result) => !result.ok).length, pending: pending?.count || 0 };
  } catch (error) {
    await saveState(db, { last_error_code: String(error?.message || error).slice(0, 180), updated_at: iso(now) });
    console.error("[smn] RSS failed", error?.message || String(error));
    return { status: "rss_failed" };
  } finally {
    await db.prepare("UPDATE smn_ingestion_state SET lease_until = NULL, updated_at = ? WHERE id = 1").bind(iso()).run();
  }
}
__name(ingestSmnAlerts, "ingestSmnAlerts");
async function alertsResponse(database) {
  const key = new Request("https://meteoituzaingo.internal/api/alerts"), hit = await caches.default.match(key);
  if (hit) return hit;
  const now = iso();
  const [items, ingestion] = await Promise.all([database.prepare("SELECT public_payload_json FROM smn_cap_items item WHERE item.processing_status='success' AND item.applicable_to_ituzaingo=1 AND item.msg_type!='Cancel' AND datetime(item.expires_at) > datetime(?) AND NOT EXISTS (SELECT 1 FROM smn_cap_references relation JOIN smn_cap_items successor ON successor.cap_identifier=relation.source_identifier AND successor.processing_status='success' WHERE (relation.referenced_identifier=item.cap_identifier OR item.cap_identifier LIKE relation.referenced_identifier || '.%') AND relation.relation_type IN ('UPDATE','CANCEL')) ORDER BY datetime(item.expires_at) ASC").bind(now).all(), database.prepare("SELECT last_success_at, feed_url FROM smn_ingestion_state WHERE id=1").first()]);
  const alerts = items.results.flatMap((item) => {
    try {
      return JSON.parse(item.public_payload_json || "[]");
    } catch {
      return [];
    }
  });
  const body = { ok: true, updatedAt: ingestion?.last_success_at || null, location: "Ituzaing\xF3, Buenos Aires", alerts, source: { name: "Servicio Meteorol\xF3gico Nacional (SMN)", url: "https://ws2.smn.gob.ar/alertas" }, feed: ingestion?.feed_url || null };
  const response = new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": `public, max-age=${TTL}` } });
  await caches.default.put(key, response.clone());
  return response;
}
__name(alertsResponse, "alertsResponse");

// src/advisory-time.js
var ADVISORY_TIME_ZONE = "America/Argentina/Buenos_Aires";
var DAY_PARTS = [
  { id: "dawn", startHour: 0, endHour: 5 },
  { id: "morning", startHour: 6, endHour: 11 },
  { id: "afternoon", startHour: 12, endHour: 17 },
  { id: "night", startHour: 18, endHour: 23 }
];
function timestamp2(value) {
  const parsed = typeof value === "number" ? value : Date.parse(value || "");
  return Number.isFinite(parsed) ? parsed : null;
}
__name(timestamp2, "timestamp");
function hourlyIntervalStart(hour) {
  const start = timestamp2(hour?.start);
  const end = timestamp2(hour?.end);
  if (start !== null) return end === null || end - start === 60 * 60 * 1e3 ? start : null;
  return end === null ? null : end - 60 * 60 * 1e3;
}
__name(hourlyIntervalStart, "hourlyIntervalStart");
function localDateTimeParts(value) {
  const parsed = timestamp2(value);
  if (parsed === null) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: ADVISORY_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date(parsed)).filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
  return { ...parts, hour: Number(parts.hour), date: `${parts.year}-${parts.month}-${parts.day}` };
}
__name(localDateTimeParts, "localDateTimeParts");
function getDayPartForLocalTime(value) {
  const parts = localDateTimeParts(value);
  if (!parts) return null;
  return DAY_PARTS.find((part) => parts.hour >= part.startHour && parts.hour <= part.endHour)?.id || null;
}
__name(getDayPartForLocalTime, "getDayPartForLocalTime");
function getDayPartsForInterval(startsAt, endsAt) {
  const start = timestamp2(startsAt);
  const end = timestamp2(endsAt);
  if (start === null || end === null || end <= start) return [];
  const groups = /* @__PURE__ */ new Map();
  for (let cursor = start; cursor < end; cursor += 60 * 60 * 1e3) {
    const parts = localDateTimeParts(cursor);
    const dayPart = getDayPartForLocalTime(cursor);
    if (!parts || !dayPart) continue;
    if (!groups.has(parts.date)) groups.set(parts.date, []);
    const items = groups.get(parts.date);
    if (!items.includes(dayPart)) items.push(dayPart);
  }
  return [...groups.entries()].map(([date, dayParts]) => ({ date, startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString(), dayParts }));
}
__name(getDayPartsForInterval, "getDayPartsForInterval");

// src/advisories.js
var HOUR_MS = 60 * 60 * 1e3;
var OBSERVATION_MAX_AGE_MS = 20 * 60 * 1e3;
var OBSERVATION_MAX_GAP_MS = 15 * 60 * 1e3;
var DISCLAIMER = "Aviso autom\xE1tico no oficial.";
var TARGET_HOUR = 12;
var TARGET_DAWN_HOURS = [0, 1, 2, 3, 4, 5];
var THUNDERSTORM_SYMBOLS = [34, 35];
var THUNDERSTORM_MAX_FORECAST_AGE_MS = 8 * HOUR_MS;
var HIGH_TEMPERATURE_INFORMATION_C = 34;
var HIGH_TEMPERATURE_ATTENTION_C = 36;
var WIND_INFORMATION_KMH = 30;
var WIND_ATTENTION_KMH = 45;
var WIND_GUST_INFORMATION_KMH = 45;
var WIND_GUST_ATTENTION_KMH = 60;
function localParts2(value) {
  return localDateTimeParts(value);
}
__name(localParts2, "localParts");
function localDate(value) {
  const parts = localParts2(value);
  return `${parts.year}-${parts.month}-${parts.day}`;
}
__name(localDate, "localDate");
function finite(value) {
  return Number.isFinite(value) ? value : null;
}
__name(finite, "finite");
function timestamp3(value) {
  const parsed = typeof value === "number" ? value : Date.parse(value || "");
  return Number.isFinite(parsed) ? parsed : null;
}
__name(timestamp3, "timestamp");
function iso2(value) {
  return new Date(value).toISOString();
}
__name(iso2, "iso");
function dateAfter(date, days) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}
__name(dateAfter, "dateAfter");
function localMidnight(date) {
  return Date.parse(`${date}T00:00:00-03:00`);
}
__name(localMidnight, "localMidnight");
function todayAndTomorrow(now = Date.now()) {
  const today = localDate(new Date(now));
  return [today, dateAfter(today, 1)];
}
__name(todayAndTomorrow, "todayAndTomorrow");
function selectLowTemperatureTargetPeriod(now = Date.now()) {
  const parts = localParts2(new Date(now));
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  const targetLocalDate = Number(parts.hour) >= TARGET_HOUR ? dateAfter(today, 1) : today;
  const startsAt = localMidnight(targetLocalDate);
  return { targetLocalDate, startsAt: iso2(startsAt), endsAt: iso2(startsAt + 24 * HOUR_MS), dawnStartsAt: iso2(startsAt), dawnEndsAt: iso2(startsAt + 6 * HOUR_MS) };
}
__name(selectLowTemperatureTargetPeriod, "selectLowTemperatureTargetPeriod");
function validDailyTarget(daily, targetLocalDate) {
  const item = (daily?.days || []).find((day) => timestamp3(day?.start) !== null && localDate(new Date(timestamp3(day.start))) === targetLocalDate);
  const minimum = finite(item?.temperature_min);
  return minimum === null ? { status: "insufficient", minimum: null } : { status: "available", minimum };
}
__name(validDailyTarget, "validDailyTarget");
function hourlyDawnTarget(hourly, targetLocalDate) {
  if (!Array.isArray(hourly?.hours)) return { status: "unavailable", hours: [], feelsLikeRun: null };
  const candidates = /* @__PURE__ */ new Map();
  let invalid = false;
  for (const item of hourly.hours) {
    const end = timestamp3(item?.end);
    if (end === null) {
      invalid = true;
      continue;
    }
    if (localDate(new Date(end)) !== targetLocalDate) continue;
    const hour = Number(localParts2(new Date(end)).hour);
    if (!TARGET_DAWN_HOURS.includes(hour)) continue;
    if (candidates.has(hour)) {
      invalid = true;
      continue;
    }
    const temperature = finite(item.temperature);
    const feelsLike = finite(item.temperature_feels_like);
    if (temperature === null || feelsLike === null) {
      invalid = true;
      continue;
    }
    candidates.set(hour, { end, temperature, feelsLike });
  }
  const hours = TARGET_DAWN_HOURS.map((hour) => candidates.get(hour)).filter(Boolean);
  const continuous = hours.length === TARGET_DAWN_HOURS.length && hours.every((hour, index) => index === 0 || hour.end - hours[index - 1].end === HOUR_MS);
  if (invalid || !continuous) return { status: "insufficient", hours, feelsLikeRun: null };
  let run = [];
  let best = [];
  for (const hour of hours) {
    const applies = hour.feelsLike <= 0 && hour.temperature <= 10;
    if (!applies) {
      run = [];
      continue;
    }
    run.push(hour);
    if (run.length > best.length) best = [...run];
  }
  return { status: "available", hours, feelsLikeRun: best.length >= 2 ? best : null };
}
__name(hourlyDawnTarget, "hourlyDawnTarget");
function periodForHours(hours, fallback) {
  if (!hours?.length) return fallback;
  return { startsAt: iso2(Math.min(...hours.map((hour) => hour.end))), endsAt: iso2(Math.max(...hours.map((hour) => hour.end)) + HOUR_MS) };
}
__name(periodForHours, "periodForHours");
function evidenceForHours(hours) {
  if (!hours?.length) return [];
  const timing = periodForHours(hours);
  return getDayPartsForInterval(timing.startsAt, timing.endsAt);
}
__name(evidenceForHours, "evidenceForHours");
function advisoryId(category, date) {
  return `low-temperature:${category}:${date}`;
}
__name(advisoryId, "advisoryId");
function observationContext(rows, ema, now = Date.now()) {
  if (ema?.data_freshness !== "FRESH" || ema?.capture_health !== "OK") return { status: "unavailable", confirmed: false, basis: [] };
  const latest = rows?.[0];
  const previous = rows?.[1];
  const latestAt = timestamp3(latest?.observed_at);
  const previousAt = timestamp3(previous?.observed_at);
  const valid2 = [latest, previous].every((row) => finite(row?.temperature) !== null || finite(row?.feels_like) !== null);
  if (!valid2 || latestAt === null || previousAt === null || now - latestAt > OBSERVATION_MAX_AGE_MS || latestAt - previousAt > OBSERVATION_MAX_GAP_MS || latestAt < previousAt) return { status: "unavailable", confirmed: false, basis: [] };
  const relevant = [latest, previous].every((row) => finite(row.temperature) !== null && finite(row.temperature) <= 2 || finite(row.feels_like) !== null && finite(row.feels_like) <= 0);
  if (!relevant) return { status: "fresh", confirmed: false, basis: [] };
  const temperatures = [latest, previous].map((row) => finite(row.temperature));
  return { status: "fresh", confirmed: true, basis: [temperatures.every((value) => value !== null && value <= 2) ? "observation_temperature" : "observation_feels_like"] };
}
__name(observationContext, "observationContext");
function evaluateLowTemperature({ daily, hourly, dailyAvailable = true, hourlyAvailable = true, forecastUpdatedAt = null, observationRows = [], ema = null, now = Date.now() } = {}) {
  const target = selectLowTemperatureTargetPeriod(now);
  const dailyResult = dailyAvailable ? validDailyTarget(daily, target.targetLocalDate) : { status: "unavailable", minimum: null };
  const hourlyResult = hourlyAvailable ? hourlyDawnTarget(hourly, target.targetLocalDate) : { status: "unavailable", hours: [], feelsLikeRun: null };
  const observation = observationContext(observationRows, ema, now);
  const dailyAttention = dailyResult.status === "available" && dailyResult.minimum <= 2;
  const dailyInformation = dailyResult.status === "available" && dailyResult.minimum <= 4;
  const hourlyAttention = hourlyResult.status === "available" && hourlyResult.feelsLikeRun;
  const category = dailyAttention || hourlyAttention ? "attention" : dailyInformation ? "information" : null;
  const status = category ? "advisory" : dailyResult.status === "available" && hourlyResult.status === "available" ? "no_advisory" : "partial";
  const sourceStatus = { forecastDaily: dailyResult.status, forecastHourly: hourlyResult.status, observation: observation.status };
  if (!category) return { type: "low_temperature", status, target, sourceStatus, advisories: [] };
  const dailyTrigger = dailyAttention || dailyInformation;
  const hourlyEvidencePeriods = evidenceForHours(hourlyResult.feelsLikeRun);
  const timing = hourlyAttention && !dailyTrigger ? periodForHours(hourlyResult.feelsLikeRun, target) : { startsAt: target.startsAt, endsAt: target.endsAt };
  const basis = [dailyAttention || dailyInformation ? "forecast_daily_temperature" : "forecast_hourly_feels_like", ...observation.basis];
  const advisory = {
    id: advisoryId(category, target.targetLocalDate),
    type: "low_temperature",
    category,
    title: category === "attention" ? "Temperaturas muy bajas previstas" : "Bajas temperaturas previstas",
    summary: dailyAttention || dailyInformation ? "Se prev\xE9n temperaturas bajas durante la jornada indicada." : "Se prev\xE9 una sensaci\xF3n t\xE9rmica muy baja durante el per\xEDodo indicado.",
    // Legacy bounds remain for existing consumers. New clients must use the
    // explicit temporal model below rather than treating a daily boundary as
    // the duration of a weather event.
    ...timing,
    basis,
    targetLocalDate: target.targetLocalDate,
    evaluationPeriod: { startsAt: target.startsAt, endsAt: target.endsAt },
    evidencePeriods: dailyTrigger ? [] : hourlyEvidencePeriods,
    supportingEvidencePeriods: dailyTrigger && hourlyAttention ? hourlyEvidencePeriods : [],
    displayValidity: "dynamic",
    temporalPrecision: dailyTrigger ? "daily" : "hourly",
    values: {
      forecastMinimumC: dailyResult.minimum,
      forecastMinimumFeelsLikeC: hourlyResult.status === "available" ? Math.min(...hourlyResult.hours.map((hour) => hour.feelsLike)) : null,
      // This is explanatory evidence only.  LOW_TEMP thresholds, target-date
      // policy and category selection above deliberately remain unchanged.
      triggerRun: hourlyAttention ? (() => {
        const minimum = hourlyResult.feelsLikeRun.reduce((best, hour) => hour.feelsLike < best.feelsLike ? hour : best, hourlyResult.feelsLikeRun[0]);
        const period = periodForHours(hourlyResult.feelsLikeRun, target);
        return {
          minFeelsLike: minimum.feelsLike,
          temperatureAtMinFeelsLike: minimum.temperature,
          startsAt: period.startsAt,
          endsAt: period.endsAt,
          slotCount: hourlyResult.feelsLikeRun.length,
          dayParts: evidenceForHours(hourlyResult.feelsLikeRun).flatMap((item) => item.dayParts)
        };
      })() : null,
      forecastUpdatedAt
    },
    disclaimer: DISCLAIMER
  };
  return { type: "low_temperature", status, target, sourceStatus, advisories: [advisory] };
}
__name(evaluateLowTemperature, "evaluateLowTemperature");
function forecastFreshness(updatedAt, now) {
  const updated = timestamp3(updatedAt);
  if (updated === null || updated > now || now - updated > THUNDERSTORM_MAX_FORECAST_AGE_MS) return false;
  return true;
}
__name(forecastFreshness, "forecastFreshness");
function stormDailyTargets(daily, targetDates) {
  if (!Array.isArray(daily?.days)) return { status: "insufficient", days: [] };
  const byDate = /* @__PURE__ */ new Map();
  for (const item of daily.days) {
    const start = timestamp3(item?.start);
    if (start === null) continue;
    const date = localDate(new Date(start));
    if (targetDates.includes(date) && !byDate.has(date)) byDate.set(date, item);
  }
  if (targetDates.some((date) => !byDate.has(date))) return { status: "insufficient", days: [] };
  const days = targetDates.map((date) => ({ date, item: byDate.get(date), symbol: finite(byDate.get(date)?.symbol) }));
  if (days.some((day) => day.symbol === null)) return { status: "insufficient", days: [] };
  return { status: "available", days };
}
__name(stormDailyTargets, "stormDailyTargets");
function episodeEvidence(episodes) {
  const evidence = /* @__PURE__ */ new Map();
  episodes.forEach((episode) => getDayPartsForInterval(episode.startsAt, episode.endsAt).forEach((period) => {
    if (!evidence.has(period.date)) evidence.set(period.date, []);
    const dayParts = evidence.get(period.date);
    period.dayParts.forEach((part) => {
      if (!dayParts.includes(part)) dayParts.push(part);
    });
  }));
  return [...evidence.entries()].map(([date, dayParts]) => ({ date, dayParts }));
}
__name(episodeEvidence, "episodeEvidence");
function thunderstormEpisodes(hourly, updatedAt, targetDates, now = Date.now()) {
  if (!forecastFreshness(updatedAt, now) || !Array.isArray(hourly?.hours)) return { usable: false, dates: [], episodes: [], active: [], evidencePeriods: [] };
  const slots = /* @__PURE__ */ new Map();
  let invalid = false;
  for (const item of hourly.hours) {
    const start = hourlyIntervalStart(item);
    const end = timestamp3(item?.end);
    if (start === null || end === null || end - start !== HOUR_MS) {
      invalid = true;
      continue;
    }
    const date = localDate(new Date(start));
    if (!targetDates.includes(date)) continue;
    if (slots.has(start)) {
      invalid = true;
      continue;
    }
    slots.set(start, { start, end, symbol: finite(item?.symbol) });
  }
  if (invalid || !slots.size) return { usable: false, dates: [], episodes: [], active: [], evidencePeriods: [] };
  const stormSlots = [...slots.values()].filter((slot) => THUNDERSTORM_SYMBOLS.includes(slot.symbol)).sort((left, right) => left.start - right.start);
  const episodes = [];
  stormSlots.forEach((slot) => {
    const previous = episodes.at(-1);
    if (previous && previous.endsAtMs === slot.start) {
      previous.endsAtMs = slot.end;
      previous.endsAt = iso2(slot.end);
      return;
    }
    episodes.push({ startsAt: iso2(slot.start), endsAt: iso2(slot.end), startsAtMs: slot.start, endsAtMs: slot.end });
  });
  const active2 = episodes.filter((episode) => episode.endsAtMs > now).map(({ startsAt, endsAt, startsAtMs, endsAtMs }) => ({ startsAt, endsAt, startsAtMs, endsAtMs }));
  return { usable: true, dates: [...new Set([...slots.values()].map((slot) => localDate(new Date(slot.start))))], episodes, active: active2, evidencePeriods: episodeEvidence(active2) };
}
__name(thunderstormEpisodes, "thunderstormEpisodes");
function evaluateThunderstorm({ daily, hourly, dailyAvailable = true, dailyUpdatedAt = null, hourlyUpdatedAt = null, now = Date.now() } = {}) {
  const targetLocalDates = todayAndTomorrow(now);
  const target = { targetLocalDates, startsAt: iso2(localMidnight(targetLocalDates[0])), endsAt: iso2(localMidnight(dateAfter(targetLocalDates[1], 1))) };
  if (!dailyAvailable || !forecastFreshness(dailyUpdatedAt, now)) return { type: "thunderstorm", status: "insufficient_data", target, sourceStatus: { forecastDaily: "insufficient", forecastHourly: "unavailable" }, advisories: [] };
  const dailyResult = stormDailyTargets(daily, targetLocalDates);
  if (dailyResult.status !== "available") return { type: "thunderstorm", status: "insufficient_data", target, sourceStatus: { forecastDaily: "insufficient", forecastHourly: Array.isArray(hourly?.hours) ? "available" : "unavailable" }, advisories: [] };
  const positive = dailyResult.days.filter((day) => THUNDERSTORM_SYMBOLS.includes(day.symbol));
  const hourlyEpisodes = thunderstormEpisodes(hourly, hourlyUpdatedAt, positive.map((day) => day.date), now);
  const sourceStatus = { forecastDaily: "available", forecastHourly: hourlyEpisodes.usable ? "available" : "unavailable" };
  if (!positive.length) return { type: "thunderstorm", status: "no_advisory", target, sourceStatus, advisories: [] };
  const dailyFallback = hourlyEpisodes.usable ? positive.filter((day) => !hourlyEpisodes.dates.includes(day.date)) : positive;
  if (hourlyEpisodes.usable && !hourlyEpisodes.active.length && !dailyFallback.length) return { type: "thunderstorm", status: "no_advisory", target, sourceStatus, advisories: [] };
  const hourlyEvidence = hourlyEpisodes.evidencePeriods;
  const dayPartsByDate = new Map(hourlyEvidence.map((period) => [period.date, period.dayParts]));
  const evidencePeriods = positive.map((day) => ({ date: day.date, dayParts: dayPartsByDate.get(day.date) || [] }));
  const forecastDays = positive.map((day) => ({
    date: day.date,
    precipitationProbability: finite(day.item?.rain_probability),
    rainMm: finite(day.item?.rain),
    dayParts: dayPartsByDate.get(day.date) || []
  }));
  const timing = hourlyEpisodes.active.length ? { startsAt: hourlyEpisodes.active[0].startsAt, endsAt: hourlyEpisodes.active.at(-1).endsAt } : target;
  const advisory = {
    id: "thunderstorm:local",
    type: "thunderstorm",
    category: "information",
    title: "Tormentas previstas",
    summary: "El pron\xF3stico disponible indica tormentas para la jornada se\xF1alada.",
    ...timing,
    targetLocalDate: positive[0].date,
    targetLocalDates: positive.map((day) => day.date),
    temporalPrecision: hourlyEpisodes.active.length && !dailyFallback.length ? "hourly" : "daily",
    evaluationPeriod: target,
    evidencePeriods,
    supportingEvidencePeriods: hourlyEvidence,
    episodes: hourlyEpisodes.usable ? hourlyEpisodes.active.map(({ startsAt, endsAt }) => ({ startsAt, endsAt })) : [],
    displayValidity: "dynamic",
    basis: ["forecast_daily_symbol"],
    values: { forecastDays, forecastUpdatedAt: dailyUpdatedAt },
    disclaimer: DISCLAIMER
  };
  return { type: "thunderstorm", status: "advisory", target, sourceStatus, advisories: [advisory] };
}
__name(evaluateThunderstorm, "evaluateThunderstorm");
function dailyMaximumTargets(daily, targetDates) {
  if (!Array.isArray(daily?.days)) return { status: "insufficient", days: [] };
  const byDate = /* @__PURE__ */ new Map();
  const duplicates = /* @__PURE__ */ new Set();
  for (const item of daily.days) {
    const start = timestamp3(item?.start);
    if (start === null) continue;
    const date = localDate(new Date(start));
    if (!targetDates.includes(date)) continue;
    if (byDate.has(date)) {
      duplicates.add(date);
      continue;
    }
    byDate.set(date, { item, maximum: finite(item.temperature_max) });
  }
  const days = targetDates.filter((date) => byDate.has(date) && !duplicates.has(date) && byDate.get(date).maximum !== null).map((date) => ({ date, ...byDate.get(date) }));
  return { status: days.length === targetDates.length ? "available" : "insufficient", days };
}
__name(dailyMaximumTargets, "dailyMaximumTargets");
function hourlySlotsForDates(hourly, updatedAt, targetDates, now) {
  if (!forecastFreshness(updatedAt, now) || !Array.isArray(hourly?.hours)) return { status: "unavailable", slots: [] };
  const slots = /* @__PURE__ */ new Map();
  const duplicates = /* @__PURE__ */ new Set();
  for (const item of hourly.hours) {
    const start = hourlyIntervalStart(item);
    const end = timestamp3(item?.end);
    if (start === null || end === null || end <= now) continue;
    const date = localDate(new Date(start));
    if (!targetDates.includes(date)) continue;
    if (slots.has(start)) {
      duplicates.add(start);
      continue;
    }
    slots.set(start, { item, start, end, date, local: localParts2(new Date(start)) });
  }
  duplicates.forEach((start) => slots.delete(start));
  return { status: slots.size ? "available" : "insufficient", slots: [...slots.values()].sort((left, right) => left.start - right.start) };
}
__name(hourlySlotsForDates, "hourlySlotsForDates");
function completeDayPartSlots(slots, date, part) {
  const matching = slots.filter((slot) => slot.date === date && slot.local.hour >= part.startHour && slot.local.hour <= part.endHour);
  if (matching.length !== part.endHour - part.startHour + 1) return [];
  if (!matching.every((slot, index) => slot.local.hour === part.startHour + index && (index === 0 || slot.start - matching[index - 1].start === HOUR_MS))) return [];
  return matching;
}
__name(completeDayPartSlots, "completeDayPartSlots");
function highTemperatureFeelsLikeEvidence(hourly, hourlyUpdatedAt, positiveDays, now) {
  const targets = positiveDays.map((day) => day.date);
  const source = hourlySlotsForDates(hourly, hourlyUpdatedAt, targets, now);
  if (source.status !== "available") return { sourceStatus: source.status, byDate: /* @__PURE__ */ new Map() };
  const byDate = /* @__PURE__ */ new Map();
  for (const day of positiveDays) {
    const evidence = [];
    for (const part of DAY_PARTS) {
      const slots = completeDayPartSlots(source.slots, day.date, part);
      if (!slots.length || !slots.every((slot) => finite(slot.item.temperature) !== null && finite(slot.item.temperature_feels_like) !== null && finite(slot.item.humidity) !== null)) continue;
      const qualifying = slots.filter((slot) => {
        const temperature = finite(slot.item.temperature);
        const feelsLike = finite(slot.item.temperature_feels_like);
        const humidity = finite(slot.item.humidity);
        return temperature > 26 && humidity > 40 && feelsLike > temperature && feelsLike - temperature >= 3;
      });
      if (!qualifying.length) continue;
      const maximum = qualifying.reduce((best, slot) => finite(slot.item.temperature_feels_like) > finite(best.item.temperature_feels_like) ? slot : best, qualifying[0]);
      evidence.push({ dayPart: part.id, feelsLikeC: finite(maximum.item.temperature_feels_like), temperatureC: finite(maximum.item.temperature), humidity: finite(maximum.item.humidity), startsAt: iso2(maximum.start), endsAt: iso2(maximum.end) });
    }
    if (evidence.length) byDate.set(day.date, evidence.sort((left, right) => right.feelsLikeC - left.feelsLikeC || left.startsAt.localeCompare(right.startsAt))[0]);
  }
  return { sourceStatus: "available", byDate };
}
__name(highTemperatureFeelsLikeEvidence, "highTemperatureFeelsLikeEvidence");
function evaluateHighTemperature({ daily, hourly, dailyAvailable = true, dailyUpdatedAt = null, hourlyUpdatedAt = null, now = Date.now() } = {}) {
  const targetLocalDates = todayAndTomorrow(now);
  const target = { targetLocalDates, startsAt: iso2(localMidnight(targetLocalDates[0])), endsAt: iso2(localMidnight(dateAfter(targetLocalDates[1], 1))) };
  if (!dailyAvailable || !forecastFreshness(dailyUpdatedAt, now)) return { type: "high_temperature", status: "insufficient_data", target, sourceStatus: { forecastDaily: "insufficient", forecastHourly: "unavailable" }, advisories: [] };
  const dailyResult = dailyMaximumTargets(daily, targetLocalDates);
  const positive = dailyResult.days.filter((day) => day.maximum >= HIGH_TEMPERATURE_INFORMATION_C);
  const hourlyEvidence = highTemperatureFeelsLikeEvidence(hourly, hourlyUpdatedAt, positive, now);
  const sourceStatus = { forecastDaily: dailyResult.status === "available" ? "available" : "insufficient", forecastHourly: hourlyEvidence.sourceStatus };
  if (!positive.length) return { type: "high_temperature", status: dailyResult.status === "available" ? "no_advisory" : "insufficient_data", target, sourceStatus, advisories: [] };
  const category = positive.some((day) => day.maximum >= HIGH_TEMPERATURE_ATTENTION_C) ? "attention" : "information";
  const forecastDays = positive.map((day) => ({ date: day.date, maximumC: day.maximum, feelsLike: hourlyEvidence.byDate.get(day.date) || null }));
  const evidencePeriods = forecastDays.map((day) => ({ date: day.date, dayParts: day.feelsLike ? [day.feelsLike.dayPart] : [] }));
  const advisory = {
    id: "high-temperature:local",
    type: "high_temperature",
    category,
    title: "Altas temperaturas previstas",
    summary: "Se prev\xE9n temperaturas elevadas durante la jornada indicada.",
    startsAt: target.startsAt,
    endsAt: target.endsAt,
    targetLocalDate: positive[0].date,
    targetLocalDates: positive.map((day) => day.date),
    evaluationPeriod: target,
    evidencePeriods,
    supportingEvidencePeriods: evidencePeriods.filter((period) => period.dayParts.length),
    displayValidity: "dynamic",
    temporalPrecision: "daily",
    basis: ["forecast_daily_temperature", ...hourlyEvidence.byDate.size ? ["forecast_hourly_feels_like"] : []],
    values: { forecastDays, forecastUpdatedAt: dailyUpdatedAt },
    disclaimer: DISCLAIMER
  };
  return { type: "high_temperature", status: "advisory", target, sourceStatus, advisories: [advisory] };
}
__name(evaluateHighTemperature, "evaluateHighTemperature");
var WIND_DIRECTIONS = { N: "norte", NNE: "norte", NE: "noreste", ENE: "noreste", E: "este", ESE: "este", SE: "sudeste", SSE: "sudeste", S: "sur", SSO: "sudoeste", SO: "sudoeste", OSO: "oeste", O: "oeste", ONO: "noroeste", NO: "noroeste", NNO: "noroeste" };
function windDirection(value) {
  if (Number.isFinite(value)) return WIND_DIRECTIONS[["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSO", "SO", "OSO", "O", "ONO", "NO", "NNO"][Math.round(value / 22.5) % 16]] || null;
  return WIND_DIRECTIONS[String(value || "").toUpperCase()] || null;
}
__name(windDirection, "windDirection");
function sustainedWindRuns(slots, threshold) {
  let run = [];
  const runs = [];
  for (const slot of slots) {
    const speed = finite(slot.item.wind_speed);
    if (speed === null || speed < threshold || run.length && slot.start - run.at(-1).start !== HOUR_MS) {
      if (run.length >= 2) runs.push(run);
      run = [];
    }
    if (speed !== null && speed >= threshold) run.push(slot);
  }
  if (run.length >= 2) runs.push(run);
  return runs;
}
__name(sustainedWindRuns, "sustainedWindRuns");
function strongestRun(runs) {
  return runs.reduce((best, run) => !best || Math.max(...run.map((slot) => finite(slot.item.wind_speed))) > Math.max(...best.map((slot) => finite(slot.item.wind_speed))) ? run : best, null);
}
__name(strongestRun, "strongestRun");
function strongestGust(slots, threshold) {
  return slots.filter((slot) => finite(slot.item.wind_gust) !== null && finite(slot.item.wind_gust) >= threshold).reduce((best, slot) => !best || finite(slot.item.wind_gust) > finite(best.item.wind_gust) ? slot : best, null);
}
__name(strongestGust, "strongestGust");
function evaluateWind({ hourly, hourlyUpdatedAt = null, now = Date.now() } = {}) {
  const targetLocalDates = todayAndTomorrow(now);
  const target = { targetLocalDates, startsAt: iso2(localMidnight(targetLocalDates[0])), endsAt: iso2(localMidnight(dateAfter(targetLocalDates[1], 1))) };
  const source = hourlySlotsForDates(hourly, hourlyUpdatedAt, targetLocalDates, now);
  if (source.status !== "available") return { type: "wind", status: "insufficient_data", target, sourceStatus: { forecastHourly: "insufficient", forecastDaily: "unavailable" }, advisories: [] };
  const attentionRun = strongestRun(sustainedWindRuns(source.slots, WIND_ATTENTION_KMH));
  const informationRun = strongestRun(sustainedWindRuns(source.slots, WIND_INFORMATION_KMH));
  const attentionGust = strongestGust(source.slots, WIND_GUST_ATTENTION_KMH);
  const informationGust = strongestGust(source.slots, WIND_GUST_INFORMATION_KMH);
  const category = attentionRun || attentionGust ? "attention" : informationRun || informationGust ? "information" : null;
  const sourceStatus = { forecastHourly: "available", forecastDaily: "unavailable" };
  if (!category) return { type: "wind", status: "no_advisory", target, sourceStatus, advisories: [] };
  const run = category === "attention" ? attentionRun || informationRun : informationRun;
  const gust = category === "attention" ? attentionGust || informationGust : informationGust;
  const runMaximum = run ? Math.max(...run.map((slot) => finite(slot.item.wind_speed))) : null;
  const directionSlot = run?.reduce((best, slot) => finite(slot.item.wind_speed) > finite(best.item.wind_speed) ? slot : best, run[0]) || gust;
  const direction = windDirection(directionSlot?.item.wind_direction);
  const eventSlots = [...run || [], ...gust ? [gust] : []];
  const evidencePeriods = evidenceForHours(eventSlots.map((slot) => ({ end: slot.start })));
  const dayPart = evidencePeriods[0]?.dayParts?.[0] || null;
  const advisory = {
    id: "wind:local",
    type: "wind",
    category,
    title: "Viento previsto",
    summary: "El pron\xF3stico disponible indica viento destacado para el per\xEDodo se\xF1alado.",
    startsAt: target.startsAt,
    endsAt: target.endsAt,
    targetLocalDate: eventSlots[0]?.date || targetLocalDates[0],
    targetLocalDates: [...new Set(eventSlots.map((slot) => slot.date))],
    evaluationPeriod: target,
    evidencePeriods,
    supportingEvidencePeriods: [],
    displayValidity: "dynamic",
    temporalPrecision: "hourly",
    basis: ["forecast_hourly_wind"],
    values: { sustainedWindKmh: runMaximum, gustKmh: gust ? finite(gust.item.wind_gust) : null, windDirection: direction, dayPart, forecastUpdatedAt: hourlyUpdatedAt },
    disclaimer: DISCLAIMER
  };
  return { type: "wind", status: "advisory", target, sourceStatus, advisories: [advisory] };
}
__name(evaluateWind, "evaluateWind");
function publicAdvisoryStatus(status, technicalFailure = false) {
  if (status === "advisory" || status === "active") return "active";
  if (technicalFailure || status === "unavailable" || status === "error") return "unavailable";
  return "no_advisory";
}
__name(publicAdvisoryStatus, "publicAdvisoryStatus");
function evaluateAdvisories(context) {
  const evaluators = context?.evaluators || [evaluateLowTemperature, evaluateHighTemperature, evaluateThunderstorm, evaluateWind];
  const evaluations = evaluators.map((evaluator) => evaluator(context));
  const advisories = evaluations.flatMap((evaluation) => evaluation.advisories).sort((left, right) => (left.category === "attention" ? -1 : 0) - (right.category === "attention" ? -1 : 0));
  const lowTemperature = evaluations.find((evaluation) => evaluation.type === "low_temperature") || { sourceStatus: {}, status: "partial", target: { targetLocalDate: null } };
  const labels = { low_temperature: "Bajas temperaturas", high_temperature: "Altas temperaturas", thunderstorm: "Tormentas", wind: "Viento" };
  const failures = context?.publicTechnicalFailures || {};
  const families = evaluations.filter((evaluation) => labels[evaluation.type]).map((evaluation) => ({ id: evaluation.type, label: labels[evaluation.type], evaluationStatus: evaluation.status, publicStatus: publicAdvisoryStatus(evaluation.status, Boolean(failures[evaluation.type])), advisories: evaluation.advisories }));
  return { evaluations, families, advisories, sourceStatus: lowTemperature.sourceStatus, evaluation: { status: lowTemperature.status, targetLocalDate: lowTemperature.target.targetLocalDate } };
}
__name(evaluateAdvisories, "evaluateAdvisories");
function usableCache(row, now) {
  if (!row) return { available: false, data: null, updatedAt: null, state: "missing" };
  if (!Number.isFinite(row.expires_at) || row.expires_at <= now) return { available: false, data: null, updatedAt: row.updated_at || null, state: "expired" };
  try {
    return { available: true, data: JSON.parse(row.payload_json), updatedAt: row.updated_at || null, state: "available" };
  } catch {
    return { available: false, data: null, updatedAt: row.updated_at || null, state: "corrupt" };
  }
}
__name(usableCache, "usableCache");
function storedCache(row) {
  if (!row) return { available: false, data: null, updatedAt: null, state: "missing" };
  try {
    return { available: true, data: JSON.parse(row.payload_json), updatedAt: row.updated_at || null, state: "available" };
  } catch {
    return { available: false, data: null, updatedAt: row.updated_at || null, state: "corrupt" };
  }
}
__name(storedCache, "storedCache");
async function advisoriesResponse(request, env, now = Date.now()) {
  const [dailyRow, hourlyRow] = await Promise.all([
    env.HISTORY_DB.prepare("SELECT payload_json, updated_at, expires_at FROM social_forecast_cache WHERE source_type = 'daily' LIMIT 1").first(),
    env.HISTORY_DB.prepare("SELECT payload_json, updated_at, expires_at FROM social_forecast_cache WHERE source_type = 'hourly' LIMIT 1").first()
  ]);
  const daily = usableCache(dailyRow, now);
  const hourly = usableCache(hourlyRow, now);
  const stormDaily = storedCache(dailyRow);
  const stormHourly = storedCache(hourlyRow);
  const [ema, observations] = await Promise.all([
    env.HISTORY_DB.prepare("SELECT data_freshness, capture_health, latest_observed_at FROM ema_health_state WHERE id = 1").first(),
    env.HISTORY_DB.prepare("SELECT observed_at, temperature, feels_like FROM weather_observations ORDER BY observed_at DESC LIMIT 2").all()
  ]);
  const outcome = evaluateAdvisories({
    daily: daily.data,
    hourly: hourly.data,
    dailyAvailable: daily.available,
    hourlyAvailable: hourly.available,
    forecastUpdatedAt: daily.updatedAt || hourly.updatedAt,
    stormDaily: stormDaily.data,
    stormHourly: stormHourly.data,
    stormDailyAvailable: stormDaily.available,
    stormDailyUpdatedAt: stormDaily.updatedAt,
    stormHourlyUpdatedAt: stormHourly.updatedAt,
    observationRows: observations.results || [],
    ema,
    now,
    publicTechnicalFailures: { low_temperature: daily.state === "corrupt" || hourly.state === "corrupt", high_temperature: stormDaily.state === "corrupt", thunderstorm: stormDaily.state === "corrupt", wind: stormHourly.state === "corrupt" },
    evaluators: [
      (context) => evaluateLowTemperature(context),
      (context) => evaluateHighTemperature({ daily: context.stormDaily, hourly: context.stormHourly, dailyAvailable: context.stormDailyAvailable, dailyUpdatedAt: context.stormDailyUpdatedAt, hourlyUpdatedAt: context.stormHourlyUpdatedAt, now: context.now }),
      (context) => evaluateThunderstorm({ daily: context.stormDaily, hourly: context.stormHourly, dailyAvailable: context.stormDailyAvailable, dailyUpdatedAt: context.stormDailyUpdatedAt, hourlyUpdatedAt: context.stormHourlyUpdatedAt, now: context.now }),
      (context) => evaluateWind({ hourly: context.stormHourly, hourlyUpdatedAt: context.stormHourlyUpdatedAt, now: context.now })
    ]
  });
  const legacyForecast = outcome.sourceStatus.forecastDaily === "available" ? "available" : outcome.sourceStatus.forecastDaily === "unavailable" && outcome.sourceStatus.forecastHourly === "unavailable" ? "unavailable" : "insufficient";
  const response = jsonResponse(request, env, { ok: true, updatedAt: iso2(now), sourceStatus: { ...outcome.sourceStatus, forecast: legacyForecast }, evaluation: outcome.evaluation, families: outcome.families, advisories: outcome.advisories });
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "public, max-age=300");
  return new Response(response.body, { status: response.status, headers });
}
__name(advisoriesResponse, "advisoriesResponse");

// src/ema-health.js
var THRESHOLD_MS = 30 * 60 * 1e3;
var REMINDER_MS = 3 * 60 * 60 * 1e3;
var FUTURE_TOLERANCE_MS = 5 * 60 * 1e3;
var RETRY_MS = [10, 30, 60, 180].map((minutes) => minutes * 60 * 1e3);
var ART = "America/Argentina/Buenos_Aires";
function iso3(value) {
  return new Date(value).toISOString();
}
__name(iso3, "iso");
function validTime(value) {
  const time = Date.parse(value || "");
  return Number.isFinite(time) ? time : null;
}
__name(validTime, "validTime");
function art(value) {
  return new Intl.DateTimeFormat("es-AR", { timeZone: ART, dateStyle: "short", timeStyle: "short", hourCycle: "h23" }).format(new Date(value));
}
__name(art, "art");
function duration(ms) {
  const total = Math.max(0, Math.floor(ms / 6e4));
  return `${Math.floor(total / 60)} h ${total % 60} min`;
}
__name(duration, "duration");
function evaluateFreshness(latestObservedAt, now) {
  const latest = validTime(latestObservedAt);
  const current = validTime(now);
  if (latest === null || current === null || latest > current + FUTURE_TOLERANCE_MS) return { value: "UNKNOWN", ageMs: null, latestObservedAt: latestObservedAt || null };
  const ageMs = current - latest;
  return { value: ageMs >= THRESHOLD_MS ? "STALE" : "FRESH", ageMs, latestObservedAt: iso3(latest) };
}
__name(evaluateFreshness, "evaluateFreshness");
function email(eventType, incidentId, latestObservedAt, now) {
  const age = duration(Date.parse(now) - Date.parse(latestObservedAt));
  if (eventType === "STALE") return { subject: "Meteo Ituzaing\xF3 \u2014 Sin nuevas observaciones", body: `Meteo Ituzaing\xF3 detect\xF3 que no se reciben nuevas observaciones de la estaci\xF3n.

\xDAltima observaci\xF3n v\xE1lida: ${art(latestObservedAt)} ART
Tiempo sin datos: ${age}

Revisar consola EMA, conexi\xF3n y transmisi\xF3n.` };
  if (eventType === "REMINDER") return { subject: "Meteo Ituzaing\xF3 \u2014 Contin\xFAa sin recibir datos", body: `Meteo Ituzaing\xF3 contin\xFAa sin recibir nuevas observaciones de la estaci\xF3n.

\xDAltima observaci\xF3n v\xE1lida: ${art(latestObservedAt)} ART
Tiempo sin datos: ${age}

Revisar consola EMA, conexi\xF3n y transmisi\xF3n.` };
  return { subject: "Meteo Ituzaing\xF3 \u2014 Observaciones recuperadas", body: `Meteo Ituzaing\xF3 volvi\xF3 a recibir observaciones frescas de la estaci\xF3n.

Nueva observaci\xF3n: ${art(latestObservedAt)} ART
Duraci\xF3n aproximada del episodio: ${duration(Date.parse(now) - Date.parse(incidentId))}.` };
}
__name(email, "email");
function event(type, incidentId, latestObservedAt, now) {
  return { incidentId, eventType: type, idempotencyKey: `ema:${incidentId}:${type}`, ...email(type, incidentId, latestObservedAt, now) };
}
__name(event, "event");
function transitionEmaHealth(previous, latestObservedAt, captureHealth, now) {
  const freshness = evaluateFreshness(latestObservedAt, now);
  const prior = previous || {};
  const base = { dataFreshness: freshness.value, captureHealth, latestObservedAt: freshness.latestObservedAt, staleSince: null, currentIncidentId: null, lastErrorCode: captureHealth === "ERROR" ? "CAPTURE_ERROR" : null, updatedAt: now };
  if (freshness.value === "UNKNOWN") return { state: { ...base, currentIncidentId: prior.currentIncidentId || null, staleSince: prior.staleSince || null }, events: [] };
  if (freshness.value === "STALE") {
    const staleSince = iso3(Date.parse(freshness.latestObservedAt) + THRESHOLD_MS);
    const incidentId = prior.dataFreshness === "STALE" && prior.currentIncidentId ? prior.currentIncidentId : staleSince;
    const events = [];
    if (prior.dataFreshness !== "STALE") events.push(event("STALE", incidentId, freshness.latestObservedAt, now));
    if (Date.parse(now) >= Date.parse(staleSince) + REMINDER_MS) events.push(event("REMINDER", incidentId, freshness.latestObservedAt, now));
    return { state: { ...base, staleSince, currentIncidentId: incidentId }, events };
  }
  const recovered = prior.dataFreshness === "STALE" && validTime(freshness.latestObservedAt) > validTime(prior.latestObservedAt);
  return { state: base, events: recovered ? [event("RECOVERY", prior.currentIncidentId, freshness.latestObservedAt, now)] : [] };
}
__name(transitionEmaHealth, "transitionEmaHealth");
function classifyCaptureError(error) {
  const message = String(error?.message || "");
  if (/respondió 401|respondió 403/.test(message)) return "WEATHER_AUTH";
  if (/Weather\.com respondió/.test(message)) return "WEATHER_HTTP";
  if (/timestamp|observación|métrica/.test(message)) return "WEATHER_PAYLOAD";
  return "CAPTURE_ERROR";
}
__name(classifyCaptureError, "classifyCaptureError");
async function monitorEmaHealth(database, { now = iso3(Date.now()), captureHealth = "UNKNOWN", captureError = null } = {}) {
  const [current, maximum] = await Promise.all([database.prepare("SELECT * FROM ema_health_state WHERE id = 1").first(), database.prepare("SELECT MAX(observed_at) AS observed_at FROM weather_observations").first()]);
  const previous = current && { dataFreshness: current.data_freshness, latestObservedAt: current.latest_observed_at, staleSince: current.stale_since, currentIncidentId: current.current_incident_id };
  const result = transitionEmaHealth(previous, maximum?.observed_at, captureHealth, now);
  result.state.lastErrorCode = captureError ? classifyCaptureError(captureError) : result.state.lastErrorCode;
  const statements = [database.prepare("INSERT INTO ema_health_state (id, data_freshness, capture_health, latest_observed_at, stale_since, current_incident_id, last_error_code, updated_at) VALUES (1, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data_freshness=excluded.data_freshness, capture_health=excluded.capture_health, latest_observed_at=excluded.latest_observed_at, stale_since=excluded.stale_since, current_incident_id=excluded.current_incident_id, last_error_code=excluded.last_error_code, updated_at=excluded.updated_at").bind(result.state.dataFreshness, result.state.captureHealth, result.state.latestObservedAt, result.state.staleSince, result.state.currentIncidentId, result.state.lastErrorCode, now)];
  result.events.forEach((item) => statements.push(database.prepare("INSERT OR IGNORE INTO ema_health_outbox (incident_id, event_type, idempotency_key, subject, body, status, attempts, next_attempt_at, created_at) VALUES (?, ?, ?, ?, ?, 'PENDING', 0, ?, ?)").bind(item.incidentId, item.eventType, item.idempotencyKey, item.subject, item.body, now, now)));
  await database.batch(statements);
  console.log(JSON.stringify({ event: "ema_health", freshness: result.state.dataFreshness, captureHealth, ageMs: evaluateFreshness(maximum?.observed_at, now).ageMs, incidentId: result.state.currentIncidentId, events: result.events.map((item) => item.eventType) }));
  return result;
}
__name(monitorEmaHealth, "monitorEmaHealth");
var EMA_OUTBOX_LEASE_MS = 10 * 60 * 1e3;

// src/weather-rollups.js
var ARGENTINA_TIME_ZONE = "America/Argentina/Buenos_Aires";
var ROLLUP_BATCH_SIZE = 250;
var LIMITS = { temperature: [-90, 70], humidity: [0, 100], pressure: [800, 1100], windSpeed: [0, 300], windGust: [0, 400], precipTotal: [0, 2e3] };
var RECORDS = [["temperature_max", "temperature", "max"], ["temperature_min", "temperature", "min"], ["wind_gust_max", "wind_gust", "max"], ["pressure_max", "pressure", "max"], ["pressure_min", "pressure", "min"], ["humidity_max", "humidity", "max"], ["humidity_min", "humidity", "min"]];
var iso4 = /* @__PURE__ */ __name((now = /* @__PURE__ */ new Date()) => new Date(now).toISOString(), "iso");
var finite2 = /* @__PURE__ */ __name((value) => Number.isFinite(value), "finite");
var valid = /* @__PURE__ */ __name((value, key) => finite2(value) && value >= LIMITS[key][0] && value <= LIMITS[key][1], "valid");
function localDate2(timestamp4) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: ARGENTINA_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(timestamp4)).filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
__name(localDate2, "localDate");
function blankDay(date) {
  return { local_date: date, first_observed_at: null, last_observed_at: null, observation_count: 0, temperature_count: 0, temperature_sum: 0, temperature_min: null, temperature_min_at: null, temperature_max: null, temperature_max_at: null, humidity_count: 0, humidity_sum: 0, humidity_min: null, humidity_min_at: null, humidity_max: null, humidity_max_at: null, pressure_count: 0, pressure_sum: 0, pressure_min: null, pressure_min_at: null, pressure_max: null, pressure_max_at: null, wind_count: 0, wind_sum: 0, wind_max: null, wind_max_at: null, gust_max: null, gust_max_at: null, precipitation_total: null, precipitation_sample_count: 0, last_precip_total: null, last_precip_observed_at: null };
}
__name(blankDay, "blankDay");
function normalizedDay(row) {
  return { ...blankDay(row?.local_date), ...row || {} };
}
__name(normalizedDay, "normalizedDay");
function better(value, at, current, currentAt, direction) {
  return current === null || current === void 0 || (direction === "max" ? value > current : value < current) || value === current && at < currentAt;
}
__name(better, "better");
function addMetric(day, row, name, column, limitKey) {
  const value = row[column];
  if (!valid(value, limitKey)) return;
  day[`${name}_count`] += 1;
  day[`${name}_sum`] += value;
  for (const direction of ["min", "max"]) if (better(value, row.observed_at, day[`${name}_${direction}`], day[`${name}_${direction}_at`], direction)) {
    day[`${name}_${direction}`] = value;
    day[`${name}_${direction}_at`] = row.observed_at;
  }
}
__name(addMetric, "addMetric");
function addMax(day, row, name, column, limitKey) {
  const value = row[column];
  if (valid(value, limitKey) && better(value, row.observed_at, day[`${name}_max`], day[`${name}_max_at`], "max")) {
    day[`${name}_max`] = value;
    day[`${name}_max_at`] = row.observed_at;
  }
}
__name(addMax, "addMax");
function applyObservation(dayInput, row) {
  const day = normalizedDay(dayInput);
  if (!day.first_observed_at || row.observed_at < day.first_observed_at) day.first_observed_at = row.observed_at;
  if (!day.last_observed_at || row.observed_at > day.last_observed_at) day.last_observed_at = row.observed_at;
  day.observation_count += 1;
  addMetric(day, row, "temperature", "temperature", "temperature");
  addMetric(day, row, "humidity", "humidity", "humidity");
  addMetric(day, row, "pressure", "pressure", "pressure");
  addMetric(day, row, "wind", "wind_speed", "windSpeed");
  addMax(day, row, "gust", "wind_gust", "windGust");
  const value = row.precip_total;
  if (valid(value, "precipTotal")) {
    day.precipitation_total = (day.precipitation_total ?? 0) + (day.precipitation_sample_count === 0 ? value : value >= day.last_precip_total ? value - day.last_precip_total : value);
    day.precipitation_sample_count += 1;
    day.last_precip_total = value;
    day.last_precip_observed_at = row.observed_at;
  }
  return day;
}
__name(applyObservation, "applyObservation");
function aggregateRows(rows, existing = /* @__PURE__ */ new Map()) {
  const days = new Map([...existing.entries()].filter(([, row]) => row).map(([date, row]) => [date, normalizedDay(row)]));
  for (const row of [...rows].sort((a, b) => a.observed_at.localeCompare(b.observed_at))) {
    const date = localDate2(row.observed_at);
    days.set(date, applyObservation(days.get(date) || blankDay(date), row));
  }
  return days;
}
__name(aggregateRows, "aggregateRows");
function recordBetter(candidate, current, direction, field = "observed_at") {
  if (!current) return true;
  if (candidate.numeric_value === null || candidate.numeric_value === void 0) return false;
  return direction === "max" ? candidate.numeric_value > current.numeric_value || candidate.numeric_value === current.numeric_value && candidate[field] < current[field] : candidate.numeric_value < current.numeric_value || candidate.numeric_value === current.numeric_value && candidate[field] < current[field];
}
__name(recordBetter, "recordBetter");
function materializeRecords(rows, days, existing = /* @__PURE__ */ new Map()) {
  const output = new Map(existing);
  for (const [metric, column, direction] of RECORDS) for (const row of rows) if (finite2(row[column])) {
    const candidate = { metric, numeric_value: row[column], observed_at: row.observed_at, local_date: null };
    const current = output.get(metric);
    if (recordBetter(candidate, current, direction)) output.set(metric, candidate);
  }
  for (const day of days.values()) if (finite2(day.precipitation_total)) {
    const candidate = { metric: "precipitation_daily_max", numeric_value: day.precipitation_total, observed_at: null, local_date: day.local_date };
    const current = output.get(candidate.metric);
    if (recordBetter(candidate, current, "max", "local_date")) output.set(candidate.metric, candidate);
  }
  return output;
}
__name(materializeRecords, "materializeRecords");
var dayColumns = ["local_date", "first_observed_at", "last_observed_at", "observation_count", "temperature_count", "temperature_sum", "temperature_min", "temperature_min_at", "temperature_max", "temperature_max_at", "humidity_count", "humidity_sum", "humidity_min", "humidity_min_at", "humidity_max", "humidity_max_at", "pressure_count", "pressure_sum", "pressure_min", "pressure_min_at", "pressure_max", "pressure_max_at", "wind_count", "wind_sum", "wind_max", "wind_max_at", "gust_max", "gust_max_at", "precipitation_total", "precipitation_sample_count", "last_precip_total", "last_precip_observed_at"];
function fenceClause() {
  return "EXISTS (SELECT 1 FROM weather_rollup_state AS fence WHERE fence.id=1 AND fence.backfill_lease_token=? AND fence.backfill_fence=? AND julianday(fence.backfill_lease_until) > julianday('now') AND fence.canonical_revision=?)";
}
__name(fenceClause, "fenceClause");
function fenceValues(lease, _stamp, revision) {
  return [lease.token, lease.fence, revision];
}
__name(fenceValues, "fenceValues");
async function ownsLease(database, state3, lease) {
  if (!lease?.token || !Number.isInteger(lease.fence) || state3?.backfill_lease_token !== lease.token || Number(state3.backfill_fence) !== lease.fence) return false;
  return Boolean(await database.prepare("SELECT 1 FROM weather_rollup_state WHERE id=1 AND backfill_lease_token=? AND backfill_fence=? AND julianday(backfill_lease_until) > julianday('now')").bind(lease.token, lease.fence).first());
}
__name(ownsLease, "ownsLease");
function upsertDay(database, day, now, lease, revision) {
  const columns = [...dayColumns, "updated_at"];
  const update = columns.filter((column) => column !== "local_date").map((column) => `${column}=excluded.${column}`).join(", ");
  const guard = fenceClause();
  return database.prepare(`INSERT INTO weather_daily_aggregates (${columns.join(", ")}) SELECT ${columns.map(() => "?").join(", ")} WHERE ${guard} ON CONFLICT(local_date) DO UPDATE SET ${update} WHERE ${guard}`).bind(...columns.map((column) => column === "updated_at" ? now : day[column]), ...fenceValues(lease, now, revision), ...fenceValues(lease, now, revision));
}
__name(upsertDay, "upsertDay");
function upsertRecord(database, record, now, lease, revision) {
  const guard = fenceClause();
  return database.prepare(`INSERT INTO weather_record_values (metric, numeric_value, observed_at, local_date, updated_at) SELECT ?, ?, ?, ?, ? WHERE ${guard} ON CONFLICT(metric) DO UPDATE SET numeric_value=excluded.numeric_value, observed_at=excluded.observed_at, local_date=excluded.local_date, updated_at=excluded.updated_at WHERE ${guard}`).bind(record.metric, record.numeric_value, record.observed_at, record.local_date, now, ...fenceValues(lease, now, revision), ...fenceValues(lease, now, revision));
}
__name(upsertRecord, "upsertRecord");
function updateState(database, state3, rows, now, lease, revision) {
  const first2 = state3.first_observed_at && state3.first_observed_at < rows[0].observed_at ? state3.first_observed_at : rows[0].observed_at;
  const last = state3.last_observed_at && state3.last_observed_at > rows.at(-1).observed_at ? state3.last_observed_at : rows.at(-1).observed_at;
  return database.prepare(`UPDATE weather_rollup_state SET first_observed_at=?, last_observed_at=?, observation_count=?, rollup_cursor_observed_at=?, validation_cursor_observed_at=NULL, validation_passed_at=NULL, validation_canonical_revision=NULL, status='backfilling', last_reconciled_at=?, updated_at=? WHERE id=1 AND ${fenceClause()}`).bind(first2, last, Number(state3.observation_count || 0) + rows.length, rows.at(-1).observed_at, now, now, ...fenceValues(lease, now, revision));
}
__name(updateState, "updateState");
async function backfillBatch(database, { batchSize = ROLLUP_BATCH_SIZE, now = /* @__PURE__ */ new Date(), lease } = {}) {
  const state3 = await database.prepare("SELECT * FROM weather_rollup_state WHERE id=1").first();
  if (!state3) throw new Error("ROLLUP_STATE_MISSING");
  const stamp = iso4(now);
  if (!await ownsLease(database, state3, lease)) return { processed: 0, complete: false, cursor: state3.rollup_cursor_observed_at, status: state3.status, fenced: true };
  const revision = Number(state3.canonical_revision);
  const result = await database.prepare("SELECT * FROM weather_observations WHERE (? IS NULL OR observed_at > ?) ORDER BY observed_at ASC LIMIT ?").bind(state3.rollup_cursor_observed_at, state3.rollup_cursor_observed_at, batchSize).all();
  const rows = result.results || [];
  if (!rows.length) return { processed: 0, complete: true, cursor: state3.rollup_cursor_observed_at, status: state3.status };
  const dates = [...new Set(rows.map((row) => localDate2(row.observed_at)))];
  const currentDays = new Map(await Promise.all(dates.map(async (date) => [date, await database.prepare("SELECT * FROM weather_daily_aggregates WHERE local_date=?").bind(date).first()])));
  const days = aggregateRows(rows, currentDays);
  const existingRecords = new Map((await database.prepare("SELECT * FROM weather_record_values").all()).results.map((row) => [row.metric, row]));
  const records = materializeRecords(rows, days, existingRecords);
  const results = await database.batch([...days.values()].map((day) => upsertDay(database, day, stamp, lease, revision)).concat([...records.values()].map((record) => upsertRecord(database, record, stamp, lease, revision)), updateState(database, state3, rows, stamp, lease, revision)));
  const cursorWrite = results.at(-1);
  if (Number(cursorWrite?.meta?.changes || 0) !== 1) return { processed: 0, complete: false, cursor: state3.rollup_cursor_observed_at, status: state3.status, fenced: true };
  return { processed: rows.length, complete: rows.length < batchSize, cursor: rows.at(-1).observed_at, status: "backfilling" };
}
__name(backfillBatch, "backfillBatch");
function snapshotFromRaw(rows) {
  const days = aggregateRows(rows);
  return { metadata: rows.length ? { first_observed_at: rows[0].observed_at, last_observed_at: rows.at(-1).observed_at, observation_count: rows.length } : { first_observed_at: null, last_observed_at: null, observation_count: 0 }, days, records: materializeRecords(rows, days) };
}
__name(snapshotFromRaw, "snapshotFromRaw");
function close(left, right, tolerance = 1e-9) {
  return left === right || finite2(left) && finite2(right) && Math.abs(left - right) <= tolerance;
}
__name(close, "close");
function validateEquivalence(rows, state3, dailyRows, recordRows, tolerance = 1e-9) {
  const expected = snapshotFromRaw([...rows].sort((a, b) => a.observed_at.localeCompare(b.observed_at)));
  const mismatches = [];
  for (const key of ["first_observed_at", "last_observed_at", "observation_count"]) if (expected.metadata[key] !== state3[key]) mismatches.push(`metadata.${key}`);
  for (const [date, day] of expected.days) {
    const actual = dailyRows.find((item) => item.local_date === date);
    for (const key of dayColumns) if (!actual || !close(day[key], actual[key])) mismatches.push(`daily.${date}.${key}`);
  }
  for (const [metric, record] of expected.records) {
    const actual = recordRows.find((item) => item.metric === metric);
    for (const key of ["numeric_value", "observed_at", "local_date"]) if (!actual || !close(record[key], actual[key])) mismatches.push(`record.${metric}.${key}`);
  }
  return { ok: mismatches.length === 0, exact: mismatches.length === 0, tolerance, mismatches, expected };
}
__name(validateEquivalence, "validateEquivalence");
async function validateDatabaseEquivalence(database, tolerance = 1e-9) {
  const [raw, state3, daily, records] = await Promise.all([database.prepare("SELECT * FROM weather_observations ORDER BY observed_at ASC").all(), database.prepare("SELECT * FROM weather_rollup_state WHERE id=1").first(), database.prepare("SELECT * FROM weather_daily_aggregates ORDER BY local_date ASC").all(), database.prepare("SELECT * FROM weather_record_values ORDER BY metric ASC").all()]);
  return validateEquivalence(raw.results || [], state3 || {}, daily.results || [], records.results || [], tolerance);
}
__name(validateDatabaseEquivalence, "validateDatabaseEquivalence");

// src/weather-rollup-computation.js
var specs = [
  ["temperature_max", "temperature_max", "temperature_max_at", "max"],
  ["temperature_min", "temperature_min", "temperature_min_at", "min"],
  ["wind_gust_max", "gust_max", "gust_max_at", "max"],
  ["pressure_max", "pressure_max", "pressure_max_at", "max"],
  ["pressure_min", "pressure_min", "pressure_min_at", "min"],
  ["humidity_max", "humidity_max", "humidity_max_at", "max"],
  ["humidity_min", "humidity_min", "humidity_min_at", "min"]
];
var finite3 = /* @__PURE__ */ __name((value) => Number.isFinite(value), "finite");
function better2(candidate, current, direction, field) {
  if (!current) return true;
  if (candidate.numeric_value !== current.numeric_value) return direction === "max" ? candidate.numeric_value > current.numeric_value : candidate.numeric_value < current.numeric_value;
  return candidate[field] < current[field];
}
__name(better2, "better");
function rebuildArtDay(localDateArt, observations) {
  const rows = observations.filter((row) => localDate2(row.observed_at) === localDateArt).map((row) => ({ ...row }));
  const day = aggregateRows(rows).get(localDateArt);
  return day ? { ...day } : null;
}
__name(rebuildArtDay, "rebuildArtDay");
function deriveGlobalRecordsFromDaily(dailyRows) {
  const output = /* @__PURE__ */ new Map();
  for (const [metric, valueKey, atKey, direction] of specs) for (const day of dailyRows) if (finite3(day[valueKey]) && day[atKey]) {
    const candidate = { metric, numeric_value: day[valueKey], observed_at: day[atKey], local_date: null };
    const current = output.get(metric);
    if (better2(candidate, current, direction, "observed_at")) output.set(metric, candidate);
  }
  for (const day of dailyRows) if (finite3(day.precipitation_total)) {
    const candidate = { metric: "precipitation_daily_max", numeric_value: day.precipitation_total, observed_at: null, local_date: day.local_date };
    const current = output.get(candidate.metric);
    if (better2(candidate, current, "max", "local_date")) output.set(candidate.metric, candidate);
  }
  return output;
}
__name(deriveGlobalRecordsFromDaily, "deriveGlobalRecordsFromDaily");

// src/weather-rollup-reconciliation.js
var RECONCILIATION_DAY_BATCH_SIZE = 3;
var DAY_COLUMNS = ["local_date", "first_observed_at", "last_observed_at", "observation_count", "temperature_count", "temperature_sum", "temperature_min", "temperature_min_at", "temperature_max", "temperature_max_at", "humidity_count", "humidity_sum", "humidity_min", "humidity_min_at", "humidity_max", "humidity_max_at", "pressure_count", "pressure_sum", "pressure_min", "pressure_min_at", "pressure_max", "pressure_max_at", "wind_count", "wind_sum", "wind_max", "wind_max_at", "gust_max", "gust_max_at", "precipitation_total", "precipitation_sample_count", "last_precip_total", "last_precip_observed_at"];
var RECORD_METRICS = ["temperature_max", "temperature_min", "wind_gust_max", "pressure_max", "pressure_min", "humidity_max", "humidity_min", "precipitation_daily_max"];
var formatter = new Intl.DateTimeFormat("en-US", { timeZone: ARGENTINA_TIME_ZONE, timeZoneName: "longOffset", year: "numeric", month: "2-digit", day: "2-digit" });
function offsetMs(instant) {
  const value = formatter.formatToParts(new Date(instant)).find((part) => part.type === "timeZoneName")?.value;
  const match = /^GMT([+-])(\d{2}):(\d{2})$/.exec(value || "");
  if (!match) throw new Error("ART_TIMEZONE_OFFSET_UNAVAILABLE");
  return (match[1] === "+" ? 1 : -1) * (Number(match[2]) * 60 + Number(match[3])) * 6e4;
}
__name(offsetMs, "offsetMs");
function nextLocalDate(date) {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + 864e5).toISOString().slice(0, 10);
}
__name(nextLocalDate, "nextLocalDate");
function localMidnight2(date) {
  const nominal = Date.parse(`${date}T00:00:00.000Z`);
  let instant = nominal - offsetMs(nominal);
  instant = nominal - offsetMs(instant);
  return instant;
}
__name(localMidnight2, "localMidnight");
function artDayUtcRange(date) {
  const start = localMidnight2(date);
  const end = localMidnight2(nextLocalDate(date));
  return { start: new Date(start).toISOString(), end: new Date(end).toISOString() };
}
__name(artDayUtcRange, "artDayUtcRange");
function fenceClause2() {
  return "EXISTS (SELECT 1 FROM weather_rollup_state AS fence WHERE fence.id=1 AND fence.backfill_lease_token=? AND fence.backfill_fence=? AND julianday(fence.backfill_lease_until) > julianday('now') AND fence.canonical_revision=?)";
}
__name(fenceClause2, "fenceClause");
function fenceValues2(lease, revision) {
  return [lease.token, lease.fence, revision];
}
__name(fenceValues2, "fenceValues");
function iso5(now) {
  return new Date(now).toISOString();
}
__name(iso5, "iso");
function dateAtOrAfter(left, right) {
  return !right || left >= right;
}
__name(dateAtOrAfter, "dateAtOrAfter");
function stateMetadata(days) {
  const populated = days.filter(Boolean);
  return {
    observation_count: populated.reduce((total, day) => total + Number(day.observation_count || 0), 0),
    first_observed_at: populated.map((day) => day.first_observed_at).filter(Boolean).sort()[0] || null,
    last_observed_at: populated.map((day) => day.last_observed_at).filter(Boolean).sort().at(-1) || null
  };
}
__name(stateMetadata, "stateMetadata");
function dayWrite(database, day, stamp, lease, revision) {
  const columns = [...DAY_COLUMNS, "updated_at"];
  const update = columns.filter((column) => column !== "local_date").map((column) => `${column}=excluded.${column}`).join(", ");
  const guard = fenceClause2();
  return database.prepare(`INSERT INTO weather_daily_aggregates (${columns.join(",")}) SELECT ${columns.map(() => "?").join(",")} WHERE ${guard} ON CONFLICT(local_date) DO UPDATE SET ${update} WHERE ${guard}`).bind(...columns.map((column) => column === "updated_at" ? stamp : day[column]), ...fenceValues2(lease, revision), ...fenceValues2(lease, revision));
}
__name(dayWrite, "dayWrite");
function deleteRecord(database, metric, lease, revision) {
  return database.prepare(`DELETE FROM weather_record_values WHERE metric=? AND ${fenceClause2()}`).bind(metric, ...fenceValues2(lease, revision));
}
__name(deleteRecord, "deleteRecord");
function recordWrite(database, record, stamp, lease, revision) {
  return database.prepare(`INSERT INTO weather_record_values (metric,numeric_value,observed_at,local_date,updated_at) SELECT ?,?,?,?,? WHERE ${fenceClause2()}`).bind(record.metric, record.numeric_value, record.observed_at, record.local_date, stamp, ...fenceValues2(lease, revision));
}
__name(recordWrite, "recordWrite");
function stateWrite(database, metadata, nextCursor, complete, dirty, target, resetIncrementalDirty, stamp, lease, revision) {
  const clear = complete ? "NULL" : "dirty_from_local_date";
  return database.prepare(`UPDATE weather_rollup_state SET first_observed_at=?,last_observed_at=?,observation_count=?,reconciliation_cursor_local_date=?,reconciliation_target_revision=?,reconciliation_started_at=CASE WHEN reconciliation_started_at IS NULL THEN ? ELSE reconciliation_started_at END,reconciliation_dirty_from_local_date=CASE WHEN ? THEN NULL ELSE reconciliation_dirty_from_local_date END,dirty_from_local_date=${clear},validation_cursor_observed_at=NULL,validation_passed_at=NULL,validation_canonical_revision=NULL,status='repairing',last_reconciled_at=?,updated_at=? WHERE id=1 AND dirty_from_local_date=? AND ${fenceClause2()}`).bind(metadata.first_observed_at, metadata.last_observed_at, metadata.observation_count, complete ? null : nextCursor, complete ? null : target, stamp, complete || resetIncrementalDirty ? 1 : 0, stamp, stamp, dirty, ...fenceValues2(lease, revision));
}
__name(stateWrite, "stateWrite");
async function ownsLease2(database, state3, lease) {
  if (!lease?.token || !Number.isInteger(lease.fence) || state3.backfill_lease_token !== lease.token || Number(state3.backfill_fence) !== lease.fence) return false;
  return Boolean(await database.prepare("SELECT 1 FROM weather_rollup_state WHERE id=1 AND backfill_lease_token=? AND backfill_fence=? AND julianday(backfill_lease_until)>julianday('now')").bind(lease.token, lease.fence).first());
}
__name(ownsLease2, "ownsLease");
async function reconcileRollupBatch(database, { lease, dayBatchSize = RECONCILIATION_DAY_BATCH_SIZE, now = /* @__PURE__ */ new Date() } = {}) {
  const state3 = await database.prepare("SELECT * FROM weather_rollup_state WHERE id=1").first();
  if (!state3) throw new Error("ROLLUP_STATE_MISSING");
  if (!lease) throw new Error("RECONCILIATION_LEASE_REQUIRED");
  if (!state3.rollup_cursor_observed_at) return { processedDays: 0, complete: false, blocked: "initial_backfill_incomplete" };
  if (!state3.dirty_from_local_date) return { processedDays: 0, complete: true, idle: true };
  if (!await ownsLease2(database, state3, lease)) return { processedDays: 0, complete: false, fenced: true };
  const revision = Number(state3.canonical_revision);
  const dirty = state3.dirty_from_local_date;
  const cursor = state3.reconciliation_cursor_local_date || dirty;
  if (state3.reconciliation_cursor_local_date && state3.reconciliation_target_revision !== null && state3.reconciliation_target_revision !== revision) {
    const changedFrom = state3.reconciliation_dirty_from_local_date || dirty;
    const safeCursor = changedFrom < cursor ? changedFrom : cursor;
    const rebase = await database.batch([database.prepare(`UPDATE weather_rollup_state SET reconciliation_cursor_local_date=?, reconciliation_target_revision=NULL, reconciliation_started_at=NULL, validation_cursor_observed_at=NULL, validation_passed_at=NULL, validation_canonical_revision=NULL, updated_at=? WHERE id=1 AND dirty_from_local_date=? AND ${fenceClause2()}`).bind(safeCursor, iso5(now), dirty, ...fenceValues2(lease, revision))]);
    if (Number(rebase[0]?.meta?.changes || 0) !== 1) return { processedDays: 0, complete: false, fenced: true };
    return { processedDays: 0, complete: false, rebased: true, cursor: safeCursor, revision };
  }
  const target = state3.reconciliation_target_revision ?? revision;
  const adoptionDirty = state3.reconciliation_target_revision === null ? state3.reconciliation_dirty_from_local_date || dirty : null;
  const safeAdoptionCursor = adoptionDirty && adoptionDirty < cursor ? adoptionDirty : cursor;
  const newest = await database.prepare("SELECT observed_at FROM weather_observations ORDER BY observed_at DESC LIMIT 1").first();
  const lastDate = newest?.observed_at ? localDate2(newest.observed_at) : cursor;
  const processingCursor = safeAdoptionCursor;
  if (!dateAtOrAfter(lastDate, processingCursor)) return { processedDays: 0, complete: false, fenced: true, reason: "invalid_cursor" };
  const dates = [];
  for (let date = processingCursor; date <= lastDate && dates.length < dayBatchSize; date = nextLocalDate(date)) dates.push(date);
  const allDaily = (await database.prepare("SELECT * FROM weather_daily_aggregates ORDER BY local_date ASC").all()).results || [];
  const replacements = [];
  for (const date of dates) {
    const range = artDayUtcRange(date);
    const rows = (await database.prepare("SELECT * FROM weather_observations WHERE observed_at>=? AND observed_at<? ORDER BY observed_at ASC").bind(range.start, range.end).all()).results || [];
    replacements.push(rebuildArtDay(date, rows));
  }
  const replacementByDate = new Map(dates.map((date, index) => [date, replacements[index]]));
  const logicalDays = [...allDaily.filter((day) => !replacementByDate.has(day.local_date)), ...replacements.filter(Boolean)].sort((a, b) => a.local_date.localeCompare(b.local_date));
  const records = deriveGlobalRecordsFromDaily(logicalDays);
  const nextCursor = nextLocalDate(dates.at(-1));
  const complete = nextCursor > lastDate;
  const stamp = iso5(now);
  const metadata = stateMetadata(logicalDays);
  const writes = replacements.filter(Boolean).map((day) => dayWrite(database, day, stamp, lease, revision));
  for (const date of dates.filter((date2) => !replacementByDate.get(date2))) writes.push(database.prepare(`DELETE FROM weather_daily_aggregates WHERE local_date=? AND ${fenceClause2()}`).bind(date, ...fenceValues2(lease, revision)));
  for (const metric of RECORD_METRICS) writes.push(deleteRecord(database, metric, lease, revision));
  for (const record of records.values()) writes.push(recordWrite(database, record, stamp, lease, revision));
  writes.push(stateWrite(database, metadata, nextCursor, complete, dirty, target, state3.reconciliation_target_revision === null, stamp, lease, revision));
  const result = await database.batch(writes);
  const stateResult = result.at(-1);
  if (Number(stateResult?.meta?.changes || 0) !== 1) return { processedDays: 0, complete: false, fenced: true };
  return { processedDays: dates.length, complete, cursor: complete ? null : nextCursor, revision: target };
}
__name(reconcileRollupBatch, "reconcileRollupBatch");

// src/weather-rollup-runner.js
var BACKFILL_LEASE_MS = 12e4;
var leaseModifier = /* @__PURE__ */ __name((duration2) => `+${Math.max(1, Math.ceil(duration2 / 1e3))} seconds`, "leaseModifier");
var currentLease = "julianday(backfill_lease_until) > julianday('now')";
var ownershipSql = /* @__PURE__ */ __name(() => `backfill_lease_token=? AND backfill_fence=? AND ${currentLease} AND canonical_revision=?`, "ownershipSql");
async function readRollupStatus(database) {
  return database.prepare("SELECT id, status, observation_count, rollup_cursor_observed_at, dirty_from_local_date, backfill_lease_until, backfill_lease_token, backfill_fence, canonical_revision, validation_canonical_revision, reconciliation_cursor_local_date, reconciliation_target_revision, reconciliation_started_at, reconciliation_dirty_from_local_date, validation_cursor_observed_at, validation_passed_at, last_reconciled_at, updated_at FROM weather_rollup_state WHERE id=1").first();
}
__name(readRollupStatus, "readRollupStatus");
async function acquireBackfillLease(database, _now = /* @__PURE__ */ new Date(), duration2 = BACKFILL_LEASE_MS, tokenFactory = () => crypto.randomUUID()) {
  const token = tokenFactory();
  const lease = await database.prepare("UPDATE weather_rollup_state SET backfill_lease_token=?, backfill_fence=backfill_fence+1, backfill_lease_until=strftime('%Y-%m-%dT%H:%M:%fZ','now',?) WHERE id=1 AND (backfill_lease_until IS NULL OR julianday(backfill_lease_until) <= julianday('now')) RETURNING backfill_lease_token, backfill_fence, backfill_lease_until").bind(token, leaseModifier(duration2)).first();
  return lease?.backfill_lease_token === token ? { acquired: true, token, fence: Number(lease.backfill_fence), leaseUntil: lease.backfill_lease_until } : { acquired: false };
}
__name(acquireBackfillLease, "acquireBackfillLease");
async function renewBackfillLease(database, lease, duration2 = BACKFILL_LEASE_MS) {
  if (!lease?.token || !Number.isInteger(lease.fence)) return { renewed: false };
  const renewed = await database.prepare("UPDATE weather_rollup_state SET backfill_lease_until=strftime('%Y-%m-%dT%H:%M:%fZ','now',?) WHERE id=1 AND backfill_lease_token=? AND backfill_fence=? AND julianday(backfill_lease_until) > julianday('now') RETURNING backfill_lease_until").bind(leaseModifier(duration2), lease.token, lease.fence).first();
  return renewed ? { renewed: true, ...lease, leaseUntil: renewed.backfill_lease_until } : { renewed: false };
}
__name(renewBackfillLease, "renewBackfillLease");
async function releaseBackfillLease(database, lease) {
  if (!lease?.token || !Number.isInteger(lease.fence)) return false;
  const result = await database.prepare("UPDATE weather_rollup_state SET backfill_lease_until=NULL, backfill_lease_token=NULL WHERE id=1 AND backfill_lease_token=? AND backfill_fence=? AND julianday(backfill_lease_until) > julianday('now')").bind(lease.token, lease.fence).run();
  return result.meta.changes === 1;
}
__name(releaseBackfillLease, "releaseBackfillLease");
async function withLease(database, operation) {
  const lease = await acquireBackfillLease(database);
  if (!lease.acquired) return { ok: false, conflict: true };
  try {
    return await operation(lease);
  } finally {
    await releaseBackfillLease(database, lease);
  }
}
__name(withLease, "withLease");
async function runControlledBackfill(database, { runBatch = backfillBatch } = {}) {
  return withLease(database, async (lease) => {
    const batch = await runBatch(database, { batchSize: ROLLUP_BATCH_SIZE, lease });
    return { ok: !batch.fenced, ...batch, leaseUntil: lease.leaseUntil, fence: lease.fence };
  });
}
__name(runControlledBackfill, "runControlledBackfill");
async function runControlledReconciliation(database, { runBatch = reconcileRollupBatch } = {}) {
  return withLease(database, async (lease) => {
    const batch = await runBatch(database, { lease });
    return { ok: !batch.fenced && !batch.blocked, ...batch, leaseUntil: lease.leaseUntil, fence: lease.fence };
  });
}
__name(runControlledReconciliation, "runControlledReconciliation");
async function newerObservation(database, cursor) {
  if (!cursor) return true;
  return Boolean(await database.prepare("SELECT observed_at FROM weather_observations WHERE observed_at > ? ORDER BY observed_at ASC LIMIT 1").bind(cursor).first());
}
__name(newerObservation, "newerObservation");
async function leaseState(database, lease) {
  const state3 = await readRollupStatus(database);
  return state3?.backfill_lease_token === lease?.token && Number(state3.backfill_fence) === lease?.fence ? state3 : null;
}
__name(leaseState, "leaseState");
async function validateControlledBackfill(database, { validate = validateDatabaseEquivalence, lease } = {}) {
  let state3 = await leaseState(database, lease);
  if (!state3) return { ok: false, conflict: true, reason: "lease_not_owned" };
  if (state3.dirty_from_local_date || state3.reconciliation_cursor_local_date || state3.reconciliation_target_revision !== null) return { ok: false, complete: false, reason: "reconciliation_pending" };
  if (!state3.rollup_cursor_observed_at || await newerObservation(database, state3.rollup_cursor_observed_at)) return { ok: false, complete: false, reason: "frontier_not_stable" };
  const revision = Number(state3.canonical_revision);
  let extension = await renewBackfillLease(database, lease);
  if (!extension.renewed) return { ok: false, conflict: true, reason: "lease_expired" };
  lease = extension;
  const report = await validate(database);
  extension = await renewBackfillLease(database, lease);
  if (!extension.renewed) return { ok: false, conflict: true, reason: "lease_expired" };
  lease = extension;
  state3 = await leaseState(database, lease);
  if (!state3 || Number(state3.canonical_revision) !== revision) return { ok: false, conflict: true, reason: "canonical_revision_changed" };
  const values3 = [lease.token, lease.fence, revision];
  if (!report.ok || await newerObservation(database, state3.rollup_cursor_observed_at)) {
    await database.prepare(`UPDATE weather_rollup_state SET validation_cursor_observed_at=NULL, validation_passed_at=NULL, validation_canonical_revision=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=1 AND rollup_cursor_observed_at=? AND ${ownershipSql()}`).bind(state3.rollup_cursor_observed_at, ...values3).run();
    return { ok: false, complete: true, mismatches: report.mismatches || [] };
  }
  const persisted = await database.prepare(`UPDATE weather_rollup_state SET validation_cursor_observed_at=?, validation_passed_at=CURRENT_TIMESTAMP, validation_canonical_revision=?, updated_at=CURRENT_TIMESTAMP WHERE id=1 AND dirty_from_local_date IS NULL AND reconciliation_cursor_local_date IS NULL AND reconciliation_target_revision IS NULL AND rollup_cursor_observed_at=? AND ${ownershipSql()}`).bind(state3.rollup_cursor_observed_at, revision, state3.rollup_cursor_observed_at, ...values3).run();
  return { ok: persisted.meta.changes === 1, complete: true, cursor: state3.rollup_cursor_observed_at, mismatches: [] };
}
__name(validateControlledBackfill, "validateControlledBackfill");
async function finalizeControlledBackfill(database, { lease } = {}) {
  let extension = await renewBackfillLease(database, lease);
  if (!extension.renewed) return { ok: false, conflict: true, reason: "lease_expired" };
  lease = extension;
  const state3 = await leaseState(database, lease);
  if (!state3) return { ok: false, conflict: true, reason: "lease_not_owned" };
  const result = await database.prepare(`UPDATE weather_rollup_state SET status='ready', updated_at=CURRENT_TIMESTAMP WHERE id=1 AND dirty_from_local_date IS NULL AND reconciliation_cursor_local_date IS NULL AND reconciliation_target_revision IS NULL AND rollup_cursor_observed_at IS NOT NULL AND validation_cursor_observed_at=rollup_cursor_observed_at AND validation_passed_at IS NOT NULL AND validation_canonical_revision=canonical_revision AND NOT EXISTS (SELECT 1 FROM weather_observations WHERE observed_at > weather_rollup_state.rollup_cursor_observed_at) AND ${ownershipSql()}`).bind(lease.token, lease.fence, Number(state3.canonical_revision)).run();
  return { ok: result.meta.changes === 1 };
}
__name(finalizeControlledBackfill, "finalizeControlledBackfill");
async function runControlledValidation(database, options = {}) {
  return withLease(database, (lease) => validateControlledBackfill(database, { ...options, lease }));
}
__name(runControlledValidation, "runControlledValidation");
async function runControlledFinalize(database) {
  return withLease(database, (lease) => finalizeControlledBackfill(database, { lease }));
}
__name(runControlledFinalize, "runControlledFinalize");

// src/weather-rollup-maintenance.js
var ROLLUP_AUTO_INCREMENTAL_FLAG = "ROLLUP_AUTO_INCREMENTAL_ENABLED";
var ROLLUP_AUTO_CERTIFICATION_FLAG = "ROLLUP_AUTO_CERTIFICATION_ENABLED";
function rollupAutomationEnabled(env, flag) {
  return env?.[flag] === "true";
}
__name(rollupAutomationEnabled, "rollupAutomationEnabled");
function defaultRunners() {
  return { backfill: runControlledBackfill, reconcile: runControlledReconciliation, validate: runControlledValidation, finalize: runControlledFinalize };
}
__name(defaultRunners, "defaultRunners");
function unsafe(result) {
  return !result?.ok || result.conflict || !result.complete;
}
__name(unsafe, "unsafe");
async function runIncrementalRollupMaintenance(database, env, runners = defaultRunners()) {
  if (!rollupAutomationEnabled(env, ROLLUP_AUTO_INCREMENTAL_FLAG)) return { enabled: false, skipped: "disabled" };
  const backfill = await runners.backfill(database);
  return { enabled: true, phase: "incremental_backfill", backfill, complete: Boolean(backfill?.ok && backfill.complete) };
}
__name(runIncrementalRollupMaintenance, "runIncrementalRollupMaintenance");
async function runDailyRollupCertification(database, env, runners = defaultRunners()) {
  if (!rollupAutomationEnabled(env, ROLLUP_AUTO_CERTIFICATION_FLAG)) return { enabled: false, skipped: "disabled" };
  const backfill = await runners.backfill(database);
  if (unsafe(backfill)) return { enabled: true, phase: "backfill", backfill, complete: false };
  const reconcile = await runners.reconcile(database);
  if (unsafe(reconcile)) return { enabled: true, phase: "reconcile", backfill, reconcile, complete: false };
  const validation = await runners.validate(database);
  if (unsafe(validation)) return { enabled: true, phase: "validate", backfill, reconcile, validation, complete: false };
  const finalize = await runners.finalize(database);
  return { enabled: true, phase: "finalize", backfill, reconcile, validation, finalize, complete: Boolean(finalize?.ok) };
}
__name(runDailyRollupCertification, "runDailyRollupCertification");

// src/weather-rollup-certification-control.js
var ARGENTINA_TIME_ZONE2 = "America/Argentina/Buenos_Aires";
var ELIGIBLE_HOUR = "00";
var ELIGIBLE_MINUTE = "10";
function localParts3(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: ARGENTINA_TIME_ZONE2,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date).filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
}
__name(localParts3, "localParts");
function decisionContext(scheduledTime, env, captureOutcome, incremental) {
  const parts = localParts3(scheduledTime);
  const scheduled = new Date(scheduledTime);
  return {
    scheduledTimeUtc: Number.isFinite(scheduled.getTime()) ? scheduled.toISOString() : null,
    artDate: parts ? `${parts.year}-${parts.month}-${parts.day}` : null,
    artTime: parts ? `${parts.hour}:${parts.minute}` : null,
    certificationEnabled: rollupAutomationEnabled(env, ROLLUP_AUTO_CERTIFICATION_FLAG),
    eligible: Boolean(parts && parts.hour === ELIGIBLE_HOUR && parts.minute === ELIGIBLE_MINUTE),
    captureInserted: captureOutcome?.inserted ?? null,
    incrementalEnabled: incremental?.enabled ?? null,
    incrementalComplete: incremental?.complete ?? null
  };
}
__name(decisionContext, "decisionContext");
function logDecision(logger, context, reason, claimAttempted = false) {
  logger("[rollup-certification-gate]", JSON.stringify({ event: "rollup_certification_gate", ...context, reason, claimAttempted }));
}
__name(logDecision, "logDecision");
function argentinaLocalDate(value) {
  const parts = localParts3(value);
  return parts ? `${parts.year}-${parts.month}-${parts.day}` : null;
}
__name(argentinaLocalDate, "argentinaLocalDate");
async function claimDailyCertificationAttempt(database, localDate3) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(localDate3 || "")) throw new Error("AUTO_CERTIFICATION_INVALID_LOCAL_DATE");
  const claim = await database.prepare(`UPDATE weather_rollup_state
    SET auto_certification_attempt_local_date=?,
        auto_certification_attempted_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
        auto_certification_last_outcome='claimed',
        updated_at=CURRENT_TIMESTAMP
    WHERE id=1
      AND (auto_certification_attempt_local_date IS NULL OR auto_certification_attempt_local_date < ?)
      AND (backfill_lease_until IS NULL OR julianday(backfill_lease_until) <= julianday('now'))
    RETURNING auto_certification_attempt_local_date, auto_certification_attempted_at, auto_certification_last_outcome`).bind(localDate3, localDate3).first();
  return claim ? { claimed: true, localDate: claim.auto_certification_attempt_local_date, attemptedAt: claim.auto_certification_attempted_at } : { claimed: false, localDate: localDate3 };
}
__name(claimDailyCertificationAttempt, "claimDailyCertificationAttempt");
async function recordDailyCertificationOutcome(database, claim, outcome) {
  if (!claim?.claimed || !["completed", "deferred", "failed"].includes(outcome)) return false;
  const result = await database.prepare(`UPDATE weather_rollup_state
    SET auto_certification_last_outcome=?, updated_at=CURRENT_TIMESTAMP
    WHERE id=1 AND auto_certification_attempt_local_date=? AND auto_certification_attempted_at=?`).bind(outcome, claim.localDate, claim.attemptedAt).run();
  return Number(result.meta?.changes || 0) === 1;
}
__name(recordDailyCertificationOutcome, "recordDailyCertificationOutcome");
var CAPTURE_CHAINED_CERTIFICATION_FLAG = "ROLLUP_AUTO_CAPTURE_CHAINED_CERTIFICATION_ENABLED";
async function runCaptureChainedDailyCertification(database, env, {
  scheduledTime,
  captureOutcome,
  incremental,
  certify = runDailyRollupCertification,
  logger = console.log
} = {}) {
  const context = decisionContext(scheduledTime, env, captureOutcome, incremental);
  if (env?.[CAPTURE_CHAINED_CERTIFICATION_FLAG] !== "true") return { enabled: false, skipped: "capture_chain_disabled" };
  if (env?.ROLLUP_AUTO_CLOSED_CERTIFICATION_ENABLED === "true") return { enabled: false, skipped: "independent_certification_enabled" };
  if (!context.certificationEnabled) {
    if (context.eligible) logDecision(logger, context, "certification_disabled");
    return { enabled: false, skipped: "disabled" };
  }
  if (!context.eligible) return { enabled: true, skipped: "outside_daily_capture_window" };
  const localDate3 = argentinaLocalDate(scheduledTime);
  if (!captureOutcome?.inserted) {
    logDecision(logger, context, "capture_not_inserted");
    return { enabled: true, deferred: "capture_not_inserted", localDate: localDate3 };
  }
  if (!incremental?.enabled || !incremental.complete) {
    logDecision(logger, context, !incremental?.enabled ? "incremental_disabled" : "incremental_incomplete");
    return { enabled: true, deferred: "incremental_incomplete", localDate: localDate3 };
  }
  let claim;
  try {
    claim = await claimDailyCertificationAttempt(database, localDate3);
  } catch (error) {
    logDecision(logger, context, "pre_claim_error", true);
    throw error;
  }
  if (!claim.claimed) {
    logDecision(logger, context, "claim_rejected_lease_or_prior_date", true);
    return { enabled: true, deferred: "already_claimed_or_lease_active", localDate: localDate3 };
  }
  logDecision(logger, context, "claim_acquired", true);
  try {
    const certification = await certify(database, env);
    const outcome = certification?.complete ? "completed" : "deferred";
    const recorded = await recordDailyCertificationOutcome(database, claim, outcome);
    logDecision(logger, context, `certification_${outcome}`, true);
    return { enabled: true, localDate: localDate3, claim, certification, outcome, recorded };
  } catch (error) {
    await recordDailyCertificationOutcome(database, claim, "failed");
    logDecision(logger, context, "certification_failed", true);
    throw error;
  }
}
__name(runCaptureChainedDailyCertification, "runCaptureChainedDailyCertification");

// src/weather-closed-certification.js
var CLOSED_CERTIFICATION_FLAG = "ROLLUP_AUTO_CLOSED_CERTIFICATION_ENABLED";
var CLOSED_CERTIFICATION_CRON = "27 3 * * *";
var CLOSED_CERTIFICATION_DAY_BATCH_SIZE = 3;
var CLOSED_CERTIFICATION_VALIDATION_DAY_BATCH_SIZE = 4;
var CLOSED_CERTIFICATION_PAGE_READ_RESERVATION = 300;
var CLOSED_CERTIFICATION_MAX_RUNS = 31;
var CLOSED_CERTIFICATION_READ_BUDGET = 2e4;
var DAY_COLUMNS2 = ["local_date", "first_observed_at", "last_observed_at", "observation_count", "temperature_count", "temperature_sum", "temperature_min", "temperature_min_at", "temperature_max", "temperature_max_at", "humidity_count", "humidity_sum", "humidity_min", "humidity_min_at", "humidity_max", "humidity_max_at", "pressure_count", "pressure_sum", "pressure_min", "pressure_min_at", "pressure_max", "pressure_max_at", "wind_count", "wind_sum", "wind_max", "wind_max_at", "gust_max", "gust_max_at", "precipitation_total", "precipitation_sample_count", "last_precip_total", "last_precip_observed_at"];
var ART2 = "America/Argentina/Buenos_Aires";
var formatter2 = new Intl.DateTimeFormat("en-GB", { timeZone: ART2, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
var iso6 = /* @__PURE__ */ __name(() => (/* @__PURE__ */ new Date()).toISOString(), "iso");
var nextDate = /* @__PURE__ */ __name((date) => (/* @__PURE__ */ new Date(`${date}T00:00:00.000Z`)).getTime() && new Date(Date.parse(`${date}T00:00:00.000Z`) + 864e5).toISOString().slice(0, 10), "nextDate");
var previousDate = /* @__PURE__ */ __name((date) => new Date(Date.parse(`${date}T00:00:00.000Z`) - 864e5).toISOString().slice(0, 10), "previousDate");
function localParts4(value) {
  return Object.fromEntries(formatter2.formatToParts(new Date(value)).filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
}
__name(localParts4, "localParts");
function closedFrontierLocalDate(scheduledTime) {
  const parts = localParts4(scheduledTime);
  return previousDate(`${parts.year}-${parts.month}-${parts.day}`);
}
__name(closedFrontierLocalDate, "closedFrontierLocalDate");
function utcMidnight(date) {
  const nominal = Date.parse(`${date}T00:00:00.000Z`);
  const offset = /* @__PURE__ */ __name((instant2) => {
    const value = new Intl.DateTimeFormat("en-US", { timeZone: ART2, timeZoneName: "longOffset" }).formatToParts(new Date(instant2)).find((part) => part.type === "timeZoneName")?.value || "";
    const match = /^GMT([+-])(\d\d):(\d\d)$/.exec(value);
    if (!match) throw new Error("ART_TIMEZONE_OFFSET_UNAVAILABLE");
    return (match[1] === "+" ? 1 : -1) * (Number(match[2]) * 60 + Number(match[3])) * 6e4;
  }, "offset");
  let instant = nominal - offset(nominal);
  instant = nominal - offset(instant);
  return new Date(instant).toISOString();
}
__name(utcMidnight, "utcMidnight");
function artDayUtcRange2(date) {
  return { start: utcMidnight(date), end: utcMidnight(nextDate(date)) };
}
__name(artDayUtcRange2, "artDayUtcRange");
function enabled(env) {
  return env?.[CLOSED_CERTIFICATION_FLAG] === "true";
}
__name(enabled, "enabled");
function fence(lease) {
  return "EXISTS (SELECT 1 FROM weather_rollup_state WHERE id=1 AND backfill_lease_token=? AND backfill_fence=? AND julianday(backfill_lease_until)>julianday('now'))";
}
__name(fence, "fence");
function closedFence(lease) {
  return `${fence(lease)} AND EXISTS (SELECT 1 FROM weather_closed_certification_state AS closed WHERE closed.id=1 AND closed.active_relevant_revision=closed.relevant_revision)`;
}
__name(closedFence, "closedFence");
async function state2(database) {
  return database.prepare("SELECT * FROM weather_closed_certification_state WHERE id=1").first();
}
__name(state2, "state");
async function renew(database, lease) {
  const result = await renewBackfillLease(database, lease);
  if (!result.renewed) throw new Error("CLOSED_CERTIFICATION_LEASE_EXPIRED");
  return result;
}
__name(renew, "renew");
function reserveRead(meter, reservation) {
  if (meter.rowsRead + meter.reservedRead + reservation > meter.limit) {
    const error = new Error("CLOSED_CERTIFICATION_READ_BUDGET_PREVENTED");
    error.code = "read_budget_prevented";
    throw error;
  }
  meter.reservedRead += reservation;
}
__name(reserveRead, "reserveRead");
function meterAdd(meter, result, reservation) {
  meter.reservedRead -= reservation;
  const actual = Number(result?.meta?.rows_read || 0);
  meter.rowsRead += actual;
  meter.rowsWritten += Number(result?.meta?.rows_written || 0);
  if (actual > reservation || meter.rowsRead + meter.reservedRead > meter.limit) {
    const error = new Error("CLOSED_CERTIFICATION_READ_BUDGET_EXCEEDED");
    error.code = "read_budget";
    throw error;
  }
}
__name(meterAdd, "meterAdd");
async function all(database, sql, values3, meter, reservation = CLOSED_CERTIFICATION_PAGE_READ_RESERVATION) {
  reserveRead(meter, reservation);
  const result = await database.prepare(sql).bind(...values3).all();
  meterAdd(meter, result, reservation);
  return result.results || [];
}
__name(all, "all");
async function first(database, sql, values3, meter, reservation = 1) {
  reserveRead(meter, reservation);
  const result = await database.prepare(sql).bind(...values3).first();
  meter.reservedRead -= reservation;
  meter.rowsRead += reservation;
  return result;
}
__name(first, "first");
async function digest(day) {
  const serial = DAY_COLUMNS2.map((key) => `${key}:${day[key] ?? ""}`).join("|");
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(serial)));
  return [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
}
__name(digest, "digest");
function sameDay(expected, actual) {
  return DAY_COLUMNS2.every((key) => (expected[key] ?? null) === (actual?.[key] ?? null));
}
__name(sameDay, "sameDay");
async function writeDay(database, day, lease) {
  const stamp = iso6();
  const columns = [...DAY_COLUMNS2, "updated_at"];
  const updates = columns.filter((column) => column !== "local_date").map((column) => `${column}=excluded.${column}`).join(",");
  const sql = `INSERT INTO weather_daily_aggregates (${columns.join(",")}) SELECT ${columns.map(() => "?").join(",")} WHERE ${closedFence(lease)} ON CONFLICT(local_date) DO UPDATE SET ${updates} WHERE ${closedFence(lease)}`;
  return database.prepare(sql).bind(...columns.map((column) => column === "updated_at" ? stamp : day[column]), lease.token, lease.fence, lease.token, lease.fence);
}
__name(writeDay, "writeDay");
async function writeEvidence(database, day, revision, lease) {
  const stamp = iso6();
  const fingerprint = await digest(day);
  return database.prepare(`INSERT INTO weather_closed_certification_day_evidence (local_date,canonical_observation_count,first_observed_at,last_observed_at,aggregate_fingerprint,verified_relevant_revision,verified_at) SELECT ?,?,?,?,?,?,? WHERE ${closedFence(lease)} ON CONFLICT(local_date) DO UPDATE SET canonical_observation_count=excluded.canonical_observation_count,first_observed_at=excluded.first_observed_at,last_observed_at=excluded.last_observed_at,aggregate_fingerprint=excluded.aggregate_fingerprint,verified_relevant_revision=excluded.verified_relevant_revision,verified_at=excluded.verified_at WHERE ${closedFence(lease)}`).bind(day.local_date, day.observation_count, day.first_observed_at, day.last_observed_at, fingerprint, revision, stamp, lease.token, lease.fence, lease.token, lease.fence);
}
__name(writeEvidence, "writeEvidence");
async function beginClosedCertificationRun(database, lease, frontier) {
  const current = await state2(database);
  if (!current) throw new Error("CLOSED_CERTIFICATION_STATE_MISSING");
  if (current.active_frontier_local_date) return { state: current, frontier: current.active_frontier_local_date, resumed: true };
  const firstCanonical = await database.prepare("SELECT observed_at FROM weather_observations ORDER BY observed_at ASC LIMIT 1").first();
  const reconciliationStart = current.dirty_from_local_date || (current.certified_through_local_date ? nextDate(current.certified_through_local_date) : firstCanonical?.observed_at ? localDate2(firstCanonical.observed_at) : null);
  const validationStart = firstCanonical?.observed_at ? localDate2(firstCanonical.observed_at) : null;
  if (!reconciliationStart || !validationStart || reconciliationStart > frontier) return { state: current, frontier, idle: true };
  lease = await renew(database, lease);
  const result = await database.prepare(`UPDATE weather_closed_certification_state SET status='running',active_frontier_local_date=?,active_frontier_end_observed_at=?,active_relevant_revision=relevant_revision,dirty_from_local_date=COALESCE(dirty_from_local_date,?),reconciliation_cursor_local_date=?,validation_frontier_local_date=NULL,validation_cursor_local_date=?,validation_relevant_revision=NULL,validation_passed_at=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=1 AND active_frontier_local_date IS NULL AND ${fence(lease)}`).bind(frontier, utcMidnight(nextDate(frontier)), reconciliationStart, reconciliationStart, validationStart, lease.token, lease.fence).run();
  if (Number(result.meta?.changes || 0) !== 1) return { conflict: true };
  return { state: await state2(database), frontier, started: true };
}
__name(beginClosedCertificationRun, "beginClosedCertificationRun");
async function claimClosedCertificationAttempt(database, lease, localDate3, frontier, { allowSameDay = false } = {}) {
  const current = await state2(database);
  if (current?.active_attempt_id) {
    const attempt2 = await database.prepare("SELECT * FROM weather_closed_certification_attempts WHERE attempt_id=?").bind(current.active_attempt_id).first();
    if (attempt2?.status === "completed" || attempt2?.status === "failed" || attempt2?.status === "exhausted") return { claimed: false, terminal: attempt2.status, attempt: attempt2 };
    if (Number(attempt2?.run_count || 0) >= CLOSED_CERTIFICATION_MAX_RUNS) return { claimed: false, terminal: "run_limit", attempt: attempt2 };
    lease = await renew(database, lease);
    const resumed = await database.prepare(`UPDATE weather_closed_certification_attempts SET status='running',run_count=run_count+1,last_run_at=?,last_run_local_date=? WHERE attempt_id=? AND (last_run_local_date<? OR ?=1) AND status IN ('claimed','running','deferred') AND ${fence(lease)}`).bind(iso6(), localDate3, attempt2.attempt_id, localDate3, allowSameDay ? 1 : 0, lease.token, lease.fence).run();
    return Number(resumed.meta?.changes || 0) === 1 ? { claimed: true, resumed: true, attempt: { ...attempt2, run_count: Number(attempt2.run_count) + 1, last_run_local_date: localDate3 } } : { claimed: false, duplicate: true };
  }
  const attemptId = crypto.randomUUID();
  lease = await renew(database, lease);
  const attempt = await database.prepare(`INSERT INTO weather_closed_certification_attempts (attempt_id,local_date,frontier_local_date,status,run_count,started_at,last_run_at,last_run_local_date) SELECT ?,?,?,'running',1,?,?,? WHERE ${fence(lease)} ON CONFLICT(local_date) DO NOTHING RETURNING *`).bind(attemptId, localDate3, frontier, iso6(), iso6(), localDate3, lease.token, lease.fence).first();
  if (!attempt) return { claimed: false, duplicate: true };
  const linked = await database.prepare(`UPDATE weather_closed_certification_state SET active_attempt_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=1 AND active_attempt_id IS NULL AND ${fence(lease)}`).bind(attemptId, lease.token, lease.fence).run();
  return Number(linked.meta?.changes || 0) === 1 ? { claimed: true, attempt } : { claimed: false, conflict: true };
}
__name(claimClosedCertificationAttempt, "claimClosedCertificationAttempt");
async function rolloverClosedCertificationAttempt(database, lease, attempt) {
  const current = await state2(database);
  if (!current || current.active_attempt_id !== attempt?.attempt_id) return false;
  lease = await renew(database, lease);
  const rolloverId = crypto.randomUUID();
  const writes = [database.prepare(`UPDATE weather_closed_certification_attempts SET status='exhausted',last_phase='run_limit',finished_at=CURRENT_TIMESTAMP WHERE attempt_id=? AND run_count>=? AND ${fence(lease)}`).bind(attempt.attempt_id, CLOSED_CERTIFICATION_MAX_RUNS, lease.token, lease.fence), database.prepare(`INSERT INTO weather_closed_certification_rollovers (rollover_id,previous_attempt_id,frontier_local_date,relevant_revision,reason) SELECT ?,?,?,?,'run_limit' WHERE ${fence(lease)} ON CONFLICT(previous_attempt_id) DO NOTHING`).bind(rolloverId, attempt.attempt_id, attempt.frontier_local_date, Number(current.active_relevant_revision), lease.token, lease.fence), database.prepare(`UPDATE weather_closed_certification_state SET active_attempt_id=NULL,status='deferred',last_outcome='run_limit',updated_at=CURRENT_TIMESTAMP WHERE id=1 AND active_attempt_id=? AND active_relevant_revision=? AND ${fence(lease)}`).bind(attempt.attempt_id, current.active_relevant_revision, lease.token, lease.fence)];
  const result = await database.batch(writes);
  return Number(result[2]?.meta?.changes || 0) === 1;
}
__name(rolloverClosedCertificationAttempt, "rolloverClosedCertificationAttempt");
async function reconcileClosedCertificationBatch(database, lease, meter, limit = CLOSED_CERTIFICATION_DAY_BATCH_SIZE) {
  const current = await state2(database);
  const frontier = current?.active_frontier_local_date;
  const cursor = current?.reconciliation_cursor_local_date;
  if (!frontier || !cursor) return { complete: true, idle: true };
  if (cursor > frontier) return { complete: true, cursor };
  const days = [];
  for (let date = cursor; date <= frontier && days.length < limit; date = nextDate(date)) days.push(date);
  const writes = [];
  for (const date of days) {
    lease = await renew(database, lease);
    const range = artDayUtcRange2(date);
    const rows = await all(database, "SELECT * FROM weather_observations WHERE observed_at>=? AND observed_at<? ORDER BY observed_at ASC LIMIT 251", [range.start, range.end], meter);
    if (!rows.length) return { complete: false, deferred: "day_without_observations", cursor: date };
    if (rows.length === 251) return { complete: false, deferred: "day_page_limit", cursor: date };
    const expected = aggregateRows(rows).get(date);
    writes.push(await writeDay(database, expected, lease));
  }
  lease = await renew(database, lease);
  const next = nextDate(days.at(-1));
  writes.push(database.prepare(`UPDATE weather_closed_certification_state SET reconciliation_cursor_local_date=?,updated_at=CURRENT_TIMESTAMP WHERE id=1 AND active_frontier_local_date=? AND active_relevant_revision=relevant_revision AND ${fence(lease)}`).bind(next, frontier, lease.token, lease.fence));
  const result = await database.batch(writes);
  if (Number(result.at(-1)?.meta?.changes || 0) !== 1) return { complete: false, conflict: true };
  return { complete: next > frontier, processedDays: days.length, cursor: next };
}
__name(reconcileClosedCertificationBatch, "reconcileClosedCertificationBatch");
async function validateClosedCertificationFrontier(database, lease, meter, limit = CLOSED_CERTIFICATION_VALIDATION_DAY_BATCH_SIZE) {
  const current = await state2(database);
  const frontier = current?.active_frontier_local_date;
  const cursor = current?.validation_cursor_local_date;
  if (!frontier || !cursor || !current?.reconciliation_cursor_local_date || current.reconciliation_cursor_local_date <= frontier) return { ok: false, complete: false, reason: "reconciliation_pending" };
  if (cursor > frontier) return { ok: true, complete: true, frontier, revision: Number(current.active_relevant_revision) };
  const firstCanonical = await first(database, "SELECT observed_at FROM weather_observations ORDER BY observed_at ASC LIMIT 1", [], meter);
  const firstDate = firstCanonical?.observed_at ? localDate2(firstCanonical.observed_at) : null;
  if (!firstDate) return { ok: false, complete: false, reason: "missing_start" };
  const dates = [];
  for (let date = cursor; date <= frontier && dates.length < limit; date = nextDate(date)) dates.push(date);
  const expectedDays = [];
  const expectedRows = [];
  for (const date of dates) {
    lease = await renew(database, lease);
    const range = artDayUtcRange2(date);
    const rows = await all(database, "SELECT * FROM weather_observations WHERE observed_at>=? AND observed_at<? ORDER BY observed_at ASC LIMIT 251", [range.start, range.end], meter);
    if (!rows.length || rows.length === 251) return { ok: false, complete: false, reason: "incomplete_day", date };
    const expected = aggregateRows(rows).get(date);
    const actual = await first(database, "SELECT * FROM weather_daily_aggregates WHERE local_date=?", [date], meter);
    if (!sameDay(expected, actual)) return { ok: false, complete: true, reason: "daily_mismatch", date };
    expectedDays.push(expected);
    expectedRows.push(...rows);
  }
  lease = await renew(database, lease);
  const revision = Number(current.active_relevant_revision);
  const existingRows = await all(database, "SELECT metric,numeric_value,observed_at,local_date FROM weather_closed_certification_record_evidence", [], meter, 16);
  const existing = new Map(existingRows.map((row) => [row.metric, row]));
  const records = materializeRecords(expectedRows, new Map(expectedDays.map((day) => [day.local_date, day])), existing);
  const next = nextDate(dates.at(-1));
  const complete = next > frontier;
  const writes = [];
  if (cursor === firstDate) writes.push(database.prepare(`DELETE FROM weather_closed_certification_record_evidence WHERE ${closedFence(lease)}`).bind(lease.token, lease.fence));
  for (const day of expectedDays) writes.push(await writeEvidence(database, day, revision, lease));
  for (const record of records.values()) writes.push(database.prepare(`INSERT INTO weather_closed_certification_record_evidence (metric,numeric_value,observed_at,local_date,certified_through_local_date,certified_relevant_revision,certified_at) SELECT ?,?,?,?,?,?,? WHERE ${closedFence(lease)} ON CONFLICT(metric) DO UPDATE SET numeric_value=excluded.numeric_value,observed_at=excluded.observed_at,local_date=excluded.local_date,certified_through_local_date=excluded.certified_through_local_date,certified_relevant_revision=excluded.certified_relevant_revision,certified_at=excluded.certified_at WHERE ${closedFence(lease)}`).bind(record.metric, record.numeric_value, record.observed_at, record.local_date, frontier, revision, iso6(), lease.token, lease.fence, lease.token, lease.fence));
  writes.push(database.prepare(`UPDATE weather_closed_certification_state SET validation_cursor_local_date=?,validation_frontier_local_date=CASE WHEN ? THEN ? ELSE validation_frontier_local_date END,validation_relevant_revision=CASE WHEN ? THEN ? ELSE validation_relevant_revision END,validation_passed_at=CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE validation_passed_at END,updated_at=CURRENT_TIMESTAMP WHERE id=1 AND active_frontier_local_date=? AND active_relevant_revision=relevant_revision AND ${fence(lease)}`).bind(next, complete ? 1 : 0, frontier, complete ? 1 : 0, revision, complete ? 1 : 0, frontier, lease.token, lease.fence));
  const results = await database.batch(writes);
  return { ok: Number(results.at(-1)?.meta?.changes || 0) === 1, complete, frontier, revision, processedDays: dates.length, cursor: next };
}
__name(validateClosedCertificationFrontier, "validateClosedCertificationFrontier");
async function finalizeClosedCertification(database, lease) {
  lease = await renew(database, lease);
  const result = await database.prepare(`UPDATE weather_closed_certification_state SET status='certified',certified_through_local_date=active_frontier_local_date,active_frontier_local_date=NULL,active_frontier_end_observed_at=NULL,active_attempt_id=NULL,active_relevant_revision=NULL,dirty_from_local_date=NULL,reconciliation_cursor_local_date=NULL,last_outcome='completed',updated_at=CURRENT_TIMESTAMP WHERE id=1 AND active_frontier_local_date IS NOT NULL AND validation_frontier_local_date=active_frontier_local_date AND validation_cursor_local_date>active_frontier_local_date AND validation_relevant_revision=relevant_revision AND active_relevant_revision=relevant_revision AND ${fence(lease)}`).bind(lease.token, lease.fence).run();
  return { ok: Number(result.meta?.changes || 0) === 1 };
}
__name(finalizeClosedCertification, "finalizeClosedCertification");
async function recordClosedCertificationOutcome(database, lease, attempt, outcome, phase) {
  if (!attempt?.attempt_id) return false;
  lease = await renew(database, lease);
  const terminal = outcome === "completed" || outcome === "failed";
  const writes = [database.prepare(`UPDATE weather_closed_certification_attempts SET status=?,last_phase=?,last_run_at=?,finished_at=CASE WHEN ? THEN ? ELSE finished_at END WHERE attempt_id=? AND ${fence(lease)}`).bind(outcome, phase, iso6(), terminal ? 1 : 0, terminal ? iso6() : null, attempt.attempt_id, lease.token, lease.fence)];
  if (outcome === "failed") writes.push(database.prepare(`UPDATE weather_closed_certification_state SET active_attempt_id=NULL,status='deferred',last_outcome='failed',updated_at=CURRENT_TIMESTAMP WHERE id=1 AND active_attempt_id=? AND ${fence(lease)}`).bind(attempt.attempt_id, lease.token, lease.fence));
  writes.push(database.prepare(`UPDATE weather_rollup_state SET auto_certification_attempt_local_date=?,auto_certification_attempted_at=?,auto_certification_last_outcome=? WHERE id=1 AND ${fence(lease)}`).bind(attempt.local_date, iso6(), outcome, lease.token, lease.fence));
  const results = await database.batch(writes);
  return Number(results[0]?.meta?.changes || 0) === 1;
}
__name(recordClosedCertificationOutcome, "recordClosedCertificationOutcome");
async function runIndependentClosedCertification(database, env, { scheduledTime = Date.now(), logger = console.log, allowSameDay = false, lease: suppliedLease = null, releaseLease = true } = {}) {
  if (!enabled(env)) {
    if (suppliedLease?.acquired) await releaseBackfillLease(database, suppliedLease);
    return { enabled: false, skipped: "disabled" };
  }
  const meter = { rowsRead: 0, reservedRead: 0, rowsWritten: 0, limit: CLOSED_CERTIFICATION_READ_BUDGET };
  const local = localParts4(scheduledTime);
  const localDate3 = `${local.year}-${local.month}-${local.day}`;
  const selected = closedFrontierLocalDate(scheduledTime);
  logger("[rollup-certification]", JSON.stringify({ event: "cron_received", localDate: localDate3, frontier: selected }));
  let lease = suppliedLease || await acquireBackfillLease(database);
  if (!lease.acquired) {
    logger("[rollup-certification]", JSON.stringify({ event: "lease_busy", localDate: localDate3 }));
    return { enabled: true, deferred: "lease_busy", meter };
  }
  logger("[rollup-certification]", JSON.stringify({ event: "lease_acquired", localDate: localDate3 }));
  let attempt;
  try {
    const begun = await beginClosedCertificationRun(database, lease, selected);
    if (begun.conflict) return { enabled: true, deferred: "state_conflict", meter };
    if (begun.idle) {
      logger("[rollup-certification]", JSON.stringify({ event: "idle", localDate: localDate3 }));
      return { enabled: true, complete: true, idle: true, meter };
    }
    logger("[rollup-certification]", JSON.stringify({ event: "frontier_started", frontier: begun.frontier, resumed: !!begun.resumed }));
    const claim = await claimClosedCertificationAttempt(database, lease, localDate3, begun.frontier, { allowSameDay });
    if (claim.terminal === "run_limit") {
      await rolloverClosedCertificationAttempt(database, lease, claim.attempt);
      return { enabled: true, deferred: "run_limit_rollover", meter };
    }
    if (!claim.claimed) {
      logger("[rollup-certification]", JSON.stringify({ event: "claim_rejected", reason: claim.terminal || "claim_rejected", localDate: localDate3 }));
      return { enabled: true, deferred: claim.terminal || "claim_rejected", meter };
    }
    attempt = claim.attempt;
    logger("[rollup-certification]", JSON.stringify({ event: "claim_acquired", localDate: localDate3, frontier: begun.frontier, resumed: !!claim.resumed }));
    const reconciled = await reconcileClosedCertificationBatch(database, lease, meter);
    if (!reconciled.complete) {
      logger("[rollup-certification]", JSON.stringify({ event: "reconcile_deferred", reason: reconciled.deferred || "reconcile" }));
      await recordClosedCertificationOutcome(database, lease, attempt, "deferred", "reconcile");
      return { enabled: true, deferred: reconciled.deferred || "reconcile", reconciled, meter };
    }
    const validated = await validateClosedCertificationFrontier(database, lease, meter);
    if (!validated.ok || !validated.complete) {
      logger("[rollup-certification]", JSON.stringify({ event: "validation_deferred", reason: validated.reason || "validate" }));
      await recordClosedCertificationOutcome(database, lease, attempt, "deferred", validated.reason || "validate");
      return { enabled: true, deferred: validated.reason || "validate", validated, meter };
    }
    const finalized = await finalizeClosedCertification(database, lease);
    logger("[rollup-certification]", JSON.stringify({ event: finalized.ok ? "finalized" : "finalize_deferred", frontier: begun.frontier }));
    await recordClosedCertificationOutcome(database, lease, attempt, finalized.ok ? "completed" : "deferred", "finalize");
    return { enabled: true, complete: finalized.ok, finalized, meter };
  } catch (error) {
    if (error?.code === "read_budget" || error?.code === "read_budget_prevented") {
      if (attempt) {
        try {
          await recordClosedCertificationOutcome(database, lease, attempt, "deferred", "read_budget");
        } catch {
        }
      }
      logger("[rollup-certification]", JSON.stringify({ event: "read_budget_deferred", rowsRead: meter.rowsRead }));
      return { enabled: true, deferred: "read_budget", meter };
    }
    if (attempt) {
      try {
        await recordClosedCertificationOutcome(database, lease, attempt, "failed", "error");
      } catch {
      }
    }
    logger("[rollup-certification]", JSON.stringify({ event: "error", code: error?.code || "unclassified" }));
    throw error;
  } finally {
    if (releaseLease) await releaseBackfillLease(database, lease);
  }
}
__name(runIndependentClosedCertification, "runIndependentClosedCertification");

// src/weather-closed-certification-extraordinary.js
var EXTRAORDINARY_CERTIFICATION_FLAG = "ROLLUP_EXTRAORDINARY_CERTIFICATION_ENABLED";
var EXTRAORDINARY_DAILY_STEP_LIMIT = 12;
var JOB_ID = "extraordinary-closed-certification";
var TERMINAL = /* @__PURE__ */ new Set(["completed", "deferred", "failed"]);
function artDate(value = Date.now()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(value)).filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
__name(artDate, "artDate");
function validKey(value) {
  return typeof value === "string" && /^[A-Za-z0-9._-]{16,128}$/.test(value);
}
__name(validKey, "validKey");
function ownership(lease) {
  return "EXISTS (SELECT 1 FROM weather_rollup_state WHERE id=1 AND backfill_lease_token=? AND backfill_fence=? AND julianday(backfill_lease_until)>julianday('now'))";
}
__name(ownership, "ownership");
function parseResult(execution) {
  try {
    return execution?.result_json ? JSON.parse(execution.result_json) : null;
  } catch {
    return null;
  }
}
__name(parseResult, "parseResult");
async function terminalize(database, execution, lease, status, result) {
  const update = await database.prepare(`UPDATE weather_closed_certification_executions SET status=?,result_json=?,finished_at=CURRENT_TIMESTAMP WHERE execution_id=? AND owner_token=? AND owner_fence=? AND ${ownership(lease)}`).bind(status, JSON.stringify(result), execution.execution_id, lease.token, lease.fence, lease.token, lease.fence).run();
  if (Number(update.meta?.changes || 0) !== 1) throw new Error("EXTRAORDINARY_EXECUTION_OWNERSHIP_LOST");
}
__name(terminalize, "terminalize");
async function acquireExecutionOwnership(database, execution, lease) {
  return database.prepare(`UPDATE weather_closed_certification_executions SET status='running',owner_token=?,owner_fence=?,owner_lease_until=?,recovery_count=recovery_count+CASE WHEN owner_token IS NULL THEN 0 ELSE 1 END WHERE execution_id=? AND status IN ('claimed','running') AND (owner_token IS NULL OR NOT EXISTS (SELECT 1 FROM weather_rollup_state WHERE id=1 AND backfill_lease_token=weather_closed_certification_executions.owner_token AND backfill_fence=weather_closed_certification_executions.owner_fence AND julianday(backfill_lease_until)>julianday('now'))) AND ${ownership(lease)} RETURNING *`).bind(lease.token, lease.fence, lease.leaseUntil, execution.execution_id, lease.token, lease.fence).first();
}
__name(acquireExecutionOwnership, "acquireExecutionOwnership");
async function reserveQuota(database, execution, localDate3, lease) {
  if (Number(execution.quota_reserved) === 1) {
    const reservation2 = await database.prepare("SELECT execution_id FROM weather_closed_certification_quota_reservations WHERE execution_id=?").bind(execution.execution_id).first();
    if (!reservation2) throw new Error("EXTRAORDINARY_QUOTA_STATE_INVALID");
    return { reserved: true, reused: true };
  }
  const reservation = database.prepare(`INSERT INTO weather_closed_certification_quota_reservations (execution_id,local_date) SELECT ?,? WHERE ${ownership(lease)} AND (SELECT COUNT(*) FROM weather_closed_certification_quota_reservations WHERE local_date=?) < ? ON CONFLICT(execution_id) DO NOTHING`).bind(execution.execution_id, localDate3, lease.token, lease.fence, localDate3, EXTRAORDINARY_DAILY_STEP_LIMIT);
  const quota = database.prepare(`INSERT INTO weather_closed_certification_daily_quota (local_date,used_steps) SELECT ?,(SELECT COUNT(*) FROM weather_closed_certification_quota_reservations WHERE local_date=?) WHERE EXISTS (SELECT 1 FROM weather_closed_certification_quota_reservations WHERE execution_id=?) AND ${ownership(lease)} ON CONFLICT(local_date) DO UPDATE SET used_steps=excluded.used_steps,updated_at=CURRENT_TIMESTAMP`).bind(localDate3, localDate3, execution.execution_id, lease.token, lease.fence);
  const mark = database.prepare(`UPDATE weather_closed_certification_executions SET quota_reserved=1 WHERE execution_id=? AND status='running' AND EXISTS (SELECT 1 FROM weather_closed_certification_quota_reservations WHERE execution_id=?) AND ${ownership(lease)}`).bind(execution.execution_id, execution.execution_id, lease.token, lease.fence);
  const results = await database.batch([reservation, quota, mark]);
  return { reserved: Number(results[2]?.meta?.changes || 0) === 1 };
}
__name(reserveQuota, "reserveQuota");
async function runExtraordinaryClosedCertification(database, env, { idempotencyKey, now = Date.now(), logger = console.log } = {}) {
  if (env?.[EXTRAORDINARY_CERTIFICATION_FLAG] !== "true") return { ok: false, error: "disabled" };
  if (!validKey(idempotencyKey)) return { ok: false, error: "invalid_idempotency_key" };
  let execution = await database.prepare("SELECT * FROM weather_closed_certification_executions WHERE idempotency_key=?").bind(idempotencyKey).first();
  if (execution && TERMINAL.has(execution.status)) return { ok: true, replayed: true, terminal: true, execution, result: parseResult(execution) };
  if (!execution) {
    await database.prepare("INSERT OR IGNORE INTO weather_closed_certification_jobs (job_id,status) VALUES (?,'active')").bind(JOB_ID).run();
    const executionId = crypto.randomUUID();
    try {
      execution = await database.prepare("INSERT INTO weather_closed_certification_executions (execution_id,job_id,idempotency_key,local_date,status) VALUES (?,?,?,?, 'claimed') RETURNING *").bind(executionId, JOB_ID, idempotencyKey, artDate(now)).first();
    } catch {
      execution = await database.prepare("SELECT * FROM weather_closed_certification_executions WHERE idempotency_key=?").bind(idempotencyKey).first();
      if (!execution) throw new Error("EXTRAORDINARY_EXECUTION_CLAIM_FAILED");
      if (TERMINAL.has(execution.status)) return { ok: true, replayed: true, terminal: true, execution, result: parseResult(execution) };
    }
  }
  const lease = await acquireBackfillLease(database);
  if (!lease.acquired) return { ok: true, inProgress: true, executionId: execution.execution_id, status: execution.status };
  try {
    execution = await acquireExecutionOwnership(database, execution, lease);
    if (!execution) return { ok: true, inProgress: true, executionId: execution?.execution_id, status: "owned_elsewhere" };
    const quota = await reserveQuota(database, execution, execution.local_date, lease);
    if (!quota.reserved) {
      const result2 = { ok: false, error: "daily_quota_exhausted", executionId: execution.execution_id };
      await terminalize(database, execution, lease, "deferred", result2);
      return result2;
    }
    const result = await runIndependentClosedCertification(database, { ...env, [CLOSED_CERTIFICATION_FLAG]: "true" }, { scheduledTime: now, allowSameDay: true, logger, lease, releaseLease: false });
    const status = result.complete ? "completed" : result.deferred ? "deferred" : "failed";
    await terminalize(database, execution, lease, status, result);
    return { ok: true, executionId: execution.execution_id, status, result, quota: quota.reused ? "reused" : "reserved" };
  } catch (error) {
    try {
      await terminalize(database, execution, lease, "failed", { error: error instanceof Error ? error.message : "failed" });
    } catch {
    }
    throw error;
  } finally {
    await releaseBackfillLease(database, lease);
  }
}
__name(runExtraordinaryClosedCertification, "runExtraordinaryClosedCertification");

// src/index.js
var ARGENTINA_TIME_ZONE3 = "America/Argentina/Buenos_Aires";
var HISTORY_LIMITS = { hours: [24], days: [7, 30] };
var COMPARE_PERIODS = { "24h": 864e5, "7d": 6048e5, "30d": 2592e6 };
var CSV_HEADER = ["fecha_hora", "temperatura_c", "sensacion_c", "humedad_pct", "presion_hpa", "viento_kmh", "rafaga_kmh", "direccion", "direccion_grados", "precipitacion_mm_h", "precipitacion_total_mm", "punto_rocio_c"];
var DAILY_INTERVAL_MS = 6e5;
var DAILY_VALID_LIMITS = { temperature: [-90, 70], humidity: [0, 100], pressure: [800, 1100], windSpeed: [0, 300], windGust: [0, 400], precipTotal: [0, 2e3] };
var STATISTICS_COVERAGE_GOOD = 90;
var STATISTICS_COVERAGE_PARTIAL = 50;
var CAPTURE_CRON = "*/10 * * * *";
var SOCIAL_CRON = "11 3 * * *";
var SMN_CRON = "5,15,25,35,45,55 * * * *";
var SOCIAL_COOKIE = "meteo_social_session";
var SOCIAL_SESSION_MS = 12 * 60 * 60 * 1e3;
var CURRENT_STALE_MS = 20 * 60 * 1e3;
function badRequest(request, env, message) {
  return jsonResponse(request, env, { ok: false, error: message }, 400);
}
__name(badRequest, "badRequest");
function dateParts(value) {
  return Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: ARGENTINA_TIME_ZONE3, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(value).filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
}
__name(dateParts, "dateParts");
function argentinaDate2(now = /* @__PURE__ */ new Date()) {
  const parts = dateParts(now);
  return `${parts.year}-${parts.month}-${parts.day}`;
}
__name(argentinaDate2, "argentinaDate");
function parsedDate(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const probe = new Date(Date.UTC(year, month - 1, day));
  return probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day ? { year, month, day } : null;
}
__name(parsedDate, "parsedDate");
function localMidnightToUtc(date) {
  const parsed = parsedDate(date);
  if (!parsed) return null;
  const candidate = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day));
  const local = dateParts(candidate);
  const localAsUtc = Date.UTC(Number(local.year), Number(local.month) - 1, Number(local.day), Number(local.hour), Number(local.minute));
  return new Date(candidate.getTime() - (localAsUtc - candidate.getTime())).toISOString();
}
__name(localMidnightToUtc, "localMidnightToUtc");
function nextDate2(date) {
  const parsed = parsedDate(date);
  return new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + 1)).toISOString().slice(0, 10);
}
__name(nextDate2, "nextDate");
function previousDate2(date) {
  const parsed = parsedDate(date);
  return new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day - 1)).toISOString().slice(0, 10);
}
__name(previousDate2, "previousDate");
function argentinaDateToUtcRange(date) {
  return { start: localMidnightToUtc(date), end: localMidnightToUtc(nextDate2(date)) };
}
__name(argentinaDateToUtcRange, "argentinaDateToUtcRange");
function formatArgentinaDateTime(timestamp4) {
  const parts = dateParts(new Date(timestamp4));
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;
}
__name(formatArgentinaDateTime, "formatArgentinaDateTime");
function isValidArgentinaDate(date) {
  return parsedDate(date) !== null;
}
__name(isValidArgentinaDate, "isValidArgentinaDate");
function validPastDate(date) {
  return isValidArgentinaDate(date) && date <= argentinaDate2();
}
__name(validPastDate, "validPastDate");
function dayRange(date) {
  return argentinaDateToUtcRange(date);
}
__name(dayRange, "dayRange");
function parseHistoryRange(url) {
  const hours = url.searchParams.get("hours");
  const days = url.searchParams.get("days");
  if (hours && days || !hours && !days) return null;
  if (hours && HISTORY_LIMITS.hours.includes(Number(hours))) return { kind: "hours", value: Number(hours) };
  if (days && HISTORY_LIMITS.days.includes(Number(days))) return { kind: "days", value: Number(days) };
  return null;
}
__name(parseHistoryRange, "parseHistoryRange");
function rainTotal(rows) {
  let total = 0;
  let previous = null;
  rows.forEach((row) => {
    if (!Number.isFinite(row.precip_total)) return;
    if (previous !== null) total += row.precip_total >= previous ? row.precip_total - previous : row.precip_total;
    previous = row.precip_total;
  });
  return previous === null ? null : total;
}
__name(rainTotal, "rainTotal");
function validDailyValue(value, key) {
  const [minimum, maximum] = DAILY_VALID_LIMITS[key];
  return Number.isFinite(value) && value >= minimum && value <= maximum;
}
__name(validDailyValue, "validDailyValue");
function dailyPrecipitationTotal(rows) {
  let total = 0;
  let previous = null;
  let available = false;
  rows.forEach((row) => {
    if (!validDailyValue(row.precip_total, "precipTotal")) return;
    available = true;
    if (previous === null) total += row.precip_total;
    else total += row.precip_total >= previous ? row.precip_total - previous : row.precip_total;
    previous = row.precip_total;
  });
  return available ? total : null;
}
__name(dailyPrecipitationTotal, "dailyPrecipitationTotal");
function rangeFromPeriod(period) {
  const duration2 = COMPARE_PERIODS[period];
  return duration2 ? { start: new Date(Date.now() - duration2).toISOString(), end: (/* @__PURE__ */ new Date()).toISOString(), duration: duration2 } : null;
}
__name(rangeFromPeriod, "rangeFromPeriod");
function csvValue(value) {
  return value === null || value === void 0 ? "" : String(value).replaceAll('"', '""');
}
__name(csvValue, "csvValue");
function privateResponse(body, status = 200, headers = new Headers()) {
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(body), { status, headers });
}
__name(privateResponse, "privateResponse");
function base64url(value) {
  return btoa(String.fromCharCode(...new Uint8Array(value))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
__name(base64url, "base64url");
function fromBase64url(value) {
  const base = value.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - value.length % 4) % 4);
  return Uint8Array.from(atob(base), (character) => character.charCodeAt(0));
}
__name(fromBase64url, "fromBase64url");
async function hmac(secret, text) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return base64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text)));
}
__name(hmac, "hmac");
async function constantEquals(left, right) {
  const a = new TextEncoder().encode(left || "");
  const b = new TextEncoder().encode(right || "");
  let difference = a.length ^ b.length;
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) difference |= (a[index] || 0) ^ (b[index] || 0);
  return difference === 0;
}
__name(constantEquals, "constantEquals");
function cookieValue(request, name) {
  return (request.headers.get("Cookie") || "").split(";").map((item) => item.trim()).find((item) => item.startsWith(`${name}=`))?.slice(name.length + 1) || null;
}
__name(cookieValue, "cookieValue");
async function socialSession(request, env) {
  const token = cookieValue(request, SOCIAL_COOKIE);
  if (!token || !env.SOCIAL_SESSION_SECRET) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature || !await constantEquals(signature, await hmac(env.SOCIAL_SESSION_SECRET, payload))) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(fromBase64url(payload)));
    return data.exp > Date.now() ? data : null;
  } catch {
    return null;
  }
}
__name(socialSession, "socialSession");
async function requireSocialSession(request, env, mutation = false) {
  const session = await socialSession(request, env);
  if (!session || mutation && request.headers.get("X-CSRF-Token") !== session.csrf) return null;
  return session;
}
__name(requireSocialSession, "requireSocialSession");
function socialCookie(value, maxAge = SOCIAL_SESSION_MS / 1e3) {
  return `${SOCIAL_COOKIE}=${value}; HttpOnly; Secure; SameSite=Strict; Path=/api/admin; Max-Age=${maxAge}`;
}
__name(socialCookie, "socialCookie");
async function loginAllowed(request, env) {
  const raw = request.headers.get("CF-Connecting-IP") || "unknown";
  const key = await hmac(env.SOCIAL_SESSION_SECRET || "", raw);
  const row = await env.HISTORY_DB.prepare("SELECT * FROM social_login_limits WHERE client_hash = ?").bind(key).first();
  return { key, allowed: !row || !row.locked_until || row.locked_until <= Date.now() };
}
__name(loginAllowed, "loginAllowed");
async function loginFailure(database, key) {
  const now = Date.now();
  const row = await database.prepare("SELECT * FROM social_login_limits WHERE client_hash = ?").bind(key).first();
  const attempts = !row || now - row.window_started_at > 9e5 ? 1 : row.attempts + 1;
  const locked = attempts >= 5 ? now + 9e5 : null;
  await database.prepare("INSERT INTO social_login_limits (client_hash, attempts, window_started_at, locked_until) VALUES (?, ?, ?, ?) ON CONFLICT(client_hash) DO UPDATE SET attempts=excluded.attempts, window_started_at=excluded.window_started_at, locked_until=excluded.locked_until").bind(key, attempts, !row || now - (row.window_started_at || 0) > 9e5 ? now : row.window_started_at, locked).run();
}
__name(loginFailure, "loginFailure");
async function socialLogin(request, env) {
  if (!env.SOCIAL_PANEL_PASSWORD || !env.SOCIAL_SESSION_SECRET) return privateResponse({ ok: false, error: "Panel no configurado." }, 503);
  const attempt = await loginAllowed(request, env);
  if (!attempt.allowed) return privateResponse({ ok: false, error: "Acceso temporalmente bloqueado." }, 429);
  let body;
  try {
    body = await request.json();
  } catch {
    return privateResponse({ ok: false, error: "Credenciales inv\xE1lidas." }, 400);
  }
  if (!await constantEquals(String(body.password || ""), env.SOCIAL_PANEL_PASSWORD)) {
    await loginFailure(env.HISTORY_DB, attempt.key);
    return privateResponse({ ok: false, error: "Credenciales inv\xE1lidas." }, 401);
  }
  await env.HISTORY_DB.prepare("DELETE FROM social_login_limits WHERE client_hash = ?").bind(attempt.key).run();
  const csrf = crypto.randomUUID();
  const payload = base64url(new TextEncoder().encode(JSON.stringify({ exp: Date.now() + SOCIAL_SESSION_MS, csrf })));
  const headers = new Headers({ "Set-Cookie": socialCookie(`${payload}.${await hmac(env.SOCIAL_SESSION_SECRET, payload)}`) });
  return privateResponse({ ok: true, csrf }, 200, headers);
}
__name(socialLogin, "socialLogin");
function socialRow(row) {
  return serializeSocialForecast(row);
}
__name(socialRow, "socialRow");
async function socialToday(request, env) {
  if (!await requireSocialSession(request, env)) return privateResponse({ ok: false, error: "No autorizado." }, 401);
  const row = await env.HISTORY_DB.prepare("SELECT * FROM social_forecasts WHERE forecast_date = ?").bind(argentinaDate()).first();
  return privateResponse({ ok: true, data: socialRow(row) });
}
__name(socialToday, "socialToday");
async function socialSessionInfo(request, env) {
  const session = await requireSocialSession(request, env);
  return session ? privateResponse({ ok: true, csrf: session.csrf }) : privateResponse({ ok: false, error: "No autorizado." }, 401);
}
__name(socialSessionInfo, "socialSessionInfo");
async function socialHistory(request, env) {
  if (!await requireSocialSession(request, env)) return privateResponse({ ok: false, error: "No autorizado." }, 401);
  const rows = await env.HISTORY_DB.prepare("SELECT * FROM social_forecasts ORDER BY forecast_date DESC LIMIT 30").all();
  return privateResponse({ ok: true, data: rows.results.map(socialRow) });
}
__name(socialHistory, "socialHistory");
async function regenerateSocial(request, env) {
  if (!await requireSocialSession(request, env, true)) return privateResponse({ ok: false, error: "No autorizado." }, 401);
  try {
    return privateResponse({ ok: true, data: socialRow(await saveSocialForecast(env.HISTORY_DB, await buildSocialForecast(env.HISTORY_DB, env), true)) });
  } catch {
    return privateResponse({ ok: false, error: "No fue posible generar el pron\xF3stico con Meteored." }, 503);
  }
}
__name(regenerateSocial, "regenerateSocial");
async function saveSocial(request, env) {
  if (!await requireSocialSession(request, env, true)) return privateResponse({ ok: false, error: "No autorizado." }, 401);
  let body;
  try {
    body = await request.json();
  } catch {
    return privateResponse({ ok: false, error: "Texto inv\xE1lido." }, 400);
  }
  const text = String(body.text || "").trim();
  if (!text || text.length > 3e3) return privateResponse({ ok: false, error: "Texto inv\xE1lido." }, 400);
  const date = argentinaDate();
  const row = await env.HISTORY_DB.prepare("SELECT * FROM social_forecasts WHERE forecast_date = ?").bind(date).first();
  if (!row) return privateResponse({ ok: false, error: "No hay pron\xF3stico para editar." }, 404);
  const parts = [text];
  await env.HISTORY_DB.prepare("UPDATE social_forecasts SET final_text = ?, parts_json = ?, parts_count = 1, status = 'edited', updated_at = ? WHERE forecast_date = ?").bind(text, JSON.stringify(parts), (/* @__PURE__ */ new Date()).toISOString(), date).run();
  return privateResponse({ ok: true, data: socialRow(await env.HISTORY_DB.prepare("SELECT * FROM social_forecasts WHERE forecast_date = ?").bind(date).first()) });
}
__name(saveSocial, "saveSocial");
function parsedMonth(value) {
  const match = /^(\d{4})-(\d{2})$/.exec(value || "");
  if (!match) return null;
  const [year, month] = match.slice(1).map(Number);
  return month >= 1 && month <= 12 ? { year, month } : null;
}
__name(parsedMonth, "parsedMonth");
function parsedYear(value) {
  return /^\d{4}$/.test(value || "") ? Number(value) : null;
}
__name(parsedYear, "parsedYear");
function monthStart(month) {
  const parsed = parsedMonth(month);
  return parsed ? `${String(parsed.year).padStart(4, "0")}-${String(parsed.month).padStart(2, "0")}-01` : null;
}
__name(monthStart, "monthStart");
function nextMonth(month) {
  const parsed = parsedMonth(month);
  return parsed ? new Date(Date.UTC(parsed.year, parsed.month, 1)).toISOString().slice(0, 7) : null;
}
__name(nextMonth, "nextMonth");
function previousMonth(month) {
  const parsed = parsedMonth(month);
  return parsed ? new Date(Date.UTC(parsed.year, parsed.month - 2, 1)).toISOString().slice(0, 7) : null;
}
__name(previousMonth, "previousMonth");
function nextYear(year) {
  return `${Number(year) + 1}`;
}
__name(nextYear, "nextYear");
function rangeForStatistic(period, value, info) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const today = argentinaDate2();
  const currentMonth = today.slice(0, 7);
  const currentYear = today.slice(0, 4);
  if (period === "month") {
    if (!parsedMonth(value) || value > currentMonth) return null;
    const start = localMidnightToUtc(monthStart(value));
    const end = value === currentMonth ? now : localMidnightToUtc(monthStart(nextMonth(value)));
    return { start, end, label: value, partial: value === currentMonth };
  }
  if (period === "year") {
    if (!parsedYear(value) || value > currentYear) return null;
    const start = localMidnightToUtc(`${value}-01-01`);
    const end = value === currentYear ? now : localMidnightToUtc(`${nextYear(value)}-01-01`);
    return { start, end, label: value, partial: value === currentYear };
  }
  if (period === "all" && info && info.first_observation && info.last_observation) return { start: info.first_observation, end: new Date(Date.parse(info.last_observation) + 1e3).toISOString(), label: "all", partial: true };
  return null;
}
__name(rangeForStatistic, "rangeForStatistic");
function coverageForRange(observations, start, end) {
  const expectedObservations = Math.max(1, Math.ceil((Date.parse(end) - Date.parse(start)) / DAILY_INTERVAL_MS));
  const percentage = Math.min(100, Math.round(observations / expectedObservations * 100));
  return { expectedObservations, percentage, level: percentage >= STATISTICS_COVERAGE_GOOD ? "good" : percentage >= STATISTICS_COVERAGE_PARTIAL ? "partial" : "insufficient" };
}
__name(coverageForRange, "coverageForRange");
async function captureWeatherObservation(env) {
  const observation = await fetchWeatherObservation(env);
  const outcome = await insertObservation(env.HISTORY_DB, observation);
  console.log(outcome.inserted ? `Captura almacenada: ${outcome.observedAt}` : `Duplicado ignorado: ${outcome.observedAt}`);
  return outcome;
}
__name(captureWeatherObservation, "captureWeatherObservation");
async function captureAndMonitorEma(env) {
  let captureHealth = "OK";
  let captureError = null;
  let outcome = null;
  try {
    outcome = await captureWeatherObservation(env);
  } catch (error) {
    captureHealth = "ERROR";
    captureError = error;
    console.error("Error de captura programada:", classifyCaptureError(error));
  }
  try {
    await monitorEmaHealth(env.HISTORY_DB, { captureHealth, captureError });
  } catch (error) {
    console.error("Error de monitor EMA:", classifyCaptureError(error));
  }
  return { captureHealth, outcome };
}
__name(captureAndMonitorEma, "captureAndMonitorEma");
async function maintainCaptureRollups(event2, env) {
  const capture = await captureAndMonitorEma(env);
  let incremental;
  try {
    incremental = await runIncrementalRollupMaintenance(env.HISTORY_DB, env);
    logRollupMaintenance(incremental);
  } catch (error) {
    console.error("Error de mantenimiento incremental de rollups:", error instanceof Error ? error.message : "error desconocido");
    return;
  }
  try {
    const certification = await runCaptureChainedDailyCertification(env.HISTORY_DB, env, { scheduledTime: event2.scheduledTime, captureOutcome: capture.outcome, incremental });
    if (!certification?.skipped) console.log("[rollup-certification]", JSON.stringify({ localDate: certification.localDate, outcome: certification.outcome, deferred: certification.deferred, phase: certification.certification?.phase }));
  } catch (error) {
    console.error("Error de certificaci\xF3n diaria de rollups:", error instanceof Error ? error.message : "error desconocido");
  }
}
__name(maintainCaptureRollups, "maintainCaptureRollups");
function logRollupMaintenance(result) {
  if (!result?.enabled) return;
  const compact = /* @__PURE__ */ __name((value) => value && { ok: value.ok, complete: value.complete, conflict: value.conflict, processed: value.processed, processedDays: value.processedDays, reason: value.reason }, "compact");
  console.log("[rollup-auto]", JSON.stringify({
    phase: result.phase,
    complete: result.complete,
    backfill: compact(result.backfill),
    reconcile: compact(result.reconcile),
    validation: compact(result.validation),
    finalize: compact(result.finalize)
  }));
}
__name(logRollupMaintenance, "logRollupMaintenance");
async function rawRows(database, start, end) {
  const result = await database.prepare("SELECT * FROM weather_observations WHERE observed_at >= ? AND observed_at < ? ORDER BY observed_at ASC LIMIT 9000").bind(start, end).all();
  return result.results;
}
__name(rawRows, "rawRows");
async function aggregateStats(database, start, end) {
  const summary = await database.prepare(`SELECT COUNT(*) AS observations, AVG(temperature) AS temperature_avg, MIN(temperature) AS temperature_min, MAX(temperature) AS temperature_max,
    AVG(humidity) AS humidity_avg, AVG(pressure) AS pressure_avg, AVG(wind_speed) AS wind_avg, MAX(wind_speed) AS wind_max, MAX(wind_gust) AS wind_gust_max
    FROM weather_observations WHERE observed_at >= ? AND observed_at < ?`).bind(start, end).first();
  if (!summary || !summary.observations) return null;
  const precipitation = rainTotal(await rawRows(database, start, end));
  return { observations: summary.observations, temperatureAvg: summary.temperature_avg, temperatureMin: summary.temperature_min, temperatureMax: summary.temperature_max, humidityAvg: summary.humidity_avg, pressureAvg: summary.pressure_avg, windAvg: summary.wind_avg, windMax: summary.wind_max, windGustMax: summary.wind_gust_max, precipitation };
}
__name(aggregateStats, "aggregateStats");
async function dailyExtreme(database, column, minimum, maximum, order, start, end) {
  return database.prepare(`SELECT ${column} AS value, observed_at FROM weather_observations WHERE observed_at >= ? AND observed_at < ? AND ${column} BETWEEN ? AND ? ORDER BY ${column} ${order}, observed_at ASC LIMIT 1`).bind(start, end, minimum, maximum).first();
}
__name(dailyExtreme, "dailyExtreme");
async function dailySummaryData(database, start, end) {
  const aggregatePromise = database.prepare(`SELECT COUNT(*) AS observations, MIN(observed_at) AS first_observation, MAX(observed_at) AS last_observation,
    MIN(CASE WHEN temperature BETWEEN -90 AND 70 THEN temperature END) AS temperature_min, MAX(CASE WHEN temperature BETWEEN -90 AND 70 THEN temperature END) AS temperature_max,
    MIN(CASE WHEN humidity BETWEEN 0 AND 100 THEN humidity END) AS humidity_min, MAX(CASE WHEN humidity BETWEEN 0 AND 100 THEN humidity END) AS humidity_max,
    MIN(CASE WHEN pressure BETWEEN 800 AND 1100 THEN pressure END) AS pressure_min, MAX(CASE WHEN pressure BETWEEN 800 AND 1100 THEN pressure END) AS pressure_max,
    MAX(CASE WHEN wind_speed BETWEEN 0 AND 300 THEN wind_speed END) AS wind_max,
    MAX(CASE WHEN wind_gust BETWEEN 0 AND 400 THEN wind_gust END) AS gust_max
    FROM weather_observations WHERE observed_at >= ? AND observed_at < ?`).bind(start, end).first();
  const precipitationPromise = database.prepare("SELECT observed_at, precip_total FROM weather_observations WHERE observed_at >= ? AND observed_at < ? AND precip_total IS NOT NULL ORDER BY observed_at ASC LIMIT 300").bind(start, end).all();
  const [aggregate, temperatureMin, temperatureMax, windMax, gustMax, precipitation] = await Promise.all([
    aggregatePromise,
    dailyExtreme(database, "temperature", -90, 70, "ASC", start, end),
    dailyExtreme(database, "temperature", -90, 70, "DESC", start, end),
    dailyExtreme(database, "wind_speed", 0, 300, "DESC", start, end),
    dailyExtreme(database, "wind_gust", 0, 400, "DESC", start, end),
    precipitationPromise
  ]);
  if (!aggregate || !aggregate.observations) return null;
  const expectedObservations = Math.max(1, Math.ceil((Date.parse(end) - Date.parse(start)) / DAILY_INTERVAL_MS));
  const firstGap = aggregate.first_observation ? Date.parse(aggregate.first_observation) - Date.parse(start) : Infinity;
  const lastGap = aggregate.last_observation ? Date.parse(end) - Date.parse(aggregate.last_observation) : Infinity;
  return {
    observations: aggregate.observations,
    firstObservation: aggregate.first_observation,
    lastObservation: aggregate.last_observation,
    coverage: { expectedObservations, percentage: Math.min(100, Math.round(aggregate.observations / expectedObservations * 100)), partial: firstGap > DAILY_INTERVAL_MS * 2 || lastGap > DAILY_INTERVAL_MS * 2 },
    temperature: { min: aggregate.temperature_min, minAt: temperatureMin && temperatureMin.observed_at, max: aggregate.temperature_max, maxAt: temperatureMax && temperatureMax.observed_at },
    humidity: { min: aggregate.humidity_min, max: aggregate.humidity_max },
    pressure: { min: aggregate.pressure_min, max: aggregate.pressure_max },
    wind: { max: aggregate.wind_max, maxAt: windMax && windMax.observed_at },
    gust: { max: aggregate.gust_max, maxAt: gustMax && gustMax.observed_at },
    precipitation: { total: dailyPrecipitationTotal(precipitation.results) }
  };
}
__name(dailySummaryData, "dailySummaryData");
async function statisticRows(database, start, end) {
  const rows = [];
  let cursor = "";
  while (true) {
    const result = await database.prepare("SELECT observed_at, temperature, precip_total FROM weather_observations WHERE observed_at >= ? AND observed_at < ? AND observed_at > ? ORDER BY observed_at ASC LIMIT 5000").bind(start, end, cursor).all();
    rows.push(...result.results);
    if (result.results.length < 5e3) return rows;
    cursor = result.results.at(-1).observed_at;
  }
}
__name(statisticRows, "statisticRows");
function localDateCache() {
  const cache = /* @__PURE__ */ new Map();
  return (timestamp4) => {
    const utcDate = timestamp4.slice(0, 10);
    let entry = cache.get(utcDate);
    if (!entry) {
      const localDate3 = argentinaDate2(/* @__PURE__ */ new Date(`${utcDate}T12:00:00.000Z`));
      entry = { localDate: localDate3, localMidnight: localMidnightToUtc(localDate3) };
      cache.set(utcDate, entry);
    }
    return timestamp4 >= entry.localMidnight ? entry.localDate : previousDate2(entry.localDate);
  };
}
__name(localDateCache, "localDateCache");
function dailyStatistics(rows) {
  const days = /* @__PURE__ */ new Map();
  const localDate3 = localDateCache();
  rows.forEach((row) => {
    const date = localDate3(row.observed_at);
    const day = days.get(date) || { date, temperatures: [], precipitationRows: [], observations: 0 };
    day.observations += 1;
    if (validDailyValue(row.temperature, "temperature")) day.temperatures.push(row.temperature);
    day.precipitationRows.push(row);
    days.set(date, day);
  });
  return [...days.values()].map((day) => {
    const temperatures = day.temperatures;
    return { date: day.date, temperatureMin: temperatures.length ? Math.min(...temperatures) : null, temperatureMax: temperatures.length ? Math.max(...temperatures) : null, temperatureAvg: temperatures.length ? temperatures.reduce((total, value) => total + value, 0) / temperatures.length : null, precipitation: dailyPrecipitationTotal(day.precipitationRows), observations: day.observations };
  });
}
__name(dailyStatistics, "dailyStatistics");
async function statisticData(database, range) {
  const aggregatePromise = database.prepare(`SELECT COUNT(*) AS observations, MIN(observed_at) AS first_observation, MAX(observed_at) AS last_observation,
    AVG(CASE WHEN temperature BETWEEN -90 AND 70 THEN temperature END) AS temperature_avg, MIN(CASE WHEN temperature BETWEEN -90 AND 70 THEN temperature END) AS temperature_min, MAX(CASE WHEN temperature BETWEEN -90 AND 70 THEN temperature END) AS temperature_max,
    AVG(CASE WHEN humidity BETWEEN 0 AND 100 THEN humidity END) AS humidity_avg, MIN(CASE WHEN humidity BETWEEN 0 AND 100 THEN humidity END) AS humidity_min, MAX(CASE WHEN humidity BETWEEN 0 AND 100 THEN humidity END) AS humidity_max,
    AVG(CASE WHEN pressure BETWEEN 800 AND 1100 THEN pressure END) AS pressure_avg, MIN(CASE WHEN pressure BETWEEN 800 AND 1100 THEN pressure END) AS pressure_min, MAX(CASE WHEN pressure BETWEEN 800 AND 1100 THEN pressure END) AS pressure_max,
    MAX(CASE WHEN wind_gust BETWEEN 0 AND 400 THEN wind_gust END) AS gust_max
    FROM weather_observations WHERE observed_at >= ? AND observed_at < ?`).bind(range.start, range.end).first();
  const rowsPromise = statisticRows(database, range.start, range.end);
  const [aggregate, temperatureMin, temperatureMax, gustMax, rows] = await Promise.all([
    aggregatePromise,
    dailyExtreme(database, "temperature", -90, 70, "ASC", range.start, range.end),
    dailyExtreme(database, "temperature", -90, 70, "DESC", range.start, range.end),
    dailyExtreme(database, "wind_gust", 0, 400, "DESC", range.start, range.end),
    rowsPromise
  ]);
  if (!aggregate || !aggregate.observations) return null;
  const daily = dailyStatistics(rows);
  const rainyDays = daily.filter((day) => Number.isFinite(day.precipitation) && day.precipitation > 0);
  const wettestDay = rainyDays.reduce((wettest, day) => !wettest || day.precipitation > wettest.precipitation ? day : wettest, null);
  const precipitation = daily.some((day) => Number.isFinite(day.precipitation)) ? daily.reduce((total, day) => total + (Number.isFinite(day.precipitation) ? day.precipitation : 0), 0) : null;
  return {
    firstObservation: aggregate.first_observation,
    lastObservation: aggregate.last_observation,
    observations: aggregate.observations,
    coverage: coverageForRange(aggregate.observations, range.start, range.end),
    temperature: { min: aggregate.temperature_min, minAt: temperatureMin && temperatureMin.observed_at, max: aggregate.temperature_max, maxAt: temperatureMax && temperatureMax.observed_at, average: aggregate.temperature_avg },
    humidity: { min: aggregate.humidity_min, max: aggregate.humidity_max, average: aggregate.humidity_avg },
    pressure: { min: aggregate.pressure_min, max: aggregate.pressure_max, average: aggregate.pressure_avg },
    gust: { max: aggregate.gust_max, maxAt: gustMax && gustMax.observed_at },
    precipitation: { total: precipitation, rainyDays: rainyDays.length, wettestDay: wettestDay ? { date: wettestDay.date, total: wettestDay.precipitation } : null },
    daily
  };
}
__name(statisticData, "statisticData");
async function statisticsInfo(database) {
  const info = await database.prepare("SELECT MIN(observed_at) AS first_observation, MAX(observed_at) AS last_observation, COUNT(*) AS total_observations FROM weather_observations").first();
  if (!info || !info.total_observations) return null;
  const rows = await statisticRows(database, info.first_observation, new Date(Date.parse(info.last_observation) + 1e3).toISOString());
  const localDate3 = localDateCache();
  const dates = rows.map((row) => localDate3(row.observed_at));
  const months = [...new Set(dates.map((date) => date.slice(0, 7)))].sort();
  const years = [...new Set(dates.map((date) => date.slice(0, 4)))].sort();
  return { firstObservation: info.first_observation, lastObservation: info.last_observation, totalObservations: info.total_observations, months, years };
}
__name(statisticsInfo, "statisticsInfo");
function previousStatisticRange(period, value, current) {
  if (period === "all") return null;
  if (period === "month") {
    const previous2 = previousMonth(value);
    if (!previous2) return null;
    const start2 = localMidnightToUtc(monthStart(previous2));
    const end2 = current.partial ? new Date(Date.parse(start2) + (Date.parse(current.end) - Date.parse(current.start))).toISOString() : localMidnightToUtc(monthStart(nextMonth(previous2)));
    return { start: start2, end: end2, label: previous2, partial: current.partial };
  }
  const previous = `${Number(value) - 1}`;
  const start = localMidnightToUtc(`${previous}-01-01`);
  const end = current.partial ? new Date(Date.parse(start) + (Date.parse(current.end) - Date.parse(current.start))).toISOString() : localMidnightToUtc(`${value}-01-01`);
  return { start, end, label: previous, partial: current.partial };
}
__name(previousStatisticRange, "previousStatisticRange");
async function getStatistics(request, env, url) {
  const period = url.searchParams.get("period");
  const value = url.searchParams.get("value") || "";
  const info = await env.HISTORY_DB.prepare("SELECT MIN(observed_at) AS first_observation, MAX(observed_at) AS last_observation, COUNT(*) AS total_observations FROM weather_observations").first();
  if (!info || !info.total_observations) return jsonResponse(request, env, { ok: true, data: null });
  const range = rangeForStatistic(period, value, info);
  if (!range) return badRequest(request, env, "Per\xEDodo estad\xEDstico inv\xE1lido.");
  const data = await statisticData(env.HISTORY_DB, range);
  const previousRange = previousStatisticRange(period, value, range);
  const previous = previousRange ? await statisticData(env.HISTORY_DB, previousRange) : null;
  const sufficient = Boolean(data && previous && data.coverage.percentage >= STATISTICS_COVERAGE_PARTIAL && previous.coverage.percentage >= STATISTICS_COVERAGE_PARTIAL);
  return jsonResponse(request, env, { ok: true, timezone: ARGENTINA_TIME_ZONE3, period, value: range.label, range, data, comparison: previousRange ? { value: previousRange.label, sameElapsed: range.partial, data: previous, sufficient } : null });
}
__name(getStatistics, "getStatistics");
async function getStatisticsInfo(request, env) {
  return jsonResponse(request, env, { ok: true, timezone: ARGENTINA_TIME_ZONE3, data: await statisticsInfo(env.HISTORY_DB) });
}
__name(getStatisticsInfo, "getStatisticsInfo");
async function getCurrent(request, env) {
  const row = await env.HISTORY_DB.prepare("SELECT * FROM weather_observations ORDER BY observed_at DESC LIMIT 1").first();
  if (!row) return jsonResponse(request, env, { ok: true, updatedAt: (/* @__PURE__ */ new Date()).toISOString(), source: "d1", sourceStatus: "unavailable", observation: null, data: null, message: "No hay observaciones hist\xF3ricas." });
  const observation = serializeObservation(row);
  const observedAt = Date.parse(observation.observedAt || "");
  const fresh = Number.isFinite(observedAt) && Date.now() - observedAt <= CURRENT_STALE_MS;
  return jsonResponse(request, env, { ok: true, updatedAt: (/* @__PURE__ */ new Date()).toISOString(), source: "d1", sourceStatus: fresh ? "available" : "stale", observation, data: observation });
  if (!row) return jsonResponse(request, env, { ok: true, data: null, message: "A\xFAn no hay observaciones hist\xF3ricas." });
  return jsonResponse(request, env, { ok: true, data: serializeObservation(row) });
}
__name(getCurrent, "getCurrent");
async function getForecast(request, env, url) {
  const type = url.pathname.split("/").at(-1);
  try {
    const forecast = await publicForecast(env.HISTORY_DB, type);
    return jsonResponse(request, env, { ok: true, data: forecast.data, cache: forecast.cache, expiracion: Date.now() + 5 * 60 * 1e3 });
  } catch (error) {
    if (error instanceof ForecastAvailabilityError) return jsonResponse(request, env, { ok: false, error: error.message, cache: error.cache || { state: error.state } }, 503);
    return jsonResponse(request, env, { ok: false, error: "Pron\xF3stico no disponible." }, 503);
  }
}
__name(getForecast, "getForecast");
async function getHistory(request, env, url) {
  const date = url.searchParams.get("date");
  if (date !== null) {
    if (!validPastDate(date)) return badRequest(request, env, "La fecha debe ser YYYY-MM-DD y no puede ser futura.");
    const range2 = dayRange(date);
    const rows = await rawRows(env.HISTORY_DB, range2.start, range2.end);
    return jsonResponse(request, env, { ok: true, range: `date:${date}`, timezone: "America/Argentina/Buenos_Aires", aggregated: false, data: rows.map(serializeObservation) });
  }
  const range = parseHistoryRange(url);
  if (!range) return badRequest(request, env, "Us\xE1 exactamente hours=24, days=7, days=30 o date=YYYY-MM-DD.");
  const since = new Date(Date.now() - range.value * (range.kind === "hours" ? 36e5 : 864e5)).toISOString();
  let query;
  if (range.kind === "hours") query = env.HISTORY_DB.prepare("SELECT * FROM weather_observations WHERE observed_at >= ? ORDER BY observed_at ASC LIMIT 300").bind(since);
  else query = env.HISTORY_DB.prepare(`SELECT substr(observed_at, 1, 13) || ':00:00.000Z' AS observed_at, AVG(temperature) AS temperature, AVG(feels_like) AS feels_like, AVG(humidity) AS humidity, AVG(pressure) AS pressure, AVG(wind_speed) AS wind_speed, MAX(wind_gust) AS wind_gust, MAX(precip_rate) AS precip_rate, MAX(precip_total) AS precip_total FROM weather_observations WHERE observed_at >= ? GROUP BY substr(observed_at, 1, 13) ORDER BY observed_at ASC LIMIT 720`).bind(since);
  const result = await query.all();
  return jsonResponse(request, env, { ok: true, range: `${range.kind}:${range.value}`, aggregated: range.kind === "days", data: result.results.map(serializeObservation) });
}
__name(getHistory, "getHistory");
async function getHistoryInfo(request, env) {
  const row = await env.HISTORY_DB.prepare("SELECT MIN(observed_at) AS first_observation, MAX(observed_at) AS last_observation, COUNT(*) AS total_observations FROM weather_observations").first();
  return jsonResponse(request, env, { ok: true, data: row && row.total_observations ? { firstObservation: row.first_observation, lastObservation: row.last_observation, totalObservations: row.total_observations } : null });
}
__name(getHistoryInfo, "getHistoryInfo");
async function getDailyStats(request, env, date) {
  if (!validPastDate(date)) return badRequest(request, env, "La fecha debe ser YYYY-MM-DD y no puede ser futura.");
  const range = dayRange(date);
  const data = await aggregateStats(env.HISTORY_DB, range.start, range.end);
  return jsonResponse(request, env, { ok: true, date, timezone: "America/Argentina/Buenos_Aires", data });
}
__name(getDailyStats, "getDailyStats");
async function getDailySummary(request, env, url) {
  const date = url.searchParams.get("date") || argentinaDate2();
  if (!validPastDate(date)) return badRequest(request, env, "La fecha debe ser YYYY-MM-DD y no puede ser futura.");
  const range = dayRange(date);
  const isCurrentDay = date === argentinaDate2();
  const end = isCurrentDay ? (/* @__PURE__ */ new Date()).toISOString() : range.end;
  const data = await dailySummaryData(env.HISTORY_DB, range.start, end);
  const comparisonDate = previousDate2(date);
  const comparisonRange = dayRange(comparisonDate);
  const elapsed = Date.parse(end) - Date.parse(range.start);
  const comparisonEnd = isCurrentDay ? new Date(Date.parse(comparisonRange.start) + elapsed).toISOString() : comparisonRange.end;
  const comparison = await dailySummaryData(env.HISTORY_DB, comparisonRange.start, comparisonEnd);
  return jsonResponse(request, env, { ok: true, date, timezone: ARGENTINA_TIME_ZONE3, isCurrentDay, data, comparison: comparison ? { date: comparisonDate, sameElapsed: isCurrentDay, data: comparison } : null });
}
__name(getDailySummary, "getDailySummary");
async function getCompare(request, env, url) {
  const period = url.searchParams.get("period");
  const current = rangeFromPeriod(period);
  if (!current) return badRequest(request, env, "El per\xEDodo debe ser 24h, 7d o 30d.");
  const previous = { start: new Date(Date.parse(current.start) - current.duration).toISOString(), end: current.start };
  const [currentData, previousData] = await Promise.all([aggregateStats(env.HISTORY_DB, current.start, current.end), aggregateStats(env.HISTORY_DB, previous.start, previous.end)]);
  return jsonResponse(request, env, { ok: true, period, current: currentData, previous: previousData, sufficient: Boolean(currentData && previousData) });
}
__name(getCompare, "getCompare");
async function recordAt(database, column, order) {
  return database.prepare(`SELECT ${column} AS value, observed_at FROM weather_observations WHERE ${column} IS NOT NULL ORDER BY ${column} ${order}, observed_at ASC LIMIT 1`).first();
}
__name(recordAt, "recordAt");
async function getRecords(request, env) {
  const info = await env.HISTORY_DB.prepare("SELECT MIN(observed_at) AS first_observation, MAX(observed_at) AS last_observation, COUNT(*) AS total_observations FROM weather_observations").first();
  if (!info || !info.total_observations) return jsonResponse(request, env, { ok: true, data: null });
  const [temperatureMax, temperatureMin, gustMax, pressureMax, pressureMin, humidityMax, humidityMin, allData] = await Promise.all([recordAt(env.HISTORY_DB, "temperature", "DESC"), recordAt(env.HISTORY_DB, "temperature", "ASC"), recordAt(env.HISTORY_DB, "wind_gust", "DESC"), recordAt(env.HISTORY_DB, "pressure", "DESC"), recordAt(env.HISTORY_DB, "pressure", "ASC"), recordAt(env.HISTORY_DB, "humidity", "DESC"), recordAt(env.HISTORY_DB, "humidity", "ASC"), statisticData(env.HISTORY_DB, rangeForStatistic("all", "", info))]);
  return jsonResponse(request, env, { ok: true, data: { firstObservation: info.first_observation, lastObservation: info.last_observation, totalObservations: info.total_observations, temperature: { max: temperatureMax && temperatureMax.value, maxAt: temperatureMax && temperatureMax.observed_at, min: temperatureMin && temperatureMin.value, minAt: temperatureMin && temperatureMin.observed_at }, windGust: { max: gustMax && gustMax.value, maxAt: gustMax && gustMax.observed_at }, pressure: { max: pressureMax && pressureMax.value, maxAt: pressureMax && pressureMax.observed_at, min: pressureMin && pressureMin.value, minAt: pressureMin && pressureMin.observed_at }, humidity: { max: humidityMax && humidityMax.value, maxAt: humidityMax && humidityMax.observed_at, min: humidityMin && humidityMin.value, minAt: humidityMin && humidityMin.observed_at }, precipitation: allData && allData.precipitation } });
}
__name(getRecords, "getRecords");
async function exportCsv(request, env, url) {
  const period = url.searchParams.get("period");
  const date = url.searchParams.get("date");
  let range;
  if (date !== null) {
    if (!validPastDate(date)) return badRequest(request, env, "La fecha debe ser YYYY-MM-DD y no puede ser futura.");
    range = dayRange(date);
  } else {
    range = rangeFromPeriod(period);
    if (!range) return badRequest(request, env, "El per\xEDodo debe ser 24h, 7d o 30d.");
  }
  const rows = await rawRows(env.HISTORY_DB, range.start, range.end);
  const csv = `\uFEFF${CSV_HEADER.join(";")}\r
${rows.map((row) => [formatArgentinaDateTime(row.observed_at), row.temperature, row.feels_like, row.humidity, row.pressure, row.wind_speed, row.wind_gust, row.wind_direction, row.wind_direction_degrees, row.precip_rate, row.precip_total, row.dew_point].map(csvValue).join(";")).join("\r\n")}\r
`;
  const headers = corsHeaders(request, env);
  headers.set("Content-Type", "text/csv; charset=utf-8");
  headers.set("Content-Disposition", `attachment; filename="meteo-ituzaingo-${date || period}.csv"`);
  headers.set("Cache-Control", "no-store");
  return new Response(csv, { headers });
}
__name(exportCsv, "exportCsv");
function socialPanel() {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Panel privado | Meteo Ituzaing\xF3</title><style>body{margin:0;background:#eef5f8;color:#17364f;font:16px Arial,sans-serif}main{max-width:720px;margin:24px auto;padding:20px}section{background:#fff;border:1px solid #d8e5ed;border-radius:16px;padding:20px;margin-bottom:16px}input,textarea,button{box-sizing:border-box;width:100%;padding:12px;margin:7px 0;border:1px solid #b8ccd9;border-radius:9px;font:inherit}button{background:#0c5d93;color:#fff;border:0;font-weight:bold;min-height:44px}button.secondary{background:#eef5f8;color:#0c5d93}textarea{min-height:230px;line-height:1.45}small,p{line-height:1.45}#app{display:none}.part{border-top:1px solid #d8e5ed;padding-top:12px;margin-top:12px;white-space:pre-wrap}.status{color:#587181}</style></head><body><main><section id="login"><p>METEO ITUZAING\xD3</p><h1>Panel privado</h1><form id="loginForm"><label>Contrase\xF1a<input id="password" type="password" autocomplete="current-password" required></label><button>Ingresar</button></form><p id="loginStatus" class="status"></p></section><div id="app"><section><p>PRON\xD3STICO PARA REDES</p><h1 id="title">Hoy</h1><p id="meta" class="status"></p><textarea id="text" aria-label="Texto del pron\xF3stico"></textarea><button id="save">Guardar cambios</button><button id="regenerate" class="secondary">Regenerar pron\xF3stico</button><button id="logout" class="secondary">Cerrar sesi\xF3n</button><p id="status" class="status"></p></section><section><h2>Publicaciones</h2><div id="parts"></div></section><section><h2>Historial</h2><div id="history"></div></section></div></main><script src="/admin/redes.js"><\/script></body></html>`;
}
__name(socialPanel, "socialPanel");
function socialScript() {
  return String.raw`(()=>{
  let csrf=''; const $=id=>document.getElementById(id);
  const api=async(path,options={})=>{const response=await fetch(path,{credentials:'same-origin',headers:{'Content-Type':'application/json',...(options.mutation?{'X-CSRF-Token':csrf}:{})},...options});const body=await response.json();if(!response.ok||!body||!body.ok)throw new Error((body&&body.error)||'No se pudo completar la operación.');return options.raw?body:body.data};
  const copy=async text=>{try{await navigator.clipboard.writeText(text)}catch{const area=document.createElement('textarea');area.value=text;document.body.append(area);area.select();document.execCommand('copy');area.remove()}};
  function show(data){$('app').style.display='block';$('login').style.display='none';if(!data){$('title').textContent='No hay un pronóstico generado para hoy.';$('text').value='';$('parts').textContent='Usá Regenerar pronóstico para intentar crearlo.';return}$('title').textContent='Pronóstico para '+data.date;$('meta').textContent=data.status+' · '+data.source+' · generado '+new Date(data.generatedAt).toLocaleString('es-AR');if(data.status==='incomplete'){$('text').value='';$('parts').textContent='No hay información suficiente para generar un pronóstico copiable.';return}$('text').value=data.finalText||data.originalText||'';$('parts').replaceChildren(...data.parts.map((part,index)=>{const item=document.createElement('div');item.className='part';const content=document.createElement('pre');content.textContent=(index+1)+'/'+data.parts.length+'\n'+part;const button=document.createElement('button');button.className='secondary';button.textContent='Copiar publicación';button.onclick=()=>copy(part);item.append(content,button);return item}))}
  async function load(){show(await api('/api/admin/social-forecast/today'));const history=await api('/api/admin/social-forecast/history');$('history').replaceChildren(...history.map(item=>{const button=document.createElement('button');button.className='secondary';button.textContent=item.date+' — '+item.status+' — '+item.partsCount+' publicación(es)';button.onclick=()=>show(item);return button}))}
  async function restoreSession(){try{const session=await api('/api/admin/session',{raw:true});if(!session.csrf)throw new Error('Sesión sin token de seguridad.');csrf=session.csrf;await load()}catch{$('app').style.display='none';$('login').style.display='block'}}
  $('loginForm').onsubmit=async event=>{event.preventDefault();$('loginStatus').textContent='';try{const result=await api('/api/admin/login',{method:'POST',raw:true,body:JSON.stringify({password:$('password').value})});if(!result.csrf)throw new Error('La sesión se inició pero no se recibió el token de seguridad.');csrf=result.csrf;$('password').value='';await load()}catch(error){$('loginStatus').textContent=error.message||'No se pudo iniciar sesión.'}};
  $('save').onclick=async()=>{try{show(await api('/api/admin/social-forecast',{method:'PUT',mutation:true,body:JSON.stringify({text:$('text').value})}));$('status').textContent='Cambios guardados.'}catch(error){$('status').textContent=error.message}};
  $('regenerate').onclick=async()=>{if(!confirm('Esto reemplazará la edición actual. ¿Continuar?'))return;try{show(await api('/api/admin/social-forecast/regenerate',{method:'POST',mutation:true}));$('status').textContent='Pronóstico regenerado.'}catch(error){$('status').textContent=error.message}};
  $('logout').onclick=async()=>{try{await api('/api/admin/logout',{method:'POST',raw:true})}finally{location.reload()}};
  restoreSession();
})()`;
}
__name(socialScript, "socialScript");
function isAuthorizedCapture(request, env) {
  return Boolean(env.ADMIN_TOKEN) && (request.headers.get("Authorization") || "") === `Bearer ${env.ADMIN_TOKEN}`;
}
__name(isAuthorizedCapture, "isAuthorizedCapture");
async function weatherRollupAdmin(request, env, url) {
  if (!isAuthorizedCapture(request, env)) return jsonResponse(request, env, { ok: false, error: "No autorizado." }, 401);
  const path = url.pathname;
  if (request.method === "GET" && path === "/api/admin/weather-rollups/status") return jsonResponse(request, env, { ok: true, data: await readRollupStatus(env.HISTORY_DB) });
  if (request.method === "POST" && path === "/api/admin/weather-rollups/closed-certification/run") {
    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse(request, env, { ok: false, error: "Payload inv\xE1lido." }, 400);
    }
    if (!body || Object.keys(body).length !== 1 || body.mode !== "extraordinary") return jsonResponse(request, env, { ok: false, error: "Payload inv\xE1lido." }, 400);
    const result = await runExtraordinaryClosedCertification(env.HISTORY_DB, env, { idempotencyKey: request.headers.get("Idempotency-Key") });
    return jsonResponse(request, env, result, result.ok ? 200 : result.error === "daily_quota_exhausted" ? 429 : 400);
  }
  if (request.method === "POST" && path === "/api/admin/weather-rollups/backfill") {
    const result = await runControlledBackfill(env.HISTORY_DB);
    return jsonResponse(request, env, result, result.conflict ? 409 : 200);
  }
  if (request.method === "POST" && path === "/api/admin/weather-rollups/reconcile") {
    const result = await runControlledReconciliation(env.HISTORY_DB);
    return jsonResponse(request, env, result, result.conflict ? 409 : 200);
  }
  if (request.method === "POST" && path === "/api/admin/weather-rollups/validate") return jsonResponse(request, env, await runControlledValidation(env.HISTORY_DB));
  if (request.method === "POST" && path === "/api/admin/weather-rollups/finalize") {
    const result = await runControlledFinalize(env.HISTORY_DB);
    return jsonResponse(request, env, result, result.ok ? 200 : 409);
  }
  return jsonResponse(request, env, { ok: false, error: "Ruta o metodo no permitido." }, 405);
}
__name(weatherRollupAdmin, "weatherRollupAdmin");
function withCors(request, env, response) {
  const headers = new Headers(response.headers);
  corsHeaders(request, env).forEach((value, name) => headers.set(name, value));
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
__name(withCors, "withCors");
async function route(request, env) {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  if (request.method === "GET" && url.pathname === "/admin/redes") return new Response(socialPanel(), { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'self'; style-src 'unsafe-inline'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" } });
  if (request.method === "GET" && url.pathname === "/admin/redes.js") return new Response(socialScript(), { headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
  if (request.method === "POST" && url.pathname === "/api/admin/login") return socialLogin(request, env);
  if (request.method === "POST" && url.pathname === "/api/admin/logout") return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Set-Cookie": socialCookie("", 0) } });
  if (request.method === "GET" && url.pathname === "/api/admin/session") return socialSessionInfo(request, env);
  if (request.method === "GET" && url.pathname === "/api/admin/social-forecast/today") return socialToday(request, env);
  if (request.method === "GET" && url.pathname === "/api/admin/social-forecast/history") return socialHistory(request, env);
  if (request.method === "POST" && url.pathname === "/api/admin/social-forecast/regenerate") return regenerateSocial(request, env);
  if (request.method === "PUT" && url.pathname === "/api/admin/social-forecast") return saveSocial(request, env);
  if (url.pathname.startsWith("/api/admin/weather-rollups/")) return weatherRollupAdmin(request, env, url);
  if (request.method === "GET" && url.pathname === "/api/current") return getCurrent(request, env);
  if (request.method === "GET" && url.pathname === "/api/alerts") {
    try {
      return withCors(request, env, await alertsResponse(env.HISTORY_DB));
    } catch (error) {
      console.error("[alerts] failure", error?.message || String(error));
      return jsonResponse(request, env, { ok: false, alerts: [], error: "temporarily_unavailable" }, 503);
    }
  }
  if (request.method === "GET" && url.pathname === "/api/advisories") return advisoriesResponse(request, env);
  if (request.method === "GET" && ["/api/forecast/hourly", "/api/forecast/daily"].includes(url.pathname)) return getForecast(request, env, url);
  if (request.method === "GET" && url.pathname === "/api/history") return getHistory(request, env, url);
  if (request.method === "GET" && url.pathname === "/api/history/info") return getHistoryInfo(request, env);
  if (request.method === "GET" && url.pathname === "/api/stats/today") return getDailyStats(request, env, argentinaDate2());
  if (request.method === "GET" && url.pathname === "/api/stats/daily") return getDailyStats(request, env, url.searchParams.get("date") || "");
  if (request.method === "GET" && url.pathname === "/api/daily-summary") return getDailySummary(request, env, url);
  if (request.method === "GET" && url.pathname === "/api/statistics/info") return getStatisticsInfo(request, env);
  if (request.method === "GET" && url.pathname === "/api/statistics") return getStatistics(request, env, url);
  if (request.method === "GET" && url.pathname === "/api/compare") return getCompare(request, env, url);
  if (request.method === "GET" && url.pathname === "/api/records") return getRecords(request, env);
  if (request.method === "GET" && url.pathname === "/api/export.csv") return exportCsv(request, env, url);
  if (request.method === "POST" && url.pathname === "/api/admin/capture") {
    if (!isAuthorizedCapture(request, env)) return jsonResponse(request, env, { ok: false, error: "No autorizado." }, 401);
    const outcome = await captureWeatherObservation(env);
    return jsonResponse(request, env, { ok: true, data: outcome }, outcome.inserted ? 201 : 200);
  }
  if (["GET", "POST"].includes(request.method)) return jsonResponse(request, env, { ok: false, error: "Ruta no encontrada." }, 404);
  return jsonResponse(request, env, { ok: false, error: "M\xE9todo no permitido." }, 405);
}
__name(route, "route");
var index_default = {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (error) {
      console.error("Error de API hist\xF3rica:", error instanceof Error ? error.message : "error desconocido");
      return jsonResponse(request, env, { ok: false, error: "No fue posible procesar la solicitud." }, 500);
    }
  },
  async scheduled(event2, env, ctx) {
    if (event2.cron === CAPTURE_CRON) {
      ctx.waitUntil(maintainCaptureRollups(event2, env));
      ctx.waitUntil(maintainForecastCache(env.HISTORY_DB, env).catch((error) => console.error("Error de mantenimiento Meteored:", error instanceof Error ? error.message : "error desconocido")));
      return;
    }
    if (event2.cron === CLOSED_CERTIFICATION_CRON) {
      ctx.waitUntil(runIndependentClosedCertification(env.HISTORY_DB, env, { scheduledTime: event2.scheduledTime }).catch((error) => console.error("Error de certificaci\xF3n cerrada:", error instanceof Error ? error.message : "error desconocido")));
      return;
    }
    if (event2.cron === SMN_CRON) {
      ctx.waitUntil(ingestSmnAlerts(env).catch((error) => console.error("Error de ingesta SMN:", error instanceof Error ? error.message : "error desconocido")));
      return;
    }
    if (event2.cron === SOCIAL_CRON) {
      ctx.waitUntil(buildSocialForecast(env.HISTORY_DB, env).then((forecast) => saveSocialForecast(env.HISTORY_DB, forecast)).catch((error) => console.error("Error de pron\xF3stico social:", error instanceof Error ? error.message : "error desconocido")));
      return;
    }
    console.error("Cron no reconocido");
  }
};
export {
  captureWeatherObservation,
  index_default as default,
  alertsResponse,
  ingestSmnAlerts,
  classifyCaptureError,
  monitorEmaHealth
};
//# sourceMappingURL=index.js.map
