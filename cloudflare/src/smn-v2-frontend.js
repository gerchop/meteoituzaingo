export const SMN_OFFICIAL_ALERTS_URL = "https://www.smn.gob.ar/alertas";

export function smnCoveragePresentation(sourceStatus) {
  if (sourceStatus === "verified") return { status: "verified", degraded: false, message: "No hay alertas meteorológicas oficiales vigentes para Ituzaingó." };
  if (sourceStatus === "partial") return { status: "partial", degraded: true, message: "La cobertura oficial del SMN es parcial; pueden existir alertas todavía no incorporadas." };
  if (sourceStatus === "stale") return { status: "stale", degraded: true, message: "La información oficial del SMN está desactualizada; se muestran sólo alertas conocidas aún vigentes." };
  return { status: "unavailable", degraded: true, message: "La fuente oficial del SMN no está disponible temporalmente." };
}

export function renderSmnV2Alerts(container, data, { document = globalThis.document, now = Date.now() } = {}) {
  if (!container || !document) throw new Error("SMN_V2_FRONTEND_CONTAINER_REQUIRED");
  const coverage = smnCoveragePresentation(data?.coverage?.status || data?.sourceStatus);
  const alerts = Array.isArray(data?.alerts) ? data.alerts.filter((alert) => Number.isFinite(Date.parse(alert.expires || "")) && Date.parse(alert.expires) > now) : [];
  const nodes = [];
  if (coverage.degraded) {
    const notice = document.createElement("p"); notice.className = "advisory-help"; notice.textContent = coverage.message; nodes.push(notice);
  }
  for (const alert of alerts) {
    const article = document.createElement("article");
    const title = document.createElement("strong"); title.textContent = `ALERTA OFICIAL DEL SMN — ${alert.event || "Alerta meteorológica"}`;
    const validity = document.createElement("p"); const future = Number.isFinite(Date.parse(alert.onset || "")) && Date.parse(alert.onset) > now;
    validity.textContent = future ? "Alerta futura" : "Alerta vigente";
    article.append(title, validity); nodes.push(article);
  }
  if (!alerts.length) {
    const empty = document.createElement("p");
    empty.textContent = coverage.status === "verified" ? coverage.message : "No puede confirmarse la ausencia de alertas mientras la cobertura esté degradada.";
    nodes.push(empty);
  }
  if (coverage.degraded) {
    const link = document.createElement("a"); link.href = SMN_OFFICIAL_ALERTS_URL; link.target = "_blank"; link.rel = "noopener noreferrer"; link.textContent = "Consultar alertas en el sitio oficial del SMN"; nodes.push(link);
  }
  container.replaceChildren(...nodes);
  return { coverage: coverage.status, alerts: alerts.length };
}
