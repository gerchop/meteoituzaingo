const CURRENT_URL = "https://meteoituzaingo-history.meteoituzaingo.workers.dev/api/current";
const GEOCOORDENADAS = "-34.655,-58.667";
const METEORED_CACHE_PREFIX = "meteoituzaingo.meteored.v1.";
const HistoryApi = window.MeteoHistoryApi;
const SMN_ALERTS_URL = "https://meteoituzaingo-history.meteoituzaingo.workers.dev/api/alerts";
const ADVISORIES_URL = "https://meteoituzaingo-history.meteoituzaingo.workers.dev/api/advisories";
const DateTime = window.MeteoDateTime;
let hourlyForecastData = null;
let hourlyForecastTimer = null;
const DIRECCIONES = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSO", "SO", "OSO", "O", "ONO", "NO", "NNO"];
const CONFIG = {
  observacionesMs: 300000,
  radarMs: 600000,
  resumenDiarioMs: 600000,
  sateliteMs: 1800000,
  cuadroSateliteMs: 500,
  historialMaximo: 96,
  historialDuracionMs: 86400000,
  tendenciaMinutos: [60, 30],
  tendenciaToleranciaMs: 900000,
  temperaturaEstable: 0.3,
  presionEstable: 0.5,
  vientoEstable: 3,
  vientoFuerte: 35,
  rafagaFuerte: 45,
  temperaturaAlta: 35,
  temperaturaBaja: 2,
  humedadElevada: 90,
  lluviaDebilMax: 2.5,
  lluviaModeradaMax: 7.6,
  lluviaFuerte: 7.6,
  presionDescensoDestacado: -2
};
const LOCAL_HISTORY_KEY = "meteoituzaingo.observaciones.local.v1";
const radarProvider = { nombre: "ClimaSurGBA", url: "https://climasurgba.com.ar/radar/ezeiza0.png", intervalo: CONFIG.radarMs };
const CONAE_ANIMATION_URL = "https://catalogos4.conae.gov.ar/goesr_l2/animaciones/recuperarListaImagenes.aspx";
const CONAE_BASE_URL = "https://catalogos4.conae.gov.ar/goesr_l2/animaciones/";
const CONAE_PRODUCTS = { ArgIrol: "Infrarrojo de onda larga", ArgVisb2: "Visible Banda 2", ArgRgbmn: "RGB Microfísica nocturna", ArgVanm: "Niveles medios de vapor de agua" };
const METEORED_SIMBOLOS = {
  1: ["Despejado", "fa-sun"], 2: ["Nubes altas", "fa-cloud-sun"], 3: ["Nubes y claros", "fa-cloud-sun"], 4: ["Parcialmente nublado", "fa-cloud-sun"], 5: ["Cubierto", "fa-cloud"],
  6: ["Calima", "fa-smog"], 7: ["Calima", "fa-smog"], 8: ["Neblina", "fa-smog"], 9: ["Niebla", "fa-smog"], 10: ["Tormenta seca", "fa-cloud-bolt"], 11: ["Tormenta seca", "fa-cloud-bolt"],
  12: ["Lluvia débil", "fa-cloud-rain"], 13: ["Lluvia débil", "fa-cloud-rain"], 14: ["Lluvia", "fa-cloud-showers-heavy"], 15: ["Lluvia", "fa-cloud-showers-heavy"], 16: ["Lluvia", "fa-cloud-rain"], 17: ["Lluvia", "fa-cloud-rain"],
  18: ["Lluvia engelante", "fa-cloud-rain"], 19: ["Lluvia engelante", "fa-cloud-rain"], 20: ["Aguanieve", "fa-cloud-rain"], 21: ["Aguanieve", "fa-cloud-rain"], 22: ["Aguanieve", "fa-cloud-rain"], 23: ["Aguanieve", "fa-cloud-rain"],
  24: ["Nieve", "fa-snowflake"], 25: ["Nieve", "fa-snowflake"], 26: ["Nieve", "fa-snowflake"], 27: ["Nieve", "fa-snowflake"], 28: ["Lluvia fuerte", "fa-cloud-showers-heavy"], 29: ["Lluvia fuerte", "fa-cloud-showers-heavy"],
  30: ["Lluvia y nieve", "fa-cloud-rain"], 31: ["Lluvia y nieve", "fa-cloud-rain"], 32: ["Nevada intensa", "fa-snowflake"], 33: ["Nevada intensa", "fa-snowflake"], 34: ["Tormentas", "fa-cloud-bolt"], 35: ["Tormentas", "fa-cloud-bolt"],
  36: ["Granizo", "fa-cloud-bolt"], 37: ["Granizo", "fa-cloud-bolt"], 38: ["Tormentas con granizo", "fa-cloud-bolt"], 39: ["Tormentas con granizo", "fa-cloud-bolt"], 40: ["Tormenta de arena", "fa-wind"], 41: ["Ventisca", "fa-wind"]
};
let satelite = { imagenes: [], indice: 0, framesReady: false, userRequestedPlayback: false, autoplayHabilitado: true, temporizador: null, actualizador: null, visible: false, paginaVisible: document.visibilityState !== "hidden", reducedMotion: false, initialized: false };
let graficoHistorico;
let chartJsPromise = null;
let radarInitialized = false;
const activeNoticeState = { smn: false, local: false };

