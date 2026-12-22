const text = (value) => typeof value === "string" ? value.trim() : "";

export const SMN_PRODUCT = Object.freeze({ SAT: "sat", ACP: "acp", UNKNOWN: "unknown" });

export function classifySmnProduct({ sourceUrl, urgency, certainty } = {}) {
  let pathname = "";
  try { pathname = new URL(text(sourceUrl)).pathname.toLowerCase(); } catch {}
  if (pathname.includes("/feeds/cap/avisocortoplazo/")) return SMN_PRODUCT.ACP;
  if (pathname.includes("/feeds/cap/xml_generados/") || pathname.includes("/feeds/cap/oladecalor/")) return SMN_PRODUCT.SAT;
  // Timing alone is insufficient to assign an official product family.
  // It is retained only as technical context for unknown official documents.
  void urgency; void certainty;
  return SMN_PRODUCT.UNKNOWN;
}

export function officialSatLevel({ productType, severity } = {}) {
  if (productType !== SMN_PRODUCT.SAT) return null;
  return ({ Moderate: "amarillo", Severe: "naranja", Extreme: "rojo" })[text(severity)] || null;
}

export function projectSmnProduct(document = {}) {
  const productType = classifySmnProduct(document);
  return { productType, officialLevel: officialSatLevel({ productType, severity: document.severity }) };
}
