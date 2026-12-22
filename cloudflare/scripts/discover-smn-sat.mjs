import { discoverApplicableSat } from "../src/smn-v3-sat-discovery.js";

const limitArgument = process.argv.find((value) => value.startsWith("--limit="));
const maxDocuments = Math.max(1, Math.min(Number(limitArgument?.split("=")[1] || 16), 32));
const result = await discoverApplicableSat({ maxDocuments });
console.log(JSON.stringify({ status: result.status, metrics: result.metrics, pending: result.selection?.pending ?? null,
  documents: (result.documents || []).map((document) => ({ identifier: document.identifier, sourceUrl: document.sourceUrl, sent: document.sent,
    msgType: document.msgType, events: document.infos.map((info) => info.event), onset: document.infos.map((info) => info.onset),
    expires: document.infos.map((info) => info.expires), coverage: document.infos.map((info) => info.coverageStatus) })) }, null, 2));
if (!["ok", "partial"].includes(result.status)) process.exitCode = 1;