function direccion(grados) { return Number.isFinite(grados) ? DIRECCIONES[Math.round(grados / 22.5) % 16] : "--"; }
function valor(id, contenido) { document.getElementById(id).textContent = contenido; }
function grados(numero) { return Number.isFinite(numero) ? `${Math.round(numero)}°` : "--"; }
function textoPorDefecto(numero, sufijo) { return numero === null || numero === undefined ? `--${sufijo}` : `${numero}${sufijo}`; }
function numeroValido(numero) { return Number.isFinite(numero); }
function humedadValida(humedad) { return Number.isFinite(humedad) && humedad >= 0 && humedad <= 100; }
function vientoValido(viento) { return Number.isFinite(viento) && viento >= 0; }
function formatoAlerta(fecha) { return fecha ? new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeStyle: "short", hour12: false, timeZone: "America/Argentina/Buenos_Aires" }).format(new Date(fecha)) : "No informado"; }
function etiquetaSeveridadCap(severity) { return ({ Extreme: "Extrema", Severe: "Severa", Moderate: "Moderada", Minor: "Menor", Unknown: "No determinada" })[severity] || null; }
function ayudaSeveridadCap() { return "La severidad CAP describe la intensidad del impacto indicada en el mensaje oficial. No equivale al nivel amarillo, naranja o rojo del Sistema de Alerta Temprana del SMN."; }
function actualizarFranjaAvisosActivos() {
  const strip = document.getElementById("activeNoticeStrip");
  if (!strip) return;
  const notices = [];
  if (activeNoticeState.smn) notices.push(["#alerts-title", "Alerta oficial SMN vigente · Ver detalles"]);
  if (activeNoticeState.local) notices.push(["#advisories-title", "Aviso local vigente · Ver detalles"]);
  strip.replaceChildren(...notices.map(([href, text]) => {
    const link = document.createElement("a");
    link.href = href; link.textContent = text;
    return link;
  }));
  strip.hidden = notices.length === 0;
}
﻿function estadoFuenteSmn(data) {
  const status = ["available", "stale", "unavailable"].includes(data?.sourceStatus) ? data.sourceStatus : "unavailable";
  if (status === "unavailable") return { status, coverage: "unknown", message: "Servicio de alertas temporalmente no disponible." };
  if (status === "stale") return { status, coverage: data?.coverage?.status || "unknown", message: "La informaci\u00f3n oficial del SMN est\u00e1 desactualizada; se muestran s\u00f3lo alertas a\u00fan vigentes conocidas." };
  const coverage = data?.coverage?.status === "verified" || data?.source?.coverage === "verified" ? "verified" : "partial";
  if (coverage === "partial") return { status: "partial", coverage, message: Array.isArray(data?.alerts) && data.alerts.length ? "Informaci\u00f3n oficial con cobertura parcial." : "Informaci\u00f3n oficial con cobertura parcial. No se detectaron alertas locales en la informaci\u00f3n recibida. Consult\u00e1 el SMN para confirmar." };
  return { status, coverage, message: "Sin alertas meteorol\u00f3gicas vigentes." };
}
function nombreProductoSmn(alert) {
  if (alert?.productType === "sat") return `SISTEMA DE ALERTA TEMPRANA (SAT)${alert.officialLevel ? ` \u2014 NIVEL ${String(alert.officialLevel).toUpperCase()}` : ""}`;
  if (alert?.productType === "acp") return "AVISO A CORTO PLAZO \u2014 SMN";
  return "PRODUCTO OFICIAL SMN NO CLASIFICADO";
}
function lineasVigenciaSmn(alert) {
  return [
    alert?.onset ? `Inicio: ${formatoAlerta(alert.onset)}` : null,
    alert?.expires ? `Vencimiento: ${formatoAlerta(alert.expires)}` : null
  ].filter(Boolean);
}
function alcanceGeograficoSmn(alert) {
  return ({
    municipality_full: "Partido de Ituzaing\u00f3 (cobertura municipal verificada)",
    municipality_partial: "Parte del partido de Ituzaing\u00f3",
    ema_confirmed: "Ubicaci\u00f3n de la estaci\u00f3n en Ituzaing\u00f3"
  })[alert?.geographicEvidence] || "Alcance local verificado por la geometr\u00eda oficial disponible";
}
function estadoCanalSmn(data, channelName) {
  const channel = data?.channels?.[channelName];
  const enabled = channel ? channel.enabled !== false : channelName === "acp";
  const status = ["available", "stale", "unavailable", "disabled", "cooldown"].includes(channel?.status)
    ? channel.status : channelName === "acp" ? estadoFuenteSmn(data).status : "unavailable";
  const coverage = channel?.coverage || (channelName === "acp" ? data?.coverage?.status : "unknown") || "unknown";
  return { enabled, status: enabled ? status : "disabled", coverage };
}
function mensajeCanalSmn(channelName, channel, hasAlerts) {
  if (channelName === "sat" && ["disabled", "unavailable"].includes(channel.status)) {
    return "Informaci\u00f3n de alertas SAT no disponible. No se pudo verificar el estado de las alertas oficiales para Ituzaing\u00f3.";
  }
  if (channel.status === "disabled" || channel.status === "unavailable") {
    return hasAlerts ? "La fuente no est\u00e1 disponible; se conservan s\u00f3lo documentos oficiales conocidos que contin\u00faan vigentes." : "Informaci\u00f3n de avisos ACP no disponible.";
  }
  if (["stale", "cooldown"].includes(channel.status)) {
    return hasAlerts ? "No se pudo verificar una actualizaci\u00f3n reciente; se muestran s\u00f3lo documentos conocidos que contin\u00faan vigentes." : "No se pudo verificar si existen documentos oficiales vigentes.";
  }
  if (channel.coverage !== "verified") {
    return hasAlerts ? "Informaci\u00f3n oficial con cobertura parcial." : "Cobertura parcial: no se puede confirmar la ausencia de documentos oficiales.";
  }
  return channelName === "sat" ? "No se registran alertas SAT vigentes para Ituzaing\u00f3." : "No se registran avisos ACP vigentes para Ituzaing\u00f3.";
}
function crearProductoSmn(alert, distributor) {
  const article = document.createElement("article");
  const level = alert.productType === "sat" && ["amarillo", "naranja", "rojo"].includes(alert.officialLevel) ? alert.officialLevel : null;
  article.className = `smn-product smn-product--${alert.productType || "unknown"}${level ? ` smn-product--${level}` : ""}`;
  const family = document.createElement("span"); family.className = "smn-product-family"; family.textContent = nombreProductoSmn({ ...alert, officialLevel: level });
  const title = document.createElement("strong"); title.className = "smn-product-title"; title.textContent = alert.event || alert.headline || "Informaci\u00f3n meteorol\u00f3gica oficial";
  const state = document.createElement("span"); state.className = "smn-product-state"; state.textContent = alert.onset && Date.parse(alert.onset) > Date.now() ? "Pr\u00f3xima" : "Vigente";
  const emitted = document.createElement("p"); emitted.className = "smn-product-issued"; emitted.textContent = `Emisi\u00f3n: ${formatoAlerta(alert.sent)}`;
  const validity = document.createElement("p"); validity.className = "smn-product-validity"; validity.textContent = lineasVigenciaSmn(alert).join(" \u00b7 ") || "Vigencia no informada";
  const description = document.createElement("p"); description.className = "smn-product-description"; description.textContent = alert.description || alert.headline || "Informaci\u00f3n meteorol\u00f3gica oficial vigente.";
  const geography = document.createElement("p"); geography.className = "smn-product-geography"; geography.textContent = `Alcance: ${alcanceGeograficoSmn(alert)}`;
  article.append(family, title, state, emitted, validity, description, geography);
  const instructionsText = alert.instructions || alert.instruction;
  if (instructionsText) {
    const details = document.createElement("details"); const summary = document.createElement("summary"); summary.textContent = "Recomendaciones oficiales";
    const instructions = document.createElement("p"); instructions.textContent = instructionsText; details.append(summary, instructions); article.append(details);
  }
  const attribution = document.createElement("p"); attribution.className = "smn-product-attribution";
  attribution.textContent = alert.productType === "acp" && distributor?.name
    ? `Emisor: Servicio Meteorol\u00f3gico Nacional \u00b7 Distribuidor: ${distributor.name}`
    : "Emisor: Servicio Meteorol\u00f3gico Nacional";
  article.append(attribution);
  const link = document.createElement("a"); link.href = alert.officialUrl || "https://www.smn.gob.ar/alertas"; link.target = "_blank"; link.rel = "noopener noreferrer"; link.textContent = "Ver informaci\u00f3n oficial"; article.append(link);
  return article;
}
function crearCanalSmn(data, channelName, alerts) {
  const channel = estadoCanalSmn(data, channelName);
  const section = document.createElement("section"); section.className = `smn-channel smn-channel--${channelName}`;
  const heading = document.createElement("div"); heading.className = "smn-channel-heading";
  const title = document.createElement("h3"); title.textContent = channelName === "sat" ? "Sistema de Alerta Temprana (SAT)" : "Avisos a Corto Plazo (ACP)";
  const badge = document.createElement("span"); badge.className = `smn-channel-badge smn-channel-badge--${channel.status}`;
  badge.textContent = channel.status === "available" ? "Fuente disponible" : channel.status === "stale" ? "Actualizaci\u00f3n pendiente" : "No verificable";
  heading.append(title, badge); section.append(heading);
  const note = document.createElement("p"); note.className = "smn-channel-note"; note.textContent = mensajeCanalSmn(channelName, channel, alerts.length > 0); section.append(note);
  const list = document.createElement("div"); list.className = "smn-product-list";
  for (const alert of alerts) list.append(crearProductoSmn(alert, data?.source?.distributor));
  section.append(list);
  if (channelName === "sat" && !alerts.length) {
    const link = document.createElement("a"); link.className = "smn-map-link"; link.href = "https://www.smn.gob.ar/alertas"; link.target = "_blank"; link.rel = "noopener noreferrer"; link.textContent = "Consultar el mapa oficial de alertas SAT"; section.append(link);
  }
  return section;
}
function alertasSmnVigentes(alerts, now = Date.now()) {
  return alerts.filter((alert) => Number.isFinite(Date.parse(alert?.expires)) && Date.parse(alert.expires) > now);
}
async function cargarAlertasSmn() {
  const box = document.getElementById("smnAlerts"); if (!box) return;
  try {
    const response = await fetch(SMN_ALERTS_URL); const data = await response.json();
    if (!response.ok || !data.ok || !Array.isArray(data.alerts)) throw new Error("SMN_ALERTS_UNAVAILABLE");
    const alerts = alertasSmnVigentes(data.alerts);
    const sat = alerts.filter((alert) => alert.productType === "sat");
    const acp = alerts.filter((alert) => alert.productType === "acp");
    const unknown = alerts.filter((alert) => !["sat", "acp"].includes(alert.productType));
    activeNoticeState.smn = alerts.length > 0; actualizarFranjaAvisosActivos();
    const children = [crearCanalSmn(data, "sat", sat), crearCanalSmn(data, "acp", acp)];
    if (unknown.length) {
      const note = document.createElement("p"); note.className = "smn-unclassified-note";
      note.textContent = "Existe informaci\u00f3n oficial que no pudo clasificarse con seguridad como SAT o ACP; no se presenta como alerta SAT."; children.push(note);
    }
    box.replaceChildren(...children);
  } catch {
    activeNoticeState.smn = false; actualizarFranjaAvisosActivos();
    box.replaceChildren(
      crearCanalSmn({ channels: { sat: { enabled: false, status: "unavailable" } } }, "sat", []),
      crearCanalSmn({ channels: { acp: { enabled: true, status: "unavailable" } } }, "acp", [])
    );
  }
}


