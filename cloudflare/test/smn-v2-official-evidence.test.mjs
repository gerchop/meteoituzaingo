import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { rssIdentities } from "../src/smn-alerts.js";
import { parseRssIndex, validateCap } from "../src/smn-v2.js";

const fixture = (name) => new URL(`./fixtures/smn-v2/official-4f1/${name}`, import.meta.url);
const rss = await readFile(fixture("rss-37.xml"), "utf8");
const cap1 = await readFile(fixture("cap-01.xml"), "utf8");
const cap2 = await readFile(fixture("cap-02.xml"), "utf8");

assert.equal(rssIdentities(rss).length, 37, "RC7 parses the archived literal RSS sample");
assert.equal(parseRssIndex(rss).candidates.length, 37, "V2 parses the same archived RSS sample");
assert.equal(validateCap(cap1, { now: Date.parse("2026-12-04T17:26:10Z") }).ok, true);
assert.equal(validateCap(cap2, { now: Date.parse("2026-12-04T17:26:10Z") }).ok, true);

const namespaced = `<rss><channel><rss:item data-version="2"><rss:guid><![CDATA[https://ssl.smn.gob.ar/feeds/CAP/xml_generados/changed.xml]]></rss:guid><rss:pubDate>Fri, 04 Dec 2026 17:00:02 GMT</rss:pubDate></rss:item></channel></rss>`;
assert.equal(rssIdentities(namespaced).length, 0, "RC7 exact-tag parser reproduces the valid-item false negative");
assert.equal(parseRssIndex(namespaced).candidates.length, 1, "V2 accepts namespaces, attributes and CDATA");

assert.throws(() => parseRssIndex(""), /SMN_V2_RSS_INVALID/);
assert.throws(() => parseRssIndex("<html><body>maintenance</body></html>"), /SMN_V2_RSS_INVALID/);
assert.deepEqual(parseRssIndex("<rss><channel></channel></rss>"), { complete: false, candidates: [] }, "V2 accepts an official empty RSS channel as a successful empty index");
assert.throws(() => parseRssIndex("<rss><channel><item><guid>not-a-url</guid></item></channel></rss>"), /SMN_V2_RSS_NO_VALID_ITEMS/);

assert.throws(() => parseRssIndex("<!DOCTYPE x [<!ENTITY e SYSTEM 'file:///x'>]><rss/>"), /SMN_V2_XML_UNSAFE/);
console.log("SMN official 4F.1 evidence and parser differential: PASS");
