# SMN-V3-07B — SAT discovery reconstruction

## Evidence boundary

This reconstruction uses the SMN-V3-07 tool transcript and the preserved evidence metadata. The temporary discovery script was deliberately removed after use; therefore its source is reconstructed from the recorded patch and command output, not recovered from disk.

## Chronology of the successful investigation

1. `GET https://ssl.smn.gob.ar/CAP/AR.php` was attempted as XML. The response was HTML, not valid RSS XML.
2. The HTML exposed 256 SAT links under `/feeds/CAP/xml_generados/` and 99 `Tormenta_Llanura` candidates.
3. A textual search over all 99 candidates for `Ituzaingó`, `Morón`, `Hurlingham`, `Tres de Febrero` or `La Matanza` returned no hit. The SAT documents had an empty `areaDesc` and polygon-only geography.
4. A temporary Node script imported `evaluateArea` from `smn-v3-cap.js`, fetched the same official index, iterated the SAT candidates and evaluated every CAP `<area>` against the existing Ituzaingó point and municipal polygon.
5. The geometric pass found the target after 12 CAP candidates. It did not receive the known identifier or suffix as input.
6. The target CAP was fetched twice more to preserve metadata and inspect its geography. Its SHA-256 is `b009bc39d3ce67cec2cef49d478bb8d91ec9b3dd0a7c2ef61dfe6dbaf0f1eadc`.

Recorded localization traffic: four index requests and 113 CAP requests (117 total). There were 99 distinct candidate CAP documents; the excess was caused by the failed textual pass and repeated evidence inspection. The successful geometric pass itself required one index plus 12 CAP requests.

## Reproducible algorithm

`smn-v3-sat-discovery.js` replaces the exploratory repetition with bounded progressive processing:

- parse the official HTML index;
- accept only HTTPS SAT URLs on `ssl.smn.gob.ar`;
- prioritize, but never exclusively require, the `Llanura` generator family;
- use `selectProgressiveCandidates` and persisted per-URL outcomes to avoid repeated downloads;
- process at most 16 CAP documents by default (hard maximum 32);
- parse CAP using the existing SMN V3 parser;
- validate the official sender;
- apply the existing point/municipality geometry engine;
- retain every applicable SAT identity independently;
- stop and expose `Retry-After` on HTTP 429.

Neither identifier, date nor numeric suffix is used as a discovery key.

## Live bounded reproduction — 2026-12-21T22:16:23-03:00

- Requests: 33 (one index plus 32 CAP).
- Index: 182,601 characters.
- CAP transfer: 100,869 characters.
- Candidates advertised: 256.
- Relevant documents: 2.
- Duration: 1,666 ms.
- Known target rediscovered automatically: suffix 35, `municipality_partial`.
- Additional applicable CAP discovered without prior knowledge: suffix 34, `ema_confirmed`.

Both documents belong to the same SAT generation. No later generation was available, so a different-generation proof remains pending.