function textoAvisoCategoria(category) { return category === "attention" ? "Atención local" : "Información local"; }
function formatoValorAviso(values) { return values && Number.isFinite(values.forecastMinimumC) ? `Mínima prevista: ${Math.round(values.forecastMinimumC)} °C` : "Pronóstico disponible"; }
function formatoSensacionAviso(values) {
  const run = values?.triggerRun;
  if (run && Number.isFinite(run.minFeelsLike)) {
    const temperature = Number.isFinite(run.temperatureAtMinFeelsLike) ? ` Temperatura prevista en ese período: ${Math.round(run.temperatureAtMinFeelsLike)} °C.` : "";
    return `Durante la madrugada, la sensación térmica prevista podría descender hasta ${Math.round(run.minFeelsLike)} °C.${temperature}`;
  }
  return values && Number.isFinite(values.forecastMinimumFeelsLikeC) ? `Sensación térmica mínima prevista: ${Math.round(values.forecastMinimumFeelsLikeC)} °C` : "";
}
function fechaAvisoLocal(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return "jornada indicada";
  return new Intl.DateTimeFormat("es-AR", { timeZone: "America/Argentina/Buenos_Aires", weekday: "long", day: "numeric", month: "long" }).format(new Date(`${date}T12:00:00-03:00`)).replace(",", "");
}
function listaNatural(items) { return items.length < 2 ? items[0] || "" : `${items.slice(0, -1).join(", ")} y ${items.at(-1)}`; }
function formatoEvidenciaAviso(periods) {
  const labels = { dawn: "madrugada", morning: "mañana", afternoon: "tarde", night: "noche" };
  return periods.map((period) => {
    const parts = (period.dayParts || []).map((part) => labels[part]).filter(Boolean);
    const description = parts.length === 4 ? "todo el día" : listaNatural(parts);
    return description ? `${fechaAvisoLocal(period.date)} — ${description}` : "";
  }).filter(Boolean).join(" / ");
}
function textoTemporalAviso(advisory) {
  if (advisory.temporalPrecision === "daily" && advisory.targetLocalDate) return `Jornada prevista: ${fechaAvisoLocal(advisory.targetLocalDate)}`;
  if (advisory.temporalPrecision === "hourly" && Array.isArray(advisory.evidencePeriods)) {
    const evidence = formatoEvidenciaAviso(advisory.evidencePeriods);
    if (evidence) return `Período previsto: ${evidence}`;
  }
  return `Período: ${formatoAlerta(advisory.startsAt)} a ${formatoAlerta(advisory.endsAt)}`;
}
function estadoPublicoAviso(status) { return ({ active: "Aviso vigente", advisory: "Aviso vigente", no_advisory: "Sin aviso", partial: "Sin aviso", insufficient_data: "Sin aviso", unavailable: "Información temporalmente no disponible", error: "Información temporalmente no disponible" })[status] || "Información temporalmente no disponible"; }
function iconoFamiliaAviso(id) { return ({ low_temperature: "fa-temperature-low", high_temperature: "fa-temperature-high", thunderstorm: "fa-cloud-bolt", wind: "fa-wind" })[id] || "fa-circle-info"; }
function detalleTormenta(advisory) {
  const days = Array.isArray(advisory.values?.forecastDays) ? advisory.values.forecastDays : [];
  const blocks = days.map((day) => {
    const values = [`Jornada prevista: ${fechaAvisoLocal(day.date)}.`];
    const parts = (day.dayParts || []).map((part) => ({ dawn: "madrugada", morning: "mañana", afternoon: "tarde", night: "noche" })[part]).filter(Boolean);
    if (parts.length) values.push(`Señal de tormenta prevista durante la ${listaNatural(parts)}.`);
    if (Number.isFinite(day.precipitationProbability)) values.push(`Probabilidad de precipitaciones: ${Math.round(day.precipitationProbability)} %.`);
    if (Number.isFinite(day.rainMm)) values.push(`Precipitación prevista: ${String(day.rainMm).replace(".", ",")} mm.`);
    return values;
  });
  return blocks.length ? blocks : [[textoTemporalAviso(advisory)]];
}
function etiquetaDayPartAviso(dayPart) { return ({ dawn: "madrugada", morning: "mañana", afternoon: "tarde", night: "noche" })[dayPart] || "período indicado"; }
function detalleAltasTemperaturas(advisory) {
  const days = Array.isArray(advisory.values?.forecastDays) ? advisory.values.forecastDays : [];
  return days.flatMap((day) => {
    const lines = [`Jornada prevista: ${fechaAvisoLocal(day.date)}.`, `Máxima prevista: ${Math.round(day.maximumC)} °C.`];
    if (day.feelsLike && Number.isFinite(day.feelsLike.feelsLikeC)) {
      const detail = advisory.category === "attention"
        ? `Sensación térmica elevada: hasta ${Math.round(day.feelsLike.feelsLikeC)} °C durante la ${etiquetaDayPartAviso(day.feelsLike.dayPart)}.`
        : `Durante la ${etiquetaDayPartAviso(day.feelsLike.dayPart)}, la sensación térmica podría ser superior a la temperatura prevista, alcanzando aproximadamente ${Math.round(day.feelsLike.feelsLikeC)} °C.`;
      lines.push(detail);
    }
    return lines;
  });
}
function detalleViento(advisory) {
  const values = advisory.values || {}; const period = etiquetaDayPartAviso(values.dayPart);
  const sustained = Number.isFinite(values.sustainedWindKmh) ? `vientos sostenidos de hasta ${Math.round(values.sustainedWindKmh)} km/h` : null;
  const gust = Number.isFinite(values.gustKmh) ? `ráfagas de hasta ${Math.round(values.gustKmh)} km/h` : null;
  const subject = sustained && gust ? `Se prevén ${sustained} y ${gust} durante la ${period}.` : sustained ? `Se prevén ${sustained} durante la ${period}.` : gust ? `Se prevén ${gust} durante la ${period}.` : "Se prevé viento destacado durante el período indicado.";
  return [subject, values.windDirection ? `Vientos del sector ${values.windDirection}.` : null, textoTemporalAviso(advisory)].filter(Boolean);
}
function familiasAvisos(data) {
  if (Array.isArray(data?.families) && data.families.length) return data.families;
  const advisories = Array.isArray(data?.advisories) ? data.advisories : [];
  return [{ id: "low_temperature", label: "Bajas temperaturas", publicStatus: advisories.length ? "active" : "no_advisory", advisories }];
}
function renderFamiliaAviso(family) {
  const item = document.createElement("article"); item.className = "advisory-family";
  const row = document.createElement("div"); row.className = "advisory-family-row";
  const icon = document.createElement("i"); icon.className = `fa-solid ${iconoFamiliaAviso(family.id)}`; icon.setAttribute("aria-hidden", "true");
  const label = document.createElement("strong"); label.textContent = family.label || "Aviso local";
  const active = family.publicStatus === "active" || family.publicStatus === "advisory";
  const unavailable = family.publicStatus === "unavailable" || family.publicStatus === "error";
  const status = document.createElement("span"); status.className = `advisory-family-status${active ? " is-active" : unavailable ? " is-insufficient" : ""}`; status.textContent = estadoPublicoAviso(family.publicStatus);
  row.append(icon, label, status); item.append(row);
  if (!active) return item;
  const detail = document.createElement("div"); detail.className = "advisory-detail";
  const advisory = Array.isArray(family.advisories) ? family.advisories[0] : null;
  if (!advisory) return item;
  const title = document.createElement("p"); title.textContent = advisory.title || "Aviso local"; detail.append(title);
  const lines = advisory.type === "thunderstorm" ? detalleTormenta(advisory).flat()
    : advisory.type === "high_temperature" ? detalleAltasTemperaturas(advisory)
      : advisory.type === "wind" ? detalleViento(advisory)
        : [advisory.summary || "Condición meteorológica local destacada.", textoTemporalAviso(advisory), formatoValorAviso(advisory.values), formatoSensacionAviso(advisory.values)].filter(Boolean);
  lines.forEach((line) => { const paragraph = document.createElement("p"); paragraph.className = "advisory-meta"; paragraph.textContent = line; detail.append(paragraph); });
  const source = document.createElement("p"); source.className = "advisory-meta"; source.textContent = advisory.basis?.some((basis) => basis.startsWith("observation_")) ? "Origen: pronóstico disponible y observación local." : "Origen: pronóstico disponible."; detail.append(source); item.append(detail);
  return item;
}
function mensajeAvisosLocales() { return "Información temporalmente no disponible"; }
async function cargarAvisosLocales() { const box = document.getElementById("localAdvisories"); if (!box) return; try { const response = await fetch(ADVISORIES_URL); const data = await response.json(); if (!response.ok || !data || !data.ok) throw new Error(); const families = familiasAvisos(data); activeNoticeState.local = families.some((family) => family.publicStatus === "active" || family.publicStatus === "advisory"); actualizarFranjaAvisosActivos(); box.replaceChildren(...families.map(renderFamiliaAviso)); } catch { activeNoticeState.local = false; actualizarFranjaAvisosActivos(); box.textContent = mensajeAvisosLocales(); } }

/** Calcula el punto de rocío en °C mediante la aproximación de Magnus. */
function puntoDeRocio(temperatura, humedad) {
  if (!Number.isFinite(temperatura) || !humedadValida(humedad) || humedad <= 0) return null;
  const a = 17.62;
  const b = 243.12;
  const gamma = (a * temperatura) / (b + temperatura) + Math.log(humedad / 100);
  return (b * gamma) / (a - gamma);
}

function iconoClima(frase) {
  const texto = (frase || "").toLowerCase();
  if (/torment|thunder/.test(texto)) return "fa-cloud-bolt";
  if (/lloviz|drizzle/.test(texto)) return "fa-cloud-rain";
  if (/lluv|rain|shower/.test(texto)) return "fa-cloud-showers-heavy";
  if (/niebla|fog|neblina|haze|bruma/.test(texto)) return "fa-smog";
  if (/viento|wind/.test(texto)) return "fa-wind";
  if (/cubierto|overcast|nublado|cloud/.test(texto)) return "fa-cloud";
  if (/parcial|mayormente|partly|mostly/.test(texto)) return "fa-cloud-sun";
  return "fa-sun";
}

/** Traduce las frases frecuentes de Weather.com para conservar la interfaz en español. */
function normalizarFrase(frase) {
  const texto = (frase || "").toLowerCase();
  const equivalencias = [[/thunder/, "Tormentas"], [/drizzle/, "Llovizna"], [/rain|shower/, "Lluvia"], [/fog/, "Niebla"], [/haze/, "Neblina"], [/wind/, "Ventoso"], [/overcast/, "Cubierto"], [/mostly cloudy/, "Mayormente nublado"], [/partly cloudy/, "Parcialmente nublado"], [/cloudy/, "Nublado"], [/mostly sunny|mostly clear/, "Mayormente soleado"], [/sunny|clear|fair/, "Soleado"]];
  for (let i = 0; i < equivalencias.length; i += 1) if (equivalencias[i][0].test(texto)) return equivalencias[i][1];
  return frase || "";
}

/** Determina una condición profesional cuando la estación no incluye una frase meteorológica. */
function estadoDeRespaldo(metric, humedad) {
  if (metric.precipRate > 2) return "Lluvia";
  if (metric.precipRate > 0) return "Llovizna";
  if (metric.windSpeed >= 35) return "Ventoso";
  if (humedad >= 96 && metric.windSpeed < 8) return "Niebla";
  if (humedad >= 88) return "Neblina";
  if (humedad >= 80) return "Cubierto";
  if (humedad >= 68) return "Nublado";
  if (humedad >= 58) return "Mayormente nublado";
  if (humedad >= 45) return "Parcialmente nublado";
  if (humedad >= 35) return "Mayormente soleado";
  return "Soleado";
}

function estadoTiempo(obs) {
  const fraseApi = obs.wxPhraseMedium || obs.wxPhraseLong || obs.wxPhraseShort;
  const texto = normalizarFrase(fraseApi) || estadoDeRespaldo(obs.metric, obs.humidity);
  return { texto: texto, icono: iconoClima(texto) };
}

/** Fórmulas locales: se muestran únicamente dentro de sus rangos meteorológicos de aplicación. */
function indiceCalor(temperatura, humedad) {
  if (!numeroValido(temperatura) || !humedadValida(humedad) || temperatura < 26.7 || humedad < 40) return null;
  const fahrenheit = (temperatura * 9) / 5 + 32;
  const indiceF = -42.379 + 2.04901523 * fahrenheit + 10.14333127 * humedad - 0.22475541 * fahrenheit * humedad - 0.00683783 * fahrenheit ** 2 - 0.05481717 * humedad ** 2 + 0.00122874 * fahrenheit ** 2 * humedad + 0.00085282 * fahrenheit * humedad ** 2 - 0.00000199 * fahrenheit ** 2 * humedad ** 2;
  return (indiceF - 32) * 5 / 9;
}

