import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../../js/dashboard.js", import.meta.url), "utf8");
const start = source.indexOf("function etiquetaSeveridadCap");
const end = source.indexOf("async function cargarAlertasSmn", start);
assert.ok(start >= 0 && end > start, "Los helpers de severidad CAP deben estar aislados en Home.");
const context = {};
vm.createContext(context);
vm.runInContext(source.slice(start, end), context);

assert.equal(context.etiquetaSeveridadCap("Extreme"), "Extrema");
assert.equal(context.etiquetaSeveridadCap("Severe"), "Severa");
assert.equal(context.etiquetaSeveridadCap("Moderate"), "Moderada");
assert.equal(context.etiquetaSeveridadCap("Minor"), "Menor");
assert.equal(context.etiquetaSeveridadCap("Unknown"), "No determinada");
assert.equal(context.etiquetaSeveridadCap(), null);
assert.equal(context.etiquetaSeveridadCap("invalid"), null);
assert.match(context.ayudaSeveridadCap(), /No equivale al nivel amarillo, naranja o rojo/i);
assert.doesNotMatch(source.slice(start, end), /alert\.urgency|alert\.certainty/);

assert.equal(context.estadoFuenteSmn({ sourceStatus: "available", coverage: { status: "verified" }, alerts: [] }).status, "available");
assert.equal(context.estadoFuenteSmn({ sourceStatus: "available", coverage: { status: "verified" }, alerts: [] }).message, "Sin alertas meteorológicas vigentes.");
assert.equal(context.estadoFuenteSmn({ sourceStatus: "available", coverage: { status: "partial" }, alerts: [] }).status, "partial");
assert.equal(
  context.estadoFuenteSmn({ sourceStatus: "available", coverage: { status: "partial" }, alerts: [] }).message,
  "Información oficial con cobertura parcial. No se detectaron alertas locales en la información recibida. Consultá el SMN para confirmar."
);
assert.equal(
  context.estadoFuenteSmn({ sourceStatus: "available", coverage: { status: "partial" }, alerts: [{ id: "known" }] }).message,
  "Información oficial con cobertura parcial."
);
assert.equal(context.estadoFuenteSmn({ sourceStatus: "stale" }).status, "stale");
assert.equal(
  context.estadoFuenteSmn({ sourceStatus: "stale" }).message,
  "La información oficial del SMN está desactualizada; se muestran sólo alertas aún vigentes conocidas."
);
assert.equal(context.estadoFuenteSmn({ sourceStatus: "unavailable" }).status, "unavailable");
assert.equal(context.estadoFuenteSmn({ sourceStatus: "unavailable" }).message, "Servicio de alertas temporalmente no disponible.");

assert.deepEqual(
  JSON.parse(JSON.stringify(context.estadoCanalSmn({ channels: { sat: { enabled: false, status: "disabled", coverage: "unknown" } } }, "sat"))),
  { enabled: false, status: "disabled", coverage: "unknown" }
);
assert.match(context.mensajeCanalSmn("sat", { status: "disabled", coverage: "unknown" }, false), /SAT no disponible/);
assert.match(context.mensajeCanalSmn("sat", { status: "disabled", coverage: "unknown" }, false), /No se pudo verificar/);
assert.match(context.mensajeCanalSmn("acp", { status: "stale", coverage: "partial" }, true), /documentos conocidos/);
assert.match(context.mensajeCanalSmn("acp", { status: "available", coverage: "partial" }, false), /no se puede confirmar la ausencia/i);
assert.equal(context.nombreProductoSmn({ productType: "acp", severity: "Extreme" }), "AVISO A CORTO PLAZO \u2014 SMN");
assert.match(context.nombreProductoSmn({ productType: "sat", officialLevel: "amarillo" }), /NIVEL AMARILLO/);
assert.doesNotMatch(context.nombreProductoSmn({ productType: "acp", severity: "Extreme" }), /amarillo|naranja|rojo/i);
assert.equal(context.alertasSmnVigentes([{ expires: "2026-12-21T12:00:00Z" }, { expires: "2026-12-22T12:00:00Z" }], Date.parse("2026-12-22T00:00:00Z")).length, 1);

assert.match(source, /function nombreProductoSmn/,
  "el frontend distingue SAT, ACP y productos oficiales no identificados");
assert.match(source, /Inicio:.*Vencimiento:/s,
  "el frontend muestra inicio y vencimiento acreditados de forma independiente");
assert.match(source, /hour12: false/,
  "las fechas de alertas se presentan en hora ART con formato de 24 horas");
assert.match(source, /AVISO A CORTO PLAZO/,
  "ACP se identifica sin reutilizar el rotulo SAT");
assert.match(source, /Emisor: Servicio Meteorol\\u00f3gico Nacional/,
  "ACP conserva emisor y distribuidor como conceptos separados");
assert.match(source, /mensajeCanalSmn\(channelName, channel, alerts\.length > 0\)/,
  "una alerta conocida se renderiza junto con el estado degradado de su fuente");
assert.match(source, /alertasSmnVigentes/,
  "los documentos vencidos se filtran localmente antes de renderizar");
assert.doesNotMatch(source, /productType === "acp"[^\n]{0,180}officialLevel/,
  "ACP no deriva nivel SAT desde severidad CAP");

console.log("smn alerts frontend tests: OK (CAP catalog, source freshness and coverage separation)");
