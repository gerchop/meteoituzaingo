# RC16-SMN-DUAL — candidato local

## Alcance

RC16 agrega descubrimiento automático y acotado del índice SAT oficial del SMN como canal complementario de ACP/IFRC. SAT queda desactivado por defecto (`SMN_V3_SAT_ENABLED=false`). No se ejecutaron deploys, migraciones remotas ni consultas D1 productivas.

## Arquitectura

- ACP/IFRC conserva su flujo, estado y disponibilidad actuales.
- SAT consulta `https://ssl.smn.gob.ar/CAP/AR.php`, admite índice HTML o RSS/XML y sólo acepta CAP oficiales bajo `ssl.smn.gob.ar`.
- El descubridor inicial inspecciona hasta 8 candidatos por ciclo (máximo configurable 16), conserva ETag/Last-Modified, deduplica URLs y reanuda desde estado persistente, incluso cuando el índice responde HTTP 304.
- El motor geográfico y CAP existente determina relevancia; no usa sufijos, identificadores o fechas conocidas.
- Los canales comparten el lease/fence global y el cooldown del origen SMN, pero persisten salud, cobertura, métricas y progreso independientes.
- La API agrega `channels.acp` y `channels.sat` sin retirar campos existentes. Una falla SAT no elimina alertas ACP válidas.

## Migración

`0025_add_smn_v3_channel_state.sql` es aditiva. Crea estado por canal porque `0024` no puede representar simultáneamente progreso, disponibilidad, cobertura, inventario cacheado y presupuesto diario independiente de ACP y SAT. No toca observaciones canónicas ni habilita SAT.

## Evidencia local

- Suite completa: PASS.
- Miniflare/D1: persistencia SAT, caché de URL, snapshot, métricas, lease liberado y cooldown compartido ante HTTP 429: PASS.
- Descubrimiento sobre evidencia preservada: encuentra los dos CAP SAT relevantes de la generación 2026-12-21 sin conocer identificador ni sufijo.
- Dry-run Wrangler 4.129.0: PASS; bundle 487555 bytes, gzip informado 109.44 KiB.

## Presupuesto

Benchmark sintético local con índice de 256 candidatos:

| Límite | Requests | CPU local | Pared | CAP bytes | Relevantes |
|---:|---:|---:|---:|---:|---:|
| 8 | 9 | 62 ms | 36.61 ms | 4,576 | 0 |
| 16 | 17 | 31 ms | 27.23 ms | 9,152 | 0 |
| 32 | 33 | 32 ms | 44.26 ms | 18,334 | 1 |

Estas mediciones locales no equivalen a CPU de Workers. Para la prueba inicial se redujo la configuración a 8 CAP, 60 minutos y una reserva persistente conservadora de 216 solicitudes diarias. Cada ciclo reserva 18 solicitudes (índice + 8 CAP, duplicados como margen de una redirección por solicitud) antes de contactar al proveedor y no reintegra capacidad ante fallos, favoreciendo seguridad. Esto limita la prueba a 12 ciclos diarios como máximo. SAT sigue requiriendo medición real antes de quedar estable.

## Activación controlada posterior (no ejecutada)

1. Aplicar `0025` y comprobar tablas/índices sin activar SAT.
2. Publicar RC16 con SAT apagado y verificar ACP, APIs, lease, captura y costos.
3. Con autorización separada, habilitar SAT con límite 8 durante un único ciclo natural.
4. Medir CPU, subrequests, transferencia, 429, progreso y estado del canal.
5. Detener y volver a SAT apagado ante CPU excesiva, lease retenido, 429 persistente o regresión ACP.
6. Sólo ampliar a 16 si la medición real deja margen suficiente.

## Recuperación

La migración `0025` se conserva por ser aditiva. El rollback del Worker vuelve a RC15 con SAT apagado; RC15 ignora las tablas nuevas. No se eliminan tablas ni datos.