function calcularWindChill(temperatura, viento) {
  if (!numeroValido(temperatura) || !vientoValido(viento) || temperatura > 10 || viento <= 4.8) return null;
  return 13.12 + 0.6215 * temperatura - 11.37 * viento ** 0.16 + 0.3965 * temperatura * viento ** 0.16;
}

function humidex(temperatura, rocio) {
  if (!numeroValido(temperatura) || !numeroValido(rocio) || rocio > temperatura) return null;
  const vapor = 6.11 * Math.exp(5417.753 * (1 / 273.16 - 1 / (273.15 + rocio)));
  const resultado = temperatura + (5 / 9) * (vapor - 10);
  return Number.isFinite(resultado) ? resultado : null;
}

const ESTADOS_CONFORT = {
  unavailable: { label: "No disponible", severity: -1, icon: "fa-circle-info" },
  undetermined: { label: "Confort no determinado", severity: 0, icon: "fa-circle-info" },
  comfortable: { label: "Confortable", severity: 1, icon: "fa-face-smile" },
  humid: { label: "Algo húmedo", severity: 2, icon: "fa-droplet" },
  very_humid: { label: "Húmedo", severity: 3, icon: "fa-droplet" },
  extremely_humid: { label: "Muy húmedo", severity: 4, icon: "fa-droplet" },
  cool: { label: "Fresco", severity: 2, icon: "fa-temperature-low" },
  cold: { label: "Frío", severity: 3, icon: "fa-snowflake" },
  very_cold: { label: "Muy frío", severity: 4, icon: "fa-snowflake" },
  intense_cold: { label: "Frío intenso", severity: 5, icon: "fa-snowflake" },
  hot: { label: "Caluroso", severity: 3, icon: "fa-temperature-high" },
  very_hot: { label: "Muy caluroso", severity: 4, icon: "fa-sun" },
  dangerous_heat: { label: "Calor peligroso", severity: 5, icon: "fa-triangle-exclamation" },
  extreme_heat: { label: "Calor extremo", severity: 6, icon: "fa-circle-exclamation" }
};

function estadoConfort(code, driver, value = null) { return { code, driver, value, ...ESTADOS_CONFORT[code] }; }
function categoriaHumidex(valor) {
  if (!numeroValido(valor) || valor < 30) return null;
  if (valor < 40) return estadoConfort("hot", "humidex", valor);
  if (valor < 46) return estadoConfort("very_hot", "humidex", valor);
  if (valor < 54) return estadoConfort("dangerous_heat", "humidex", valor);
  return estadoConfort("extreme_heat", "humidex", valor);
}
function proteccionTemperatura(temperatura) {
  if (!numeroValido(temperatura) || temperatura < 30) return null;
  return estadoConfort(temperatura < 35 ? "hot" : "very_hot", "temperature", temperatura);
}
function clasificarConfort({ temperatura, humedad, humidex: indiceHumidex, windChill }) {
  if (!numeroValido(temperatura)) return estadoConfort("unavailable", "missing");
  const porHumidex = categoriaHumidex(indiceHumidex);
  const porTemperatura = proteccionTemperatura(temperatura);
  if (porHumidex || porTemperatura) {
    if (!porHumidex) return porTemperatura;
    if (!porTemperatura) return porHumidex;
    return porHumidex.severity >= porTemperatura.severity ? porHumidex : porTemperatura;
  }
  const efectiva = numeroValido(windChill) ? windChill : temperatura;
  const driver = numeroValido(windChill) ? "windChill" : "temperature";
  if (efectiva <= -10) return estadoConfort("intense_cold", driver, efectiva);
  if (efectiva <= 0) return estadoConfort("very_cold", driver, efectiva);
  if (efectiva <= 5) return estadoConfort("cold", driver, efectiva);
  if (efectiva <= 12) return estadoConfort("cool", driver, efectiva);
  if (!humedadValida(humedad)) return estadoConfort("undetermined", "humidity");
  if (humedad >= 85) return estadoConfort("extremely_humid", "humidity", humedad);
  if (humedad >= 70) return estadoConfort("very_humid", "humidity", humedad);
  if (humedad >= 60) return estadoConfort("humid", "humidity", humedad);
  return estadoConfort("comfortable", "combined");
}

function numeroSinCruzarUmbral(valor) { return Math.trunc(valor * 100) / 100; }
function formatoIndice(valor) { return String(numeroSinCruzarUmbral(valor)).replace(".", ","); }
function detalleConfort(resultado, valores) {
  if (resultado.code === "unavailable") return "Temperatura no disponible";
  if (resultado.code === "undetermined") return "Humedad no disponible";
  const detalles = [];
  if (resultado.driver === "humidex") detalles.push(`Humidex: ${formatoIndice(valores.humidex)}`);
  else if (resultado.driver === "windChill") detalles.push(`Wind chill: ${formatoIndice(valores.windChill)} °C`);
  else if (resultado.driver === "temperature") detalles.push(`Temperatura: ${formatoIndice(valores.temperatura)} °C`);
  else if (resultado.driver === "humidity") detalles.push(`Humedad: ${Math.round(valores.humedad)} %`);
  else detalles.push("Sin estrés térmico aparente");
  if (!numeroValido(valores.humidex) && resultado.driver === "temperature" && valores.temperatura >= 30) detalles.push("Humidex no disponible");
  if (numeroValido(valores.heatIndex)) detalles.push(`Índice de calor: ${formatoIndice(valores.heatIndex)} °C`);
  return detalles.join(" · ");
}

const CLASES_CONFORT = Object.keys(ESTADOS_CONFORT).map(function (code) { return `comfort-${code.replaceAll("_", "-")}`; });
function presentarConfort(resultado, detalle, desactualizado = false) {
  const tarjeta = document.querySelector(".comfort-card");
  const icono = document.getElementById("cComfortIcon");
  if (tarjeta) { tarjeta.classList.remove(...CLASES_CONFORT, "comfort-stale"); tarjeta.classList.add(`comfort-${resultado.code.replaceAll("_", "-")}`); if (desactualizado) tarjeta.classList.add("comfort-stale"); }
  if (icono) icono.className = `fa-solid ${resultado.icon} card-icon`;
  valor("cComfort", resultado.label);
  valor("cComfortDetail", `${detalle}${desactualizado ? " · Datos desactualizados" : ""}`);
}
function marcarConfortDesactualizado() {
  const detalle = document.getElementById("cComfortDetail").textContent.replace(/ · Datos desactualizados$/, "");
  document.querySelector(".comfort-card")?.classList.add("comfort-stale");
  valor("cComfortDetail", `${detalle} · Datos desactualizados`);
}
function mostrarConfortNoDisponible(mensaje) {
  presentarConfort(estadoConfort("unavailable", "missing"), mensaje);
  valor("cST", "--"); valor("cSTDetail", "Sensación térmica no disponible");
}

function intensidadLluvia(tasa) {
  if (!numeroValido(tasa) || tasa <= 0) return "Sin lluvia en curso";
  if (tasa <= CONFIG.lluviaDebilMax) return "Lluvia en curso · Débil";
  if (tasa <= CONFIG.lluviaModeradaMax) return "Lluvia en curso · Moderada";
  return "Lluvia en curso · Fuerte";
}

function leerHistorialLocal() {
  try {
    const historial = JSON.parse(localStorage.getItem(LOCAL_HISTORY_KEY));
    return Array.isArray(historial) ? historial.filter(function (muestra) { return muestra && numeroValido(muestra.timestamp); }) : [];
  } catch (error) { return []; }
}

function guardarObservacionLocal(obs) {
  const metric = obs.metric;
  const timestamp = Date.parse(obs.obsTimeLocal || obs.obsTimeUtc || "");
  if (!numeroValido(timestamp)) return leerHistorialLocal();
  const muestra = { timestamp: timestamp, temperatura: metric.temp, presion: metric.pressure, humedad: obs.humidity, viento: metric.windSpeed, rafaga: metric.windGust, precipitacion: metric.precipTotal, intensidad: metric.precipRate };
  const limite = Date.now() - CONFIG.historialDuracionMs;
  const historial = leerHistorialLocal().filter(function (item) { return item.timestamp >= limite; });
  if (!historial.length || historial[historial.length - 1].timestamp !== muestra.timestamp) historial.push(muestra);
  const recortado = historial.slice(-CONFIG.historialMaximo);
  try { localStorage.setItem(LOCAL_HISTORY_KEY, JSON.stringify(recortado)); } catch (error) { console.warn("No se pudo guardar el registro local", error); }
  return recortado;
}

function calcularTendencia(historial, campo, actual, umbral) {
  if (!numeroValido(actual) || historial.length < 2) return null;
  const ahora = historial[historial.length - 1].timestamp;
  for (let i = 0; i < CONFIG.tendenciaMinutos.length; i += 1) {
    const minutos = CONFIG.tendenciaMinutos[i]; const objetivo = ahora - minutos * 60000;
    const candidatos = historial.filter(function (muestra) { return numeroValido(muestra[campo]) && Math.abs(muestra.timestamp - objetivo) <= CONFIG.tendenciaToleranciaMs; });
    if (!candidatos.length) continue;
    const previo = candidatos.reduce(function (mejor, muestra) { return Math.abs(muestra.timestamp - objetivo) < Math.abs(mejor.timestamp - objetivo) ? muestra : mejor; });
    const variacion = actual - previo[campo];
    return { variacion: variacion, minutos: minutos, direccion: variacion > umbral ? "subiendo" : variacion < -umbral ? "bajando" : "estable" };
  }
  return null;
}

