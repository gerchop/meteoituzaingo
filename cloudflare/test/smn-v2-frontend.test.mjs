import assert from "node:assert/strict";
import { SMN_OFFICIAL_ALERTS_URL, renderSmnV2Alerts, smnCoveragePresentation } from "../src/smn-v2-frontend.js";

class Node {
  constructor(tag) { this.tag = tag; this.children = []; this.textContent = ""; this.className = ""; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
}
const document = { createElement: (tag) => new Node(tag) };
const container = new Node("section");
assert.equal(smnCoveragePresentation("verified").degraded, false);
for (const state of ["partial", "stale", "unavailable"]) assert.equal(smnCoveragePresentation(state).degraded, true);

let rendered = renderSmnV2Alerts(container, { coverage: { status: "partial" }, alerts: [] }, { document, now: 0 });
assert.equal(rendered.coverage, "partial"); assert.equal(rendered.alerts, 0);
assert.ok(container.children.some((node) => node.tag === "a" && node.href === SMN_OFFICIAL_ALERTS_URL));
assert.ok(container.children.some((node) => /No puede confirmarse/.test(node.textContent)));

rendered = renderSmnV2Alerts(container, { coverage: { status: "verified" }, alerts: [] }, { document, now: 0 });
assert.equal(container.children.some((node) => node.tag === "a"), false);
assert.ok(container.children.some((node) => /No hay alertas/.test(node.textContent)));

rendered = renderSmnV2Alerts(container, { coverage: { status: "stale" }, alerts: [{ event: "Viento", onset: "2026-12-02T00:00:00Z", expires: "2026-12-02T06:00:00Z" }] }, { document, now: Date.parse("2026-12-01T23:00:00Z") });
assert.equal(rendered.alerts, 1); assert.ok(container.children.some((node) => node.tag === "article" && node.children.some((child) => child.textContent === "Alerta futura")));
console.log("SMN V2 frontend degraded, verified and future states PASS");
