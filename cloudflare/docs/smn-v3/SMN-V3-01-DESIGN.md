# SMN V3 — snapshot de alertas oficiales vigentes

## Alcance

Prototipo local, desactivado y sin integración con `index.js`, cron, D1 remoto o frontend. El baseline productivo permanece en SMN V2.

## Flujo

`RSS oficial -> candidatos CAP nuevos -> validación CAP -> cobertura trivalente -> reducción ordenada -> snapshot atómico -> API local`

El RSS anual observado es un índice parcial de publicaciones: no está acreditado como inventario completo. Un RSS vacío, parcial, inválido, una respuesta 429 o una falla de red actualizan exclusivamente el estado de la fuente y nunca eliminan alertas conocidas.

## Frecuencia recomendada

Inicio conservador: cada dos horas (12 RSS/día), sin solapamiento con SMN V2.

| RSS/día | latencia máxima nominal | evaluación |
|---:|---:|---|
| 4 | 6 h | demasiado lenta para alertas próximas |
| 6 | 4 h | económica, pero lenta |
| 12 | 2 h | recomendada inicialmente |
| 24 | 1 h | mayor exposición a 429 sin evidencia de necesidad |
| adaptativa | variable | diferir hasta acreditar comportamiento estable |

Cada ciclo realiza como máximo un RSS condicional y descarga únicamente versiones CAP desconocidas. Presupuesto inicial: 12 RSS/día y máximo 4 CAP nuevos por ciclo (48 CAP/día como techo operativo, no objetivo). Un 429 detiene el origen y respeta `Retry-After`, sin reintento inmediato. ETag/Last-Modified se conservan si el proveedor los entrega; no se asume que los soporte.

## Persistencia

La migración aditiva local `0024` separa estado de fuente, snapshot público, tombstones y versiones procesadas. El store implementado comprueba lease/fence V3, registra versiones válidas, aplica Update/Cancel sólo si `sent_at` es posterior, reemplaza el snapshot activo acotado y actualiza generación/estado de fuente mediante un único batch D1.

Una respuesta incompleta nunca vacía el snapshot. Los tombstones impiden reactivación por mensajes antiguos. Las alertas vencen por su `expires` oficial al proyectarse, sin extender vigencia.

## Geografía

Se reutiliza exclusivamente el punto EMA acreditado de SMN V2 (`-34.655,-58.667`) y, en una implementación futura, el límite municipal ya versionado. La decisión es `confirmed`, `not_applicable` o `indeterminate`, utilizando polígonos (incluido borde), círculos y geocódigos oficiales. `areaDesc` es informativo y nunca la única prueba negativa.

## API y transición

La proyección puede conservar el contrato de `/api/alerts`: `alerts`, `sourceStatus` y última sincronización. Si no hay alertas conocidas y la fuente está indisponible, debe devolver verificación `unknown`, no afirmar “sin alertas”. Visitantes leen sólo D1/cache local.

Transición propuesta: migración aditiva -> Worker con V3 apagado -> verificación de servicios -> habilitación de V3 mediante el selector único (V2 deja de recibir sincronizaciones aunque su flag quede preservado para rollback) -> observación de episodio real -> frontend posterior si fuera necesario. Rollback: apagar V3 para que el selector vuelva a V2; no borrar tablas V3 ni tocar la cuarentena histórica.

## Coste estimado

Por ciclo normal: 1 subrequest RSS, 1–3 lecturas puntuales D1 y 0 escrituras con 304/sin novedades. Con novedades: hasta 4 CAP y un batch atómico acotado. API pública: una consulta indexada al snapshot, cacheable. Son estimaciones de diseño, no mediciones D1 reales.

## Evidencia y limitaciones

Existen fixtures RSS/CAP oficiales preservados del 04/12/2026 y fixtures sintéticos. No existe en el repositorio evidencia CAP/RSS preservada del episodio del 17/12/2026, por lo que no puede acreditarse ni reproducirse ese caso real. Las pruebas locales demuestran semántica, no funcionamiento productivo. La aceptación final exige un episodio oficial real aplicable a Ituzaingó.

## Riesgos residuales

- RSS parcial puede omitir un documento nuevo; V3 no puede inventarlo.
- Geografía sin geometría/geocódigo queda indeterminada.
- Límites y soporte condicional del proveedor no están publicados/acreditados.
- Falta acreditar migración/despliegue controlados y un episodio oficial real antes de considerar productivo V3.
- El techo de 4 CAP/ciclo podría diferir documentos durante ráfagas; debe observarse antes de ajustar.