function textoTendencia(nombre, tendencia, unidad) {
  if (!tendencia) return `${nombre}: recopilando datos`;
  const flecha = tendencia.direccion === "subiendo" ? "↑" : tendencia.direccion === "bajando" ? "↓" : "→";
  const variacion = tendencia.direccion === "estable" ? "estable" : `${tendencia.variacion > 0 ? "+" : ""}${tendencia.variacion.toFixed(1)} ${unidad}`;
  return `${nombre} ${flecha} ${variacion} / ${tendencia.minutos} min`;
}

function actualizarTendenciasYDestacados(obs, historial) {
  const metric = obs.metric;
  const temperatura = calcularTendencia(historial, "temperatura", metric.temp, CONFIG.temperaturaEstable);
  const presion = calcularTendencia(historial, "presion", metric.pressure, CONFIG.presionEstable);
  const viento = calcularTendencia(historial, "viento", metric.windSpeed, CONFIG.vientoEstable);
  document.getElementById("heroTrends").innerHTML = `<span>${textoTendencia("Temperatura", temperatura, "°C")}</span><span>${textoTendencia("Presión", presion, "hPa")}</span><span>${textoTendencia("Viento", viento, "km/h")}</span>`;
  mostrarCondicionesDestacadas(obs, presion);
}

function mostrarCondicionesDestacadas(obs, tendenciaPresion) {
  const metric = obs.metric; const condiciones = [];
  if (numeroValido(metric.precipRate) && metric.precipRate > CONFIG.lluviaFuerte) condiciones.push(["fa-cloud-showers-heavy", "Lluvia intensa", `${metric.precipRate} mm/h registrados`]);
  if (numeroValido(metric.windGust) && metric.windGust >= CONFIG.rafagaFuerte) condiciones.push(["fa-wind", "Ráfagas fuertes", `${metric.windGust} km/h registrados`]);
  if (numeroValido(metric.windSpeed) && metric.windSpeed >= CONFIG.vientoFuerte) condiciones.push(["fa-wind", "Viento fuerte", `${metric.windSpeed} km/h registrados`]);
  if (numeroValido(metric.temp) && metric.temp >= CONFIG.temperaturaAlta) condiciones.push(["fa-temperature-arrow-up", "Temperatura elevada", `${grados(metric.temp)} registrados`]);
  if (numeroValido(metric.temp) && metric.temp <= CONFIG.temperaturaBaja) condiciones.push(["fa-temperature-arrow-down", "Temperatura baja", `${grados(metric.temp)} registrados`]);
  if (numeroValido(obs.humidity) && obs.humidity >= CONFIG.humedadElevada) condiciones.push(["fa-droplet", "Humedad elevada", `${obs.humidity}% registrados`]);
  if (tendenciaPresion && tendenciaPresion.variacion <= CONFIG.presionDescensoDestacado) condiciones.push(["fa-arrow-trend-down", "Presión descendiendo", `${tendenciaPresion.variacion.toFixed(1)} hPa / ${tendenciaPresion.minutos} min`]);
  const seccion = document.getElementById("highlightSection");
  if (!condiciones.length) { seccion.hidden = true; return; }
  document.getElementById("highlightList").innerHTML = condiciones.map(function (condicion) { return `<article class="highlight-item"><i class="fa-solid ${condicion[0]}" aria-hidden="true"></i><strong>${condicion[1]}</strong><span>${condicion[2]}</span></article>`; }).join("");
  seccion.hidden = false;
}

/** Actualiza las condiciones medidas por la estación meteorológica propia. */
function mostrarClima(obs) {
  const metric = obs.metric;
  const estado = estadoTiempo(obs);
  const rocio = Number.isFinite(metric.dewpt) && metric.dewpt <= metric.temp ? metric.dewpt : puntoDeRocio(metric.temp, obs.humidity);
  const calor = indiceCalor(metric.temp, obs.humidity);
  const enfriamiento = calcularWindChill(metric.temp, metric.windSpeed);
  const sensacion = Number.isFinite(enfriamiento) ? enfriamiento : Number.isFinite(calor) ? calor : Number.isFinite(metric.feelsLike) ? metric.feelsLike : metric.temp;
  const origenSensacion = Number.isFinite(enfriamiento) ? "Wind chill calculado" : Number.isFinite(calor) ? "Índice de calor calculado" : Number.isFinite(metric.feelsLike) ? "Sensación informada por la fuente" : "Temperatura observada";
  const indiceHumidex = humidex(metric.temp, rocio);
  const confort = clasificarConfort({ temperatura: metric.temp, humedad: obs.humidity, humidex: indiceHumidex, windChill: enfriamiento });
  document.querySelector(".temp").textContent = grados(metric.temp);
  document.querySelector(".status").textContent = estado.texto;
  document.getElementById("statusIcon").className = `fa-solid ${estado.icono}`;
  valor("heroST", grados(sensacion)); valor("heroHumedad", textoPorDefecto(obs.humidity, "%"));
  valor("cTemp", grados(metric.temp)); valor("cHumedad", textoPorDefecto(obs.humidity, "%"));
  valor("cViento", Number.isFinite(metric.windSpeed) ? `${metric.windSpeed} km/h ${direccion(obs.winddir)}` : "--");
  valor("cDireccion", Number.isFinite(obs.winddir) ? `${direccion(obs.winddir)} · ${Math.round(obs.winddir)}°` : "--"); valor("cRafagas", Number.isFinite(metric.windGust) ? `${metric.windGust} km/h` : "--");
  const acumulado = Number.isFinite(metric.precipTotal) ? `${metric.precipTotal} mm acum.` : "Acumulado no informado";
  valor("cLluvia", Number.isFinite(metric.precipRate) ? `${intensidadLluvia(metric.precipRate)} · ${metric.precipRate} mm/h · ${acumulado}` : acumulado);
  valor("cST", grados(sensacion)); valor("cSTDetail", origenSensacion); valor("cPresion", Number.isFinite(metric.pressure) ? `${metric.pressure} hPa` : "--");
  valor("cRocio", grados(rocio));
  presentarConfort(confort, detalleConfort(confort, { temperatura: metric.temp, humedad: obs.humidity, humidex: indiceHumidex, heatIndex: calor, windChill: enfriamiento }));
  actualizarTendenciasYDestacados(obs, guardarObservacionLocal(obs));
  valor("actualizacion", `Actualizado: ${DateTime.formatDateTime(obs.obsTimeLocal || obs.obsTimeUtc)}`);
}

function mensajePronostico(id, mensaje) { document.getElementById(id).innerHTML = `<p class="forecast-message">${mensaje}</p>`; }
function fuentePronostico(id, disponible) {
  const fuente = document.getElementById(id);
  fuente.hidden = !disponible;
  fuente.textContent = disponible ? "Fuente: Weather.com" : "";
}

function datosSimboloMeteored(simbolo) { return METEORED_SIMBOLOS[simbolo] || ["Estado no informado", "fa-cloud"]; }
function iconoMeteored(simbolo) { return datosSimboloMeteored(simbolo)[1]; }

function fechaMeteored(timestamp, opciones) {
  return new Intl.DateTimeFormat("es-AR", { timeZone: "America/Argentina/Buenos_Aires", ...opciones, hour12: false }).format(new Date(timestamp));
}

/** Meteored entrega `end` como epoch en milisegundos; se normaliza sin depender de la zona del navegador. */
function timestampMeteored(value) {
  const numeric = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value) ? Number(value) : NaN;
  if (Number.isFinite(numeric)) return numeric < 100000000000 ? numeric * 1000 : numeric;
  const parsed = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? parsed : NaN;
}

/** Renderiza las siguientes 12 horas usando exclusivamente la respuesta real de Meteored. */
function renderizarHorario(data) {
  const contenedor = document.getElementById("hourlyForecast"); const horas = data.hours || [];
  hourlyForecastData = data;
  const ahora = Date.now();
  const normalizadas = horas.map(function (horaData) { return { horaData: horaData, timestamp: timestampMeteored(horaData.end) }; });
  const validas = normalizadas.filter(function (item) { return Number.isFinite(item.timestamp); });
  const futuras = validas.filter(function (item) { return item.timestamp > ahora; }).sort(function (a, b) { return a.timestamp - b.timestamp; }).slice(0, 12);
  contenedor.innerHTML = "";
  futuras.forEach(function (item) {
    const horaData = item.horaData;
    const tarjeta = document.createElement("article"); const hora = fechaMeteored(horaData.end, { hour: "2-digit", minute: "2-digit" });
    tarjeta.className = "hour-card";
    tarjeta.innerHTML = `<time datetime="${new Date(horaData.end).toISOString()}">${hora}</time><i class="fa-solid ${iconoMeteored(horaData.symbol)}" aria-hidden="true"></i><strong>${grados(horaData.temperature)}</strong><span class="hour-feels">Sensación ${grados(horaData.temperature_feels_like)}</span><span class="hour-details"><span><i class="fa-solid fa-droplet" aria-hidden="true"></i>${textoPorDefecto(horaData.rain_probability, "%")}</span><span><i class="fa-solid fa-water" aria-hidden="true"></i>${textoPorDefecto(horaData.humidity, "%")}</span><span><i class="fa-solid fa-wind" aria-hidden="true"></i>${textoPorDefecto(horaData.wind_speed, " km/h")} ${horaData.wind_direction || ""}</span></span>`;
    contenedor.appendChild(tarjeta);
  });
  if (!futuras.length) { mensajePronostico("hourlyForecast", !horas.length ? "Meteored no devolvió horas de pronóstico para esta ubicación." : !validas.length ? "No fue posible interpretar temporalmente el pronóstico horario." : "Meteored no devolvió franjas horarias futuras disponibles."); fuentePronostico("hourlySource", false); } else { fuentePronostico("hourlySource", true); document.getElementById("hourlySource").textContent = "Fuente: Meteored"; }
  window.clearTimeout(hourlyForecastTimer);
  const siguienteHora = 3600000 - (Date.now() % 3600000) + 1000;
  hourlyForecastTimer = window.setTimeout(function () { if (hourlyForecastData) renderizarHorario(hourlyForecastData); }, siguienteHora);
}

