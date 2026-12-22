import assert from "node:assert/strict";
import { classifySmnProduct, officialSatLevel, projectSmnProduct, SMN_PRODUCT } from "../src/smn-v3-product.js";

const satUrl = "https://ssl.smn.gob.ar/feeds/CAP/xml_generados/CAP_20261221210937_Tormenta_Llanura_alertas_alertas_35.xml";
const acpUrl = "https://ssl.smn.gob.ar/feeds/CAP/avisocortoplazo/2026_12_21_2351_cap_es.xml";

assert.equal(classifySmnProduct({ sourceUrl: satUrl }), SMN_PRODUCT.SAT);
assert.equal(classifySmnProduct({ sourceUrl: acpUrl }), SMN_PRODUCT.ACP);
assert.equal(classifySmnProduct({ sourceUrl: "https://ssl.smn.gob.ar/feeds/CAP/otro.xml", urgency: "Immediate", certainty: "Observed" }), SMN_PRODUCT.UNKNOWN);
assert.equal(officialSatLevel({ productType: "sat", severity: "Moderate" }), "amarillo");
assert.equal(officialSatLevel({ productType: "sat", severity: "Severe" }), "naranja");
assert.equal(officialSatLevel({ productType: "sat", severity: "Extreme" }), "rojo");
assert.equal(officialSatLevel({ productType: "acp", severity: "Severe" }), null, "ACP never inherits a SAT color");
assert.deepEqual(projectSmnProduct({ sourceUrl: satUrl, severity: "Unknown" }), { productType: "sat", officialLevel: null });

console.log("SMN V3 product classification: PASS (SAT/ACP/unknown and accredited SAT levels)");
