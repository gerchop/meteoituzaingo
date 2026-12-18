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

assert.match(source.slice(end, end + 5000), /Date\.parse\(alert\.onset\) > Date\.now\(\) \? "Vigente desde" : "Vigente hasta"/,
  "el frontend distingue alertas futuras de alertas vigentes");
assert.match(source.slice(end, end + 5000), /if \(source\.status !== "available"\)/,
  "una alerta conocida se renderiza junto con el aviso de fuente stale");
assert.doesNotMatch(source.slice(end, end + 5000), /geographicEvidence.*ema|ema.*geographicEvidence/i,
  "la cobertura municipal parcial no se presenta como confirmaciÃ³n puntual de la EMA");

console.log("smn alerts frontend tests: OK (CAP catalog, source freshness and coverage separation)");