/** Renderiza el pronóstico extendido real de Meteored sin sustituir valores ausentes. */
function renderizarDiario(data) {
  const contenedor = document.getElementById("dailyForecast"); const dias = data.days || [];
  contenedor.innerHTML = "";
  dias.slice(0, 5).forEach(function (dia) {
    const tarjeta = document.createElement("article"); const fecha = fechaMeteored(dia.start, { weekday: "short", day: "numeric" });
    const estado = datosSimboloMeteored(dia.symbol);
    tarjeta.className = "day-card";
    tarjeta.innerHTML = `<time>${fecha}</time><span class="day-condition"><i class="fa-solid ${estado[1]}" aria-hidden="true"></i><span>${estado[0]}</span></span><span><span class="day-temperatures"><span>${grados(dia.temperature_min)}</span><strong>${grados(dia.temperature_max)}</strong></span><span class="rain-chance"><i class="fa-solid fa-droplet" aria-hidden="true"></i>${textoPorDefecto(dia.rain_probability, "%")} · <i class="fa-solid fa-wind" aria-hidden="true"></i>${textoPorDefecto(dia.wind_speed, " km/h")}</span></span>`;
    contenedor.appendChild(tarjeta);
  });
  if (!dias.length) { mensajePronostico("dailyForecast", "Meteored no devolvió días de pronóstico para esta ubicación."); fuentePronostico("dailySource", false); } else { fuentePronostico("dailySource", true); document.getElementById("dailySource").textContent = "Fuente: Meteored"; }
}

/** UV v1.15 uses only the documented daily Meteored maximum, never hourly UV. */
function valorUvDiario(value) { return Number.isFinite(value) && value >= 0 ? value : null; }
function categoriaUv(value) {
  const uv = valorUvDiario(value);
  if (uv === null) return null;
  if (uv < 3) return "Bajo";
  if (uv < 6) return "Moderado";
  if (uv < 8) return "Alto";
  if (uv < 11) return "Muy alto";
  return "Extremo";
}
function fechaLocalMeteoredIso(value) {
  const parsed = timestampMeteored(value); if (!Number.isFinite(parsed)) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(parsed)).filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
function fechaUvActual(now = Date.now()) { return fechaLocalMeteoredIso(now); }
function fechaUvSiguiente(date) { const [year, month, day] = date.split("-").map(Number); return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10); }
function diasUvDiarios(data) {
  const unique = new Map(); const duplicates = new Set();
  (Array.isArray(data?.days) ? data.days : []).forEach((day) => {
    const date = fechaLocalMeteoredIso(day?.start); const uv = valorUvDiario(day?.uv_index_max);
    if (!date || uv === null) return;
    if (unique.has(date)) { duplicates.add(date); return; }
    unique.set(date, { date, uv, category: categoriaUv(uv) });
  });
  duplicates.forEach((date) => unique.delete(date));
  return [...unique.values()].sort((left, right) => left.date.localeCompare(right.date));
}
function etiquetaDiaUv(date, today) {
  if (date === today) return "Hoy";
  if (date === fechaUvSiguiente(today)) return "Mañana";
  return new Intl.DateTimeFormat("es-AR", { timeZone: "America/Argentina/Buenos_Aires", weekday: "short" }).format(new Date(`${date}T12:00:00-03:00`)).replace(".", "");
}
function formatoUv(value) { return new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 }).format(value); }
function mostrarUvNoDisponible() {
  const forecast = document.getElementById("uvForecast"); const future = document.getElementById("uvFutureDays"); const source = document.getElementById("uvSource");
  if (forecast) forecast.innerHTML = '<p class="forecast-message">Información UV temporalmente no disponible.</p>';
  if (future) { future.replaceChildren(); future.hidden = true; }
  if (source) source.hidden = true;
}
function renderizarUvDiario(data, now = Date.now()) {
  const forecast = document.getElementById("uvForecast"); const future = document.getElementById("uvFutureDays"); const source = document.getElementById("uvSource");
  if (!forecast || !future || !source) return;
  const today = fechaUvActual(now); const days = diasUvDiarios(data); const current = days.find((day) => day.date === today);
  if (!today || !current) { mostrarUvNoDisponible(); return; }
  const value = document.createElement("strong"); value.className = "uv-value"; value.textContent = formatoUv(current.uv);
  const category = document.createElement("span"); category.className = "uv-category"; category.textContent = current.category;
  const description = document.createElement("span"); description.className = "uv-description"; description.textContent = "Máximo previsto hoy.";
  forecast.replaceChildren(value, category, description);
  const futureDays = days.filter((day) => day.date > today);
  future.replaceChildren(...futureDays.map((day) => {
    const row = document.createElement("article"); row.className = "uv-day";
    const label = document.createElement("strong"); label.textContent = etiquetaDiaUv(day.date, today);
    const uv = document.createElement("span"); uv.textContent = formatoUv(day.uv);
    const category = document.createElement("small"); category.textContent = day.category;
    row.append(label, uv, category); return row;
  }));
  future.hidden = !futureDays.length;
  source.hidden = false; source.textContent = "Fuente: Meteored · Pronóstico diario.";
}

function leerCacheMeteored(tipo) {
  try { return JSON.parse(localStorage.getItem(`${METEORED_CACHE_PREFIX}${tipo}`)); } catch (error) { return null; }
}

function guardarCacheMeteored(tipo, respuesta) {
  try { localStorage.setItem(`${METEORED_CACHE_PREFIX}${tipo}`, JSON.stringify(respuesta)); } catch (error) { console.warn("No se pudo guardar la caché de Meteored", error); }
}

async function obtenerPronosticoMeteored(tipo) {
  const cache = leerCacheMeteored(tipo);
  if (cache && cache.expiracion > Date.now() && cache.data) return cache;
  const respuesta = await fetch(`${window.MeteoHistoryConfig.API_BASE_URL}/api/forecast/${tipo}`, { cache: "no-store" });
  let cuerpo;
  try { cuerpo = await respuesta.json(); } catch { cuerpo = null; }
  if (!respuesta.ok) { const error = new Error(cuerpo?.error || `Meteored respondió ${respuesta.status}`); error.forecastCacheState = cuerpo?.cache?.state; throw error; }
  if (!cuerpo.ok || !cuerpo.data || !Number.isFinite(cuerpo.expiracion)) throw new Error("Meteored devolvió una respuesta inválida");
  guardarCacheMeteored(tipo, cuerpo);
  return cuerpo;
}

function fuenteCachePronostico(tipo, cache) {
  const sourceId = tipo === "hourly" ? "hourlySource" : "dailySource";
  fuentePronostico(sourceId, true);
  const fuente = document.getElementById(sourceId);
  if (cache?.cache?.state === "STALE_USABLE" && cache.cache.updatedAt) fuente.textContent = `Fuente: Meteored · Pronóstico sin actualización reciente. Última actualización: ${DateTime.formatTime(new Date(cache.cache.updatedAt))}.`;
  else fuente.textContent = "Fuente: Meteored";
}

/** Lee la caché D1 publicada; el navegador nunca solicita Meteored directamente. */
async function cargarPronosticos() {
  try { const forecast = await obtenerPronosticoMeteored("hourly"); renderizarHorario(forecast.data); fuenteCachePronostico("hourly", forecast); } catch (error) { console.error("No se pudo cargar el pronóstico horario:", error); const exhausted = error?.forecastCacheState === "EXHAUSTED"; mensajePronostico("hourlyForecast", exhausted ? "El pronóstico horario está temporalmente sin actualización reciente." : "No se pudo actualizar el pronóstico horario de Meteored."); fuentePronostico("hourlySource", false); }
  try { const forecast = await obtenerPronosticoMeteored("daily"); renderizarDiario(forecast.data); renderizarUvDiario(forecast.data); fuenteCachePronostico("daily", forecast); } catch (error) { console.error("No se pudo cargar el pronóstico extendido:", error); mensajePronostico("dailyForecast", "No se pudo actualizar el pronóstico extendido de Meteored."); fuentePronostico("dailySource", false); mostrarUvNoDisponible(); }
}

function horaActualizacion() { return DateTime.formatTime(new Date()); }

function iniciarAlAcercarse(elemento, inicializar, rootMargin = "400px 0px") {
  let iniciado = false;
  const iniciar = function () {
    if (iniciado) return;
    iniciado = true;
    inicializar();
  };
  if (!elemento || !("IntersectionObserver" in window)) { iniciar(); return null; }
  const observer = new IntersectionObserver(function (entries) {
    if (entries.some((entry) => entry.isIntersecting)) { observer.disconnect(); iniciar(); }
  }, { rootMargin });
  observer.observe(elemento);
  return observer;
}

/** Actualiza solo una imagen externa y evita caché obsoleta sin recargar el dashboard. */
function actualizarImagen(provider, imageId, metaId) {
  const imagen = document.getElementById(imageId);
  const meta = document.getElementById(metaId);
  if (!imagen || !meta) return;
  imagen.onload = function () { meta.textContent = `Fuente provisional: ${provider.nombre}. Recurso actualizado a las ${horaActualizacion()}.`; };
  imagen.onerror = function () { meta.textContent = `Imagen de ${provider.nombre} no disponible. Se reintentará automáticamente.`; };
  imagen.src = `${provider.url}?t=${Date.now()}`;
}

function iniciarRadar() {
  if (radarInitialized) return;
  radarInitialized = true;
  actualizarImagen(radarProvider, "radarImage", "radarMeta");
  window.setInterval(function () { actualizarImagen(radarProvider, "radarImage", "radarMeta"); }, radarProvider.intervalo);
}

function iniciarImagenesExternas() {
  document.getElementById("refreshRadar").addEventListener("click", function () {
    iniciarRadar();
    actualizarImagen(radarProvider, "radarImage", "radarMeta");
  });
  iniciarAlAcercarse(document.getElementById("radarFrame"), iniciarRadar);
}

function productoSatelitalActual() { return document.getElementById("satelliteProduct").value; }

