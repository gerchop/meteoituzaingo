import { discoverApplicableSat } from "../src/smn-v3-sat-discovery.js";

const makeCap = (id, relevant) => `<alert><identifier>urn:oid:bench:${id}</identifier><sender>smn@smn.gob.ar</sender><sent>2026-12-22T00:00:00-03:00</sent><status>Actual</status><msgType>Alert</msgType><scope>Public</scope><info><event>Tormentas</event><urgency>Future</urgency><severity>Moderate</severity><certainty>Likely</certainty><onset>2026-12-22T01:00:00-03:00</onset><expires>2026-12-22T06:00:00-03:00</expires><area><polygon>${relevant ? "-34.60,-58.80 -34.60,-58.55 -34.80,-58.55 -34.80,-58.80 -34.60,-58.80" : "-40,-70 -40,-69 -41,-69 -41,-70 -40,-70"}</polygon></area></info></alert>`;
const candidates = Array.from({ length: 256 }, (_, index) => ({ index, url: `https://ssl.smn.gob.ar/feeds/CAP/xml_generados/CAP_20261222000000_Tormenta_Llanura_alertas_alertas_${String(index + 1).padStart(3, "0")}.xml` }));
const index = `<html>${candidates.map((item) => `<div class="item"><div class="titulo">Tormentas</div><div class="fecha">Tue, 22 Dec 2026 00:00:00 GMT</div><div class="link"><a href="${item.url}">CAP</a></div></div>`).join("")}</html>`;
await discoverApplicableSat({ maxDocuments: 1, fetcher: async (url) => new Response(url.includes("AR.php") ? index : makeCap(url, false), { status: 200 }) });
for (const limit of [8, 16, 32]) {
  const cpuBefore = process.cpuUsage(), memoryBefore = process.memoryUsage().heapUsed, started = performance.now();
  const result = await discoverApplicableSat({ maxDocuments: limit, fetcher: async (url) => new Response(url.includes("AR.php") ? index : makeCap(url, /_024\.xml$/.test(url)), { status: 200 }) });
  const cpu = process.cpuUsage(cpuBefore);
  console.log(JSON.stringify({ limit, wallMs: Number((performance.now() - started).toFixed(2)), cpuMs: Number(((cpu.user + cpu.system) / 1000).toFixed(2)), heapDeltaKiB: Number(((process.memoryUsage().heapUsed - memoryBefore) / 1024).toFixed(2)), ...result.metrics, found: result.documents.length }));
}