function mostrarCuadroSatelital() {
  const imagen = document.getElementById("satelliteImage");
  const meta = document.getElementById("satelliteMeta");
  const cuadro = satelite.imagenes[satelite.indice];
  if (!cuadro) return;
  imagen.alt = `Animación satelital GOES-19 de Argentina — ${CONAE_PRODUCTS[productoSatelitalActual()] || "producto satelital"}`;
  imagen.src = cuadro.url;
  meta.textContent = `Última imagen: ${satelite.ultimaFecha} UTC · Cuadro ${satelite.indice + 1} de ${satelite.imagenes.length}.`;
}

function cambiarCuadroSatelital(paso) {
  if (!satelite.imagenes.length) return;
  satelite.indice = (satelite.indice + paso + satelite.imagenes.length) % satelite.imagenes.length;
  mostrarCuadroSatelital();
}

function actualizarBotonReproduccion() {
  const boton = document.getElementById("satellitePlay");
  const animando = satelite.temporizador !== null;
  boton.innerHTML = animando ? '<i class="fa-solid fa-pause" aria-hidden="true"></i> Pausar' : '<i class="fa-solid fa-play" aria-hidden="true"></i> Reproducir';
}

function hayIntencionDeReproducirSatelite() {
  return satelite.userRequestedPlayback || (satelite.autoplayHabilitado && !satelite.reducedMotion);
}

function puedeAnimarSatelite() {
  return hayIntencionDeReproducirSatelite() && satelite.visible && satelite.paginaVisible && satelite.framesReady && satelite.imagenes.length >= 2;
}

function iniciarAnimacionSatelital() {
  if (!puedeAnimarSatelite() || satelite.temporizador !== null) return;
  satelite.temporizador = window.setInterval(function () { cambiarCuadroSatelital(1); }, CONFIG.cuadroSateliteMs);
}

function detenerAnimacionSatelital() {
  if (satelite.temporizador === null) return;
  window.clearInterval(satelite.temporizador);
  satelite.temporizador = null;
}

function sincronizarAnimacionSatelital() {
  if (puedeAnimarSatelite()) iniciarAnimacionSatelital(); else detenerAnimacionSatelital();
  actualizarBotonReproduccion();
}

function alternarReproduccionSatelital() {
  if (satelite.temporizador !== null) {
    satelite.userRequestedPlayback = false;
    satelite.autoplayHabilitado = false;
  } else {
    satelite.userRequestedPlayback = true;
  }
  sincronizarAnimacionSatelital();
}

/** Obtiene la secuencia oficial de CONAE; la petición simple evita preflight y no recarga el sitio. */
async function actualizarSatelite() {
  const boton = document.getElementById("refreshSatellite");
  const imagen = document.getElementById("satelliteImage");
  const aviso = document.getElementById("satellitePlaceholder");
  const producto = productoSatelitalActual();
  boton.disabled = true;
  try {
    const cuerpo = new FormData();
    cuerpo.append("tipo", producto); cuerpo.append("cant", "6"); cuerpo.append("frec", "30");
    const respuesta = await fetch(CONAE_ANIMATION_URL, { method: "POST", body: cuerpo, cache: "no-store" });
    if (!respuesta.ok) throw new Error(`CONAE respondió ${respuesta.status}`);
    const datos = await respuesta.json();
    const imagenes = datos && datos.items && Array.isArray(datos.items.imagenes) ? datos.items.imagenes : [];
    if (!imagenes.length) throw new Error("CONAE no devolvió imágenes");
    satelite.imagenes = imagenes.map(function (item) { return { url: new URL(item.image, CONAE_BASE_URL).href }; });
    satelite.indice = 0;
    satelite.framesReady = satelite.imagenes.length >= 2;
    satelite.ultimaFecha = datos.items.ultFecha || "no informada por CONAE";
    aviso.hidden = true; imagen.hidden = false;
    mostrarCuadroSatelital(); sincronizarAnimacionSatelital();
  } catch (error) {
    console.error("No se pudo actualizar el satélite:", error);
    detenerAnimacionSatelital();
    satelite.framesReady = false;
    imagen.hidden = true; aviso.hidden = false;
    document.getElementById("satelliteMessage").textContent = "Imagen satelital temporalmente no disponible.";
    document.getElementById("satelliteMeta").textContent = "No fue posible obtener la secuencia de CONAE. El resto del dashboard continúa disponible.";
  } finally { boton.disabled = false; }
}

function activarSatelite() {
  if (satelite.initialized) return false;
  satelite.initialized = true;
  actualizarSatelite();
  satelite.actualizador = window.setInterval(actualizarSatelite, CONFIG.sateliteMs);
  return true;
}

function iniciarSatelite() {
  const imagen = document.getElementById("satelliteImage");
  imagen.onerror = function () {
    imagen.hidden = true;
    document.getElementById("satellitePlaceholder").hidden = false;
    document.getElementById("satelliteMessage").textContent = "Imagen satelital temporalmente no disponible.";
    document.getElementById("satelliteMeta").textContent = "CONAE entregó la secuencia, pero una imagen no pudo cargarse. Reintentá actualizar el satélite.";
  };
  document.getElementById("refreshSatellite").addEventListener("click", function () { if (!activarSatelite()) actualizarSatelite(); });
  document.getElementById("satelliteProduct").addEventListener("change", function () { if (!activarSatelite()) actualizarSatelite(); });
  document.getElementById("satellitePrevious").addEventListener("click", function () { cambiarCuadroSatelital(-1); });
  document.getElementById("satelliteNext").addEventListener("click", function () { cambiarCuadroSatelital(1); });
  document.getElementById("satellitePlay").addEventListener("click", alternarReproduccionSatelital);
  const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)");
  satelite.reducedMotion = Boolean(reducedMotion && reducedMotion.matches);
  if (reducedMotion && reducedMotion.addEventListener) reducedMotion.addEventListener("change", function (event) { satelite.reducedMotion = event.matches; sincronizarAnimacionSatelital(); });
  const section = document.querySelector(".satellite-section");
  document.addEventListener("visibilitychange", function () { satelite.paginaVisible = document.visibilityState !== "hidden"; sincronizarAnimacionSatelital(); });
  if (!("IntersectionObserver" in window)) { satelite.visible = true; activarSatelite(); return; }
  iniciarAlAcercarse(section, activarSatelite, "400px 0px");
  const visibilityObserver = new IntersectionObserver(function (entries) {
    const entry = entries[0];
    satelite.visible = Boolean(entry && entry.isIntersecting && entry.intersectionRatio > 0);
    sincronizarAnimacionSatelital();
  }, { threshold: 0.01 });
  visibilityObserver.observe(section);
}

function formatoHistorico(timestamp, incluirFecha) { return incluirFecha ? DateTime.formatDateTime(timestamp) : DateTime.formatTime(timestamp); }

function mostrarGraficoHistorico(datos) {
  const canvas = document.getElementById("historyChart"); const mensaje = document.getElementById("historyMessage");
  if (!datos.length) { canvas.hidden = true; mensaje.hidden = false; mensaje.textContent = "El histórico comenzó a registrarse recientemente. Se mostrarán los datos disponibles."; return; }
  if (!window.Chart) { canvas.hidden = true; mensaje.hidden = false; mensaje.textContent = "No fue posible cargar el gráfico histórico."; return; }
  const incluirFecha = false;
  const puntos = datos.filter(function (dato) { return Number.isFinite(dato.temperature) && dato.observedAt; });
  if (!puntos.length) { canvas.hidden = true; mensaje.hidden = false; mensaje.textContent = "No hay temperaturas válidas para graficar."; return; }
  canvas.hidden = false; mensaje.hidden = true;
  if (graficoHistorico) graficoHistorico.destroy();
  graficoHistorico = new window.Chart(canvas, {
    type: "line",
    data: { labels: puntos.map(function (dato) { return formatoHistorico(dato.observedAt, incluirFecha); }), datasets: [{ label: "Temperatura", data: puntos.map(function (dato) { return dato.temperature; }), borderColor: "#1976b9", backgroundColor: "rgba(25,118,185,.12)", borderWidth: 2, pointRadius: puntos.length > 48 ? 0 : 2, pointHoverRadius: 4, tension: .28, fill: true }] },
    options: { responsive: true, maintainAspectRatio: false, interaction: { intersect: false, mode: "index" }, plugins: { legend: { display: false }, tooltip: { callbacks: { title: function (contexto) { return formatoHistorico(puntos[contexto[0].dataIndex].observedAt, true); }, label: function (contexto) { return ` ${contexto.parsed.y.toFixed(1)} °C`; } } } }, scales: { x: { ticks: { maxTicksLimit: 6, color: "#617381", font: { size: 10 } }, grid: { display: false } }, y: { title: { display: true, text: "°C", color: "#617381" }, ticks: { color: "#617381" }, grid: { color: "rgba(97,115,129,.12)" } } } }
  });
}

function cargarChartJs() {
  if (window.Chart) return Promise.resolve(window.Chart);
  if (chartJsPromise) return chartJsPromise;
  chartJsPromise = new Promise(function (resolve, reject) {
    const script = document.createElement("script");
    script.src = "https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js";
    script.async = true;
    script.dataset.meteoChartjs = "home";
    script.onload = function () { window.Chart ? resolve(window.Chart) : reject(new Error("Chart.js no se inicializó")); };
    script.onerror = function () { reject(new Error("No se pudo cargar Chart.js")); };
    document.head.appendChild(script);
  });
  return chartJsPromise;
}

async function cargarHistorico() {
  const mensaje = document.getElementById("historyMessage"); const meta = document.getElementById("historyMeta");
  mensaje.hidden = false; mensaje.textContent = "Cargando histórico disponible…";
  try {
    const datos = await HistoryApi.fetchHistory("hours=24");
    mostrarGraficoHistorico(datos);
    meta.textContent = datos.length ? `Fuente: registros permanentes de Meteo Ituzaingó · inicio disponible: ${formatoHistorico(datos[0].observedAt, true)}.` : "Fuente: registros permanentes de Meteo Ituzaingó.";
  } catch (error) {
    console.error("No se pudo cargar el histórico:", error);
    if (graficoHistorico) { graficoHistorico.destroy(); graficoHistorico = null; }
    document.getElementById("historyChart").hidden = true; mensaje.hidden = false; mensaje.textContent = "Históricos temporalmente no disponibles."; meta.textContent = "La información actual del dashboard continúa disponible.";
  }
}

function iniciarHistoricos() {
  const section = document.querySelector(".historical-section");
  iniciarAlAcercarse(section, function () {
    cargarChartJs().then(cargarHistorico).catch(function (error) {
      console.error("No se pudo cargar Chart.js:", error);
      document.getElementById("historyChart").hidden = true;
      document.getElementById("historyMessage").hidden = false;
      document.getElementById("historyMessage").textContent = "El gráfico histórico no está disponible en este momento.";
    });
  });
}

function formatoResumen(valor, unidad) { return Number.isFinite(valor) ? `${valor.toFixed(1)} ${unidad}` : "Sin datos"; }
function horaResumen(timestamp) { return timestamp ? DateTime.formatTime(timestamp) : "Sin hora disponible"; }
function tarjetaResumen(etiqueta, valor, detalle) { return `<article><span>${etiqueta}</span><strong>${valor}</strong>${detalle ? `<small>${detalle}</small>` : ""}</article>`; }
function narrativaDiaria(data) {
  const inicio = data.temperature && Number.isFinite(data.temperature.min) && Number.isFinite(data.temperature.max) ? `En lo que va del día la temperatura se movió entre ${formatoResumen(data.temperature.min, "°C")} y ${formatoResumen(data.temperature.max, "°C")}.` : "En lo que va del día hay observaciones meteorológicas disponibles.";
  const gust = data.gust && Number.isFinite(data.gust.max) ? ` La ráfaga máxima alcanzó ${formatoResumen(data.gust.max, "km/h")}.` : "";
  const rain = data.precipitation && Number.isFinite(data.precipitation.total) ? data.precipitation.total > 0 ? ` Se acumularon ${formatoResumen(data.precipitation.total, "mm")} de precipitación.` : " No se registraron precipitaciones." : "";
  return `${inicio}${gust}${rain}`;
}
function comparacionDiaria(data, comparison) {
  if (!comparison || !comparison.data) return "";
  const previous = comparison.data; const pieces = [];
  if (Number.isFinite(data.temperature && data.temperature.max) && Number.isFinite(previous.temperature && previous.temperature.max)) pieces.push(`máxima ${data.temperature.max >= previous.temperature.max ? "+" : ""}${(data.temperature.max - previous.temperature.max).toFixed(1)} °C`);
  if (Number.isFinite(data.temperature && data.temperature.min) && Number.isFinite(previous.temperature && previous.temperature.min)) pieces.push(`mínima ${data.temperature.min >= previous.temperature.min ? "+" : ""}${(data.temperature.min - previous.temperature.min).toFixed(1)} °C`);
  if (Number.isFinite(data.precipitation && data.precipitation.total) && Number.isFinite(previous.precipitation && previous.precipitation.total)) pieces.push(`lluvia ${formatoResumen(data.precipitation.total, "mm")} vs. ${formatoResumen(previous.precipitation.total, "mm")}`);
  return pieces.length ? `Comparado con ayer hasta esta hora: ${pieces.join(" · ")}.` : "";
}
function mostrarResumenDiario(result) {
  const status = document.getElementById("dailySummaryStatus"); const cards = document.getElementById("dailySummaryCards"); const coverage = document.getElementById("dailySummaryCoverage"); const narrative = document.getElementById("dailySummaryNarrative"); const comparison = document.getElementById("dailySummaryComparison");
  const data = result.data;
  if (!data) { cards.hidden = true; coverage.hidden = true; narrative.hidden = true; comparison.hidden = true; status.textContent = "No hay observaciones disponibles para el resumen de hoy."; return; }
  const humidity = data.humidity && (Number.isFinite(data.humidity.min) || Number.isFinite(data.humidity.max)) ? `${formatoResumen(data.humidity.min, "%")} – ${formatoResumen(data.humidity.max, "%")}` : "Sin datos";
  const pressure = data.pressure && (Number.isFinite(data.pressure.min) || Number.isFinite(data.pressure.max)) ? `${formatoResumen(data.pressure.min, "hPa")} – ${formatoResumen(data.pressure.max, "hPa")}` : "Sin datos";
  cards.innerHTML = [
    tarjetaResumen("Máxima", formatoResumen(data.temperature && data.temperature.max, "°C"), horaResumen(data.temperature && data.temperature.maxAt)),
    tarjetaResumen("Mínima", formatoResumen(data.temperature && data.temperature.min, "°C"), horaResumen(data.temperature && data.temperature.minAt)),
    tarjetaResumen("Humedad", humidity, "mínima – máxima"),
    tarjetaResumen("Presión", pressure, "mínima – máxima"),
    tarjetaResumen("Viento máximo", formatoResumen(data.wind && data.wind.max, "km/h"), horaResumen(data.wind && data.wind.maxAt)),
    tarjetaResumen("Ráfaga máxima", formatoResumen(data.gust && data.gust.max, "km/h"), horaResumen(data.gust && data.gust.maxAt)),
    tarjetaResumen("Precipitación", formatoResumen(data.precipitation && data.precipitation.total, "mm"), "acumulada hoy")
  ].join("");
  cards.hidden = false; status.textContent = "";
  const from = data.firstObservation ? `Datos disponibles desde ${horaResumen(data.firstObservation)}.` : "";
  coverage.textContent = `${from}${data.coverage && data.coverage.partial ? ` Cobertura parcial: ${data.coverage.percentage} % (${data.observations} observaciones).` : ""}`;
  coverage.hidden = !coverage.textContent;
  narrative.textContent = narrativaDiaria(data); narrative.hidden = false;
  comparison.textContent = comparacionDiaria(data, result.comparison); comparison.hidden = !comparison.textContent;
}
async function cargarResumenDiario() {
  const status = document.getElementById("dailySummaryStatus");
  try { mostrarResumenDiario(await HistoryApi.fetchDailySummary()); } catch (error) { console.error("No se pudo cargar el resumen diario:", error); status.textContent = "Resumen diario temporalmente no disponible."; document.getElementById("dailySummaryCards").hidden = true; document.getElementById("dailySummaryCoverage").hidden = true; document.getElementById("dailySummaryNarrative").hidden = true; document.getElementById("dailySummaryComparison").hidden = true; }
}

function actualizarIndicadorDisponibilidad(status) {
  const indicador = document.getElementById("weatherAvailability");
  const texto = document.getElementById("weatherAvailabilityText");
  if (!indicador || !texto) return;
  const estado = status === "available" ? "live" : status === "stale" ? "stale" : "unavailable";
  const etiqueta = estado === "live" ? "En vivo" : estado === "stale" ? "Desactualizado" : "No disponible";
  indicador.classList.remove("availability-live", "availability-stale", "availability-unavailable");
  indicador.classList.add(`availability-${estado}`);
  texto.textContent = etiqueta;
}

﻿function mostrarDisponibilidadMeteorologica(status, observedAt = null) {
  const label = document.querySelector(".status"); const icon = document.getElementById("statusIcon");
  actualizarIndicadorDisponibilidad(status);
  if (status === "available") return;
  if (status === "stale") { label.textContent = "Datos desactualizados"; icon.className = "fa-solid fa-triangle-exclamation"; valor("actualizacion", `\u00daltima observaci\u00f3n: ${DateTime.formatDateTime(observedAt)} \u00b7 datos hist\u00f3ricos sin actualizar`); return; }
  if (status === "unavailable") { label.textContent = "Sin datos meteorol\u00f3gicos"; icon.className = "fa-solid fa-triangle-exclamation"; valor("actualizacion", "No hay observaciones meteorol\u00f3gicas disponibles"); return; }
  label.textContent = "Datos no disponibles"; icon.className = "fa-solid fa-triangle-exclamation"; valor("actualizacion", "No se pudo actualizar la informaci\u00f3n");
}
async function cargarClima() { try { const respuesta = await fetch(CURRENT_URL); if (!respuesta.ok) throw new Error(`Error HTTP ${respuesta.status}`); const data = await respuesta.json(); const observation = data && (data.observation || data.data); if (!observation || data.sourceStatus === "unavailable") { mostrarConfortNoDisponible("Sin observación meteorológica"); mostrarDisponibilidadMeteorologica("unavailable"); return; } const obs = { metric: { temp: observation.temperature, feelsLike: observation.feelsLike, pressure: observation.pressure, windSpeed: observation.windSpeed, windGust: observation.windGust, precipRate: observation.precipRate, precipTotal: observation.precipTotal, dewpt: observation.dewPoint }, humidity: observation.humidity, winddir: observation.windDirectionDegrees, wxPhraseMedium: observation.weatherCondition, obsTimeUtc: observation.observedAt }; mostrarClima(obs); if (data.sourceStatus === "stale") { marcarConfortDesactualizado(); mostrarDisponibilidadMeteorologica("stale", observation.observedAt); } else mostrarDisponibilidadMeteorologica("available", observation.observedAt); } catch (error) { console.error("No se pudo cargar el clima:", error); mostrarConfortNoDisponible("No se pudo actualizar la información"); mostrarDisponibilidadMeteorologica("error"); } }


cargarClima(); cargarPronosticos(); iniciarImagenesExternas(); iniciarSatelite(); iniciarHistoricos(); cargarResumenDiario(); cargarAlertasSmn(); cargarAvisosLocales();
setInterval(cargarClima, CONFIG.observacionesMs);
setInterval(cargarResumenDiario, CONFIG.resumenDiarioMs);
setInterval(cargarAlertasSmn, 300000);
setInterval(cargarAvisosLocales, 300000);
