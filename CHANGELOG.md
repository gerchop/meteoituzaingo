# Changelog

## v1.20.0 / Backend v1.22.0 - RC16-SMN-DUAL (candidato local)

- Integra un descubridor SAT oficial opt-in sobre `ssl.smn.gob.ar/CAP/AR.php`, con selección territorial conservadora, caché condicional, progreso persistente, límites estrictos y respeto de `Retry-After`.
- Mantiene ACP/IFRC y SAT como canales independientes: un fallo SAT no invalida alertas ACP vigentes ni convierte indisponibilidad en ausencia de alertas.
- Agrega la migración aditiva `0025` para estado, métricas y progreso por canal; no modifica observaciones meteorológicas ni activa SAT por sí sola.
- SAT queda desactivado por defecto. La prueba local acredita funcionalidad y límites de subrequests, pero no acredita todavía el presupuesto de CPU de Cloudflare Free; su activación requiere una prueba controlada autorizada en infraestructura real.

## Backend v1.21.0 - RC15-SMN-IFRC

- Incorpora adquisiciÃ³n automÃ¡tica opt-in de alertas oficiales SMN normalizadas por IFRC Alert Hub, con procedencia estricta, geografÃ­a municipal, Alert/Update/Cancel, referencias, alertas futuras y vencimiento.
- Mantiene fuentes mutuamente excluyentes, intervalo persistente, timeout, cooldown por origen, lease/fencing y cobertura territorial conservadora; no agrega migraciones, crons, consultas por visitante ni cambios de frontend.
- Conserva frontend y producto 1.19.0, contrato API 1 y compatibilidad de esquema 0001-0024.

## v1.19.0 - Notificaciones operativas EMA

- Activa en `RC11-EMA` las notificaciones por correo para incidentes EMA nuevos, después de validar un único envío real y limpiar de forma controlada el outbox histórico.
- Conserva captura, incremental, P1-C7, SMN V2, Meteored, Social, APIs, bindings, secretos y los cuatro crons existentes; no incorpora migraciones ni cambios de esquema.
- Mantiene envío acotado, idempotencia, ownership y presupuesto del outbox; no reenvía eventos históricos y el plan Resend continúa siendo gratuito.

## v1.18.1 - Estado SMN con disponibilidad y cobertura independientes

- Corrige la semÃ¡ntica de `/api/alerts`: una consulta oficial reciente ya no se presenta como desactualizada sÃ³lo porque el RSS parcial no permite acreditar cobertura completa.
- Expone cobertura `verified` o `partial` de forma compatible, sin eliminar los campos anteriores ni agregar consultas D1.
- El dashboard distingue fuente actualizada con cobertura parcial, informaciÃ³n realmente desactualizada y servicio indisponible; conserva alertas vigentes conocidas y el enlace oficial del SMN.
- Backend `RC10-SMN-STATUS`, contrato API `1`, esquema compatible `0001-0021`; sin migraciones, fuentes, crons ni cambios de frecuencia.

## v1.18.0 - Plataforma pública consolidada y versionado permanente

- Publica el dashboard validado con confort térmico corregido, disponibilidad coherente, pronósticos Meteored, alertas SMN V2 e históricos completos.
- Incorpora versionado visible y accesible del producto y frontend; el detalle consulta bajo demanda la versión real del backend mediante `/api/version`.
- Mantiene las APIs meteorológicas, frecuencias de actualización, proveedores, crons y costos operativos existentes. No se añaden consultas recurrentes ni publicidad.
- Backend compatible: RC9-VERSIONING, contrato API `1`, esquema compatible hasta `0021`.
- Limitación conocida: la cobertura SMN permanece `unverified` cuando el índice oficial parcial no permite acreditar ausencia completa de alertas.

## v1.16.6 - Local thunderstorm advisory temporal fix

- Los Avisos Locales de Tormentas normalizan los intervalos Meteored con su inicio real (`end - 1 h` cuando no existe `start`) y agrupan los slots 34/35 en episodios contiguos, sin unir huecos ni cortar un episodio al cruzar medianoche.
- Si hourly fresco y utilizable cubre una fecha, sólo los episodios en curso o futuros sostienen el aviso; los episodios totalmente terminados ya no mantienen «Aviso vigente». `startsAt` y `endsAt` reflejan los episodios relevantes y la respuesta agrega su lista sin romper consumidores existentes.
- Si hourly está ausente o no es utilizable, se conserva el fallback diario; una señal de Mañana no desaparece sólo porque hourly aún no cubre esa fecha. No cambian D1, schema, crons, proveedores, cache Meteored, SMN/CAP, otras familias, Social, EMA, UV, históricos, radar, satélite ni Blogger.

## v1.16.5 - Forecast duplicate-today UI cleanup

- El resumen de Índice UV previsto conserva el máximo, categoría y texto de Hoy. La lista secundaria ahora renderiza sólo fechas posteriores a la fecha local actual de `America/Argentina/Buenos_Aires`; empieza en Mañana y no se basa en la posición del arreglo.
- El pronóstico extendido no cambia: su único grid diario no tiene un resumen destacado de Hoy que duplicar, por lo que conserva Hoy y los demás días disponibles.
- Sin cambios a datos Meteored, caché, Worker/API, D1, crons, SMN, Avisos Locales, Social, EMA, históricos, radar, satélite ni Blogger.

## v1.17.1 - Blogger LAB Foundation

- Se cerró la fundación aislada de Blogger LAB en `meteoituzaingolab.blogspot.com`, con tema Contempo Light, acceso privado para autores, HTTPS activo y exclusión de listado e indexación. El Blogger productivo permanece congelado y sin cambios.
- La personalización nativa del LAB fija la identidad editorial aprobada: fondo `#f2f7fa`, superficies `#ffffff`, color principal `#1976b9`, cabecera compacta de 220 px y título de 36 px. El CSS adicional, aplicado manualmente mediante el personalizador de Blogger, usa selectores comprobados del XML de Contempo para el gradiente `#0c3b66` a `#1976b9`, tarjetas, sidebar secundaria, búsqueda, footer y responsive nativo; también corrige el contraste de PageList sobre superficie clara.
- Se configuró navegación desde el LAB hacia las rutas públicas existentes de GitHub Pages y se publicó una única entrada de prueba. La dirección es sólo LAB → GitHub Pages: GitHub Pages no enlaza al LAB y su baseline funcional v1.16.2 no se modificó.
- Se conservaron Buscar, Cabecera, Páginas, Entradas, Archivo, Etiquetas, Denunciar abuso y Atribución; se retiraron los gadgets opcionales permitidos por Blogger. AdSense1 y AdSense2 permanecen como widgets Contempo bloqueados y sin uso: no se configuraron, ocultaron ni modificaron por XML o CSS.
- La validación visual desktop y en móvil real aprobó navegación, hamburger/drawer, búsqueda, legibilidad, adaptación y ausencia de overflow horizontal. El backup XML baseline del LAB queda reservado exclusivamente para rollback del LAB.
- No hubo cambios de código funcional, dashboard, históricos, Worker, D1, CORS, crons, proveedores, Search Console, Analytics, AdSense, `ads.txt` ni CMP.

## v1.16.4 - SMN CAP fast-path persistence hotfix

- La vía rápida CAP deja de depender de que los URLs hayan sido descubiertos en el mismo tick. Cada cohorte persistida de descubrimiento se identifica de forma técnica por `first_seen_at`; no se presenta como una semántica o clasificación emitida por el SMN.
- Mientras una cohorte tenga más de cuatro CAP pendientes y reintentables, puede recibir cuatro selecciones distribuidas en cada turno de fast-path, aun después de reiniciar o desplegar el Worker. Las posiciones ya procesadas se excluyen; las ejecuciones posteriores distribuyen sobre las pendientes restantes.
- Las cohortes grandes pendientes rotan de manera determinista usando el contador persistido `scan_generation`; la cuota regular conserva al menos cuatro oportunidades FIFO. Se registran cohorte seleccionada, pendientes de cohorte, cupos FIFO y cobertura rápida restante.
- Se preservan lote ocho, concurrencia tres, timeout ocho segundos, sin migraciones, crons, visitas que inicien consultas SMN, cambios a geolocalización CAP, colores SAT, Avisos Locales o Blogger.

## v1.16.3 - SMN CAP ingestion backlog latency hotfix

- La ingesta CAP conserva el máximo de ocho descargas por cron, concurrencia tres y timeout de ocho segundos, pero ya no inspecciona una generación RSS nueva grande únicamente en orden léxico. Cuatro cupos realizan una muestra distribuida en el orden publicado por RSS y los otros cuatro conservan el progreso FIFO de la cola existente.
- La muestra distribuida incluye los extremos de una generación superior a cuatro CAP; por ello un CAP al final del RSS recibe oportunidad de inspección en el primer tick, sin afirmar que toda geometría relevante pueda detectarse inmediatamente antes de descargar el CAP.
- Se agrega observabilidad acotada al evento `smn_ingestion`: `newlyDiscovered` y `fastPath`, además de los contadores existentes de procesados, fallos y pendientes.
- No hay cambios de esquema, migraciones, crons, fuentes alternativas, scraping, consultas SMN iniciadas por visitantes, inferencia de aplicabilidad geográfica desde RSS ni inferencia de color SAT desde severidad CAP. Blogger permanece fuera de este hotfix.

## v1.16.2 - Reproductor satelital mobile

- Se corrige el estado del botón de la secuencia CONAE: en v1.16.1 el texto podía indicar `Reproducir` por no existir timer mientras el booleano interno seguía activo; al pulsarlo se invertía a detenido. El reproductor ahora separa autoplay, intención explícita del usuario, disponibilidad de cuadros, visibilidad de sección/pestaña y timer efectivo.
- Play guarda y ejecuta inmediatamente la intención del usuario cuando existen dos o más cuadros y la sección es visible. Si los cuadros aún no están listos, la intención persiste y se inicia al llegar el segundo cuadro. Pausa detiene el timer y desactiva el autoplay; salida/retorno al viewport y visibilidad de pestaña pausan/reanudan sin perder un Play solicitado.
- `prefers-reduced-motion` sigue bloqueando sólo la autoanimación. Un usuario que pulsa Reproducir explícitamente puede iniciar la secuencia y conserva los controles manuales.
- Se agrega una prueba determinística de la máquina de estados del reproductor: avance, vuelta al primer cuadro, timer único, un cuadro insuficiente, intención pendiente, viewport, visibilidad de documento y movimiento reducido. No cambian CSS, sizing, lazy loading, proveedores, Worker, D1, migraciones, crons ni funcionalidades meteorológicas.

## v1.16.1 - Corrección de medios y animación satelital

- Se corrige la regresión visual de Radar y Satélite en tablet/escritorio: la reserva móvil conserva las proporciones reales, mientras que desde 620 px ambos componentes recuperan una altura contenida y responsiva de `clamp(240px, 40vw, 420px)`, equivalente al límite visual de la v1.15. Las imágenes siguen usando `object-fit: contain`, sin recorte ni desborde horizontal.
- Se separan la precarga diferida de la secuencia CONAE (400 px antes del viewport) y su visibilidad real para animar. La animación sólo arranca con dos o más cuadros, visibilidad parcial real (`threshold: 0.01`), pestaña visible y sin `prefers-reduced-motion`; se pausa fuera de pantalla o al ocultar la pestaña y se reanuda automáticamente al volver.
- El ciclo de animación ahora tiene operaciones explícitas de inicio/detención y nunca conserva más de un timer. Los controles de reproducción, anterior/siguiente y actualización se preservan; con movimiento reducido los cuadros siguen disponibles para navegación manual.
- Se mantienen sin cambios Chart.js e historial diferidos, radar y satélite lazy, franja activa, accesibilidad, protección de carreras históricas, fuentes y reducción de red inicial de v1.16. No se modificaron Worker, D1, migraciones, crons, proveedores, Meteored, PWS, EMA, Resend, Social, alertas SMN, avisos locales, UV, SEO ni Blogger.

## v1.16 - UX mobile y carga inicial

- Home ya no incluye Chart.js en su ruta inicial. El gráfico compacto y su consulta de 24 horas se inicializan una sola vez al aproximarse la sección histórica al viewport; si el script no carga, el resto del dashboard continúa disponible con un mensaje discreto.
- Radar ClimaSurGBA y la secuencia CONAE GOES-19 se difieren hasta aproximarse a sus secciones. Conservan proveedor, controles, frecuencia de actualización y comportamiento posterior a la primera carga. La animación satelital se pausa fuera del viewport y no inicia automáticamente cuando el usuario prefiere reducir movimiento; los controles manuales se mantienen.
- Se reservan las proporciones reales del radar (casi cuadrada) y satélite CONAE (900×620), más una reserva moderada para pronóstico diario y UV, para reducir cambios de layout sin crear skeletons ni datos simulados.
- Home incorpora una franja compacta tras el hero sólo cuando hay alertas oficiales SMN y/o Avisos Locales activos. Cada enlace lleva a su sección completa y conserva explícitamente la distinción entre fuente oficial y aviso local.
- Se mejoró la adaptación mobile con encabezados que pueden envolver, controles de aproximadamente 44 px y foco visible. Se eliminó el `aria-live` global del contenido principal para no anunciar refrescos periódicos completos.
- Históricos cancela las solicitudes relevantes anteriores al cambiar período o fecha, impidiendo que respuestas antiguas sobrescriban la selección actual. No cambian endpoints, cálculos ni datos.
- Inter deja de cargarse mediante `@import`: Home e Históricos usan preconnect y stylesheet explícito con `display=swap`. Font Awesome mantiene su carga estable actual.
- No hubo cambios a Worker, D1, migraciones, crons, proveedores, cuota Meteored, PWS, EMA, Resend, Social, SMN/CAP, lógica meteorológica, Analytics, SEO ni monetización.

## v1.15 - Índice UV previsto

- Home incorpora una tarjeta ambiental independiente, **Índice UV previsto**, alimentada únicamente por `daily.days[].uv_index_max` de la caché diaria Meteored ya publicada por `GET /api/forecast/daily`.
- La tarjeta muestra para Hoy ART el máximo UV previsto, su categoría (`Bajo`, `Moderado`, `Alto`, `Muy alto` o `Extremo`) y una lista compacta de días disponibles. La fecha se resuelve en `America/Argentina/Buenos_Aires`, nunca por posición del array.
- La clasificación conserva el decimal original: `<3` Bajo, `3–<6` Moderado, `6–<8` Alto, `8–<11` Muy alto y `>=11` Extremo. Valores ausentes, no numéricos, negativos o no finitos se omiten; `0` sigue siendo válido.
- Si no existe un máximo daily usable para Hoy, el módulo informa de forma aislada que la información UV no está disponible. No se infiere UV de hourly, Weather.com, PWS ni de otro proveedor, y no se presentan lecturas como actuales u observadas.
- Meteo Ituzaingó no posee sensor UV local: el valor no se persiste en históricos ni se deriva de radiación solar. No hubo cambios a Worker, D1, migraciones, crons, secretos, proveedores, llamadas Meteored, cuota, alertas SMN, avisos locales, Social, EMA ni Resend; el presupuesto se mantiene en 12 requests Meteored diarios. Se agregaron pruebas determinísticas de categorías decimales, validación y selección temporal ART.

## v1.14 - Avisos locales por altas temperaturas y viento

- `GET /api/advisories` incorpora las familias independientes **Altas temperaturas** y **Viento**, junto a Bajas temperaturas y Tormentas. Cada una conserva `evaluationStatus` técnico y `publicStatus` (`active`, `no_advisory`, `unavailable`) del contrato v1.13.5.
- Altas temperaturas usa exclusivamente máximas daily Meteored cacheadas para hoy y mañana ART: `>=34 °C` activa Información local y `>=36 °C` Atención local. La evidencia se consolida por fecha y el mayor nivel prevalece. El trigger daily es autónomo: una caché hourly ausente, parcial o no apta no lo invalida.
- La sensación térmica de altas temperaturas es descriptiva exclusivamente. Sólo se muestra dentro de un dayPart horario completo y válido si temperatura `>26 °C`, humedad `>40 %`, ST superior a temperatura y diferencia `>=3 °C`; no activa ni cambia el nivel del aviso.
- Bajas temperaturas conserva íntegramente umbrales, target y niveles previos. Cuando existe una racha horaria ya válida, la evidencia agrega mínimo de ST de la racha, temperatura asociada, inicio, fin y cantidad de slots para explicar el aviso sin cambiar su decisión.
- Viento usa sólo slots Meteored horarios futuros, frescos, únicos y consecutivos: Información con sostenido `>=30 km/h` por dos horas o ráfaga `>=45 km/h`; Atención con sostenido `>=45 km/h` por dos horas o ráfaga `>=60 km/h`. Dirección es contextual; daily y PWS no disparan esta familia.
- Home presenta las cuatro familias en el orden Bajas temperaturas, Altas temperaturas, Tormentas y Viento, con iconografía Font Awesome y texto específico por familia. Social Forecast, CAP/SMN, Home hourly, crons, D1, secretos y la cuota Meteored no cambian.
- Los niveles son categorías operativas locales de Meteo Ituzaingó y no equivalen a SAT, SAT-TE, colores ni severidad oficial del SMN. No se realizan fetches Meteored desde avisos: el presupuesto permanece en 12 requests normales por día.

## v1.13.5 - DayParts sociales y estados públicos de avisos locales

- Social clasifica cada slot Meteored por el inicio real de su intervalo en `America/Argentina/Buenos_Aires`: usa `hours[].start` si es válido y, en el payload actual de intervalos horarios, deriva el inicio desde `end - 1 h`. Así el intervalo 23:00→00:00 pertenece a la noche del día de inicio y se recuperan Madrugada, Mañana, Tarde y Noche con la exigencia original de 6/6 slots.
- El generador Social continúa siendo D1/cache-only: no se añadieron fetches, retries, crons ni ciclos. El presupuesto normal permanece en seis ciclos pareados, doce requests Meteored por día.
- `GET /api/advisories` conserva los estados técnicos internos (`partial`, `insufficient_data`, `advisory`) y añade por familia `evaluationStatus` junto a un `publicStatus` estable: `active`, `no_advisory` o `unavailable`. Una evaluación parcial sin trigger se presenta como «Sin aviso»; errores reales o payloads corruptos se presentan como «Información temporalmente no disponible».
- Home consume la proyección pública genérica y añade una aclaración discreta sobre el significado de «Sin aviso». LOW_TEMP, Tormentas, PWS, SMN, CAP, EMA, Resend, Home hourly y los umbrales existentes no cambian.

## v1.13.4 - Presentación de severidad CAP oficial

- La ingesta incremental CAP conserva ahora en cada `public_payload_json` aplicable los campos oficiales originales `severity`, `urgency` y `certainty`, sin migración, backfill ni solicitudes adicionales al SMN.
- Home muestra, cuando `severity` es reconocida, una línea neutral «Severidad CAP» con el catálogo CAP 1.2: `Extreme` → Extrema, `Severe` → Severa, `Moderate` → Moderada, `Minor` → Menor y `Unknown` → No determinada. Los valores ausentes o no reconocidos no agregan una línea visual.
- La ayuda accesible aclara que severidad CAP no equivale a los niveles amarillo, naranja o rojo del SAT. No se aplican colores SAT, no se altera el título de alerta oficial y `urgency`/`certainty` se preservan sólo para consumidores futuros de API.
- Updates publican exclusivamente la severidad de su payload vigente; Cancels y versiones superseded continúan excluidos por la consolidación v1.13.3. Sin cambios a crons, D1 schema, Meteored, Social, Avisos locales, PWS, EMA o Resend.

## v1.13.3 - Consolidación CAP SMN y horario de fin de día

- Se corrigió la consolidación pública de CAP SMN sin borrar historial: `<references>` del SMN identifica la emisión base, mientras que el `identifier` de una variante geográfica puede añadir un componente final separado por punto. La consulta D1 ahora reconoce tanto la coincidencia exacta como esa variante documentada y compara vencimientos como instantes, no como texto con offsets distintos; una versión `Update` o `Cancel` suprime correctamente las versiones anteriores de su cadena incluso si llegaron fuera de orden.
- La corrección no usa heurísticas de fenómeno, horario, texto, intensidad ni colores. Las alertas CAP independientes permanecen independientes; las áreas/períodos distintos de la versión vigente también se conservan.
- La auditoría de CAP real encontró `severity=Moderate` para Tormentas y Viento, pero ningún parámetro CAP explícito de nivel SAT ni evidencia oficial suficiente para equipararlo a amarillo. Por seguridad no se añadió nivel, color ni texto SAT inferido; Home conserva el fallback de alerta oficial sin nivel.
- Home puede publicar el pronóstico horario mientras exista al menos un slot futuro real, válido y único en D1. La regla se aplica sólo a la presentación hourly: Social, Avisos locales, scheduler, caché, cuota y consultas Meteored no cambian.
- No se agregaron migraciones, crons, proveedores, requests Meteored, scraping SAT ni cambios a PWS, EMA, Resend o Avisos locales.

## v1.13.2 - Ingesta incremental de alertas CAP SMN

- Se reemplazó el procesamiento público truncado del RSS CAP por una ingesta incremental persistida en D1. La causa raíz era el antiguo `slice(0, 40)`: el feed oficial observado contenía 190 items y los CAP aplicables de Tormentas y Viento estaban en las posiciones 76 y 163.
- El nuevo cron SMN aislado procesa el RSS completo como identidades URL/GUID, descarga como máximo ocho CAP por tick, con tres conexiones concurrentes y timeout individual de ocho segundos. No hay fan-out iniciado por visitantes.
- `GET /api/alerts` pasa a ser D1-only, mantiene `Cache-Control: public, max-age=300` y conserva el contrato público. Updates y Cancels CAP se relacionan persistentemente para impedir que versiones antiguas reaparezcan aun si llegan fuera de orden.
- No se añadieron fuentes externas, scraping SAT, Worker Paid, D1 adicional, ni cambios a PWS, Meteored, Social, EMA, Resend, Avisos locales o frontend.

## v1.13.1 - Resiliencia del pronóstico social a medianoche

- El scheduler Meteored pasa a slots ART 00/04/08/12/16/20, conserva seis ciclos y 12 requests normales diarios; el cron físico, lease y backoff no cambian.
- El cron social se ejecuta a las 00:11 ART y sigue leyendo exclusivamente D1.
- Social distingue `complete`, `partial` e `incomplete`; cobertura parcial no describe dayParts incompletos.
- Daily válido puede producir «Pronóstico general para hoy» como fallback parcial, sin inventar períodos horarios ni ampliar la política de símbolos Social.

## v1.13 - Avisos locales multifamilia y tormentas

- `GET /api/advisories` incorpora el contrato extensible `families` con Bajas temperaturas y Tormentas, conservando `advisories`, `sourceStatus` y `evaluation` para consumidores existentes.
- La familia Tormentas se activa exclusivamente con `daily.days[].symbol` 34 o 35 del catálogo JSON v1 documentado de Meteored: tormenta con cielo parcialmente nuboso o cubierto. Los símbolos 10/11 (tormenta seca) y 38/39 (tormenta con granizo) quedan validados pero reservados, sin activar avisos.
- El aviso local de tormentas es solamente `information`, evalúa hoy y mañana en `America/Argentina/Buenos_Aires` y requiere un daily capturado hace ocho horas o menos. `expires_at` upstream no se utiliza como vigencia meteorológica.
- Daily basta para activar el aviso; hourly sólo puede añadir evidencia de madrugada, mañana, tarde o noche cuando está disponible y fresco. Lluvia, POP, ráfagas, PWS y radar no activan, desactivan ni elevan el aviso.
- Home pasa a mostrar «Avisos locales» como filas responsive por familia, con estados Sin aviso, Aviso vigente y Sin datos suficientes, detalle no oficial expandido en contexto y un único disclaimer. Alertas oficiales SMN permanece separado.
- No se agregaron migraciones, crons, consultas Meteored, cambios de cuota, ni cambios a Social, EMA, Resend, SMN o la política horaria pública v1.12.4.

## v1.12.4 - Pronóstico horario stale utilizable

- El pronóstico horario separa ahora frescura y utilidad temporal: con cuatro o más slots horarios futuros reales, únicos y válidos, Home puede publicar `STALE_USABLE` aunque la actualización supere doce horas. Sólo se entregan slots futuros, ordenados y limitados a doce.
- Con menos de cuatro slots futuros, el estado es `EXHAUSTED` y comunica que el pronóstico horario está temporalmente sin actualización reciente, sin mostrar tarjetas pasadas ni confundirlo con un error técnico.
- Se añadió una guardia de integridad para `start` y `end` epoch ms: rechaza payload vacío, malformado, incoherente o con timestamps anormalmente lejanos. La política diaria, Social, Avisos, D1, cron, lease, backoff y presupuesto Meteored no cambian.

## v1.12.3 - Control de cuota y resiliencia Meteored

- Se corrigió el agotamiento de cuota confirmado por `HTTP 429`: el cron existente sigue ejecutándose cada diez minutos, pero ahora sólo agenda un ciclo pareado `hourly` + `daily` cada cuatro horas. El presupuesto normal es de 6 ciclos y 12 requests diarios, con margen frente al límite documentado de 50.
- Las rutas públicas de pronóstico, la generación social automática/manual y los avisos leen exclusivamente la caché válida de D1; una visita no puede iniciar un fetch a Meteored.
- Se añadió estado persistente de scheduler con lease atómico, próximo refresh y backoff. Un 429 evita pedir `daily`, respeta `Retry-After` cuando exista o aplica 24 horas conservadoras; 401/403, 5xx y red también quedan protegidos contra tormentas de reintentos.
- El último payload válido se conserva sin fingir vigencia: Home recibe metadata `cache.stale` y muestra discretamente la hora de su última actualización. El límite de presentación stale es 12 h para horario y 48 h para diario.
- Se agregó la migración no destructiva `0005_create_meteored_refresh_state.sql`; su bootstrap espera 24 horas antes del primer intento, para no reintentar la cuota agotada inmediatamente después del deploy.

## v1.12.2 - Modelo temporal de Avisos Meteo Ituzaingó

- Los avisos distinguen ahora `targetLocalDate`, `evaluationPeriod`, `evidencePeriods`, `displayValidity` dinámico y `temporalPrecision` (`daily` u `hourly`). Los campos `startsAt` y `endsAt` permanecen como compatibilidad, pero dejan de comunicar una duración meteorológica para evidencia diaria.
- Home presenta evidencia diaria como «Jornada prevista: [fecha en ART]», sin inferir madrugada ni mostrar el límite 00:00→00:00 como período. La evidencia horaria puede comunicar madrugada, mañana, tarde, noche, todo el día y cruces de medianoche.
- Se añadió una utilidad temporal genérica en ART reutilizable por futuros evaluadores, sin incorporar nuevas familias meteorológicas ni alterar umbrales, política de jornada objetivo o rol confirmatorio de PWS.
- La sensación térmica mínima sólo se muestra cuando están disponibles los seis slots horarios válidos, únicos y continuos de 00:00–05:59 ART; en cobertura incompleta se omite sin exponer diagnósticos técnicos al visitante.
- No se agregaron consultas Meteored, infraestructura, D1, migraciones, crons, secrets ni proveedores.

## v1.12.1 - Avisos locales y mantenimiento Meteored

- La mínima prevista usa el pronóstico diario de la jornada objetivo; ya no depende de 18 horas futuras del payload horario anclado al día calendario.
- La sensación térmica usa exclusivamente las seis horas completas de 00:00–05:59 ART; su falta de cobertura no invalida una mínima diaria válida.
- `/api/advisories` separa fuente diaria, horaria y PWS, e informa `advisory`, `no_advisory` o `partial`. Sigue sin llamar Meteored.
- El cron existente de diez minutos mantiene el cache Meteored cerca del vencimiento con errores aislados de captura/EMA. No se agregaron Worker, tablas, migraciones, crons ni secretos; consumo estimado ~14/50 requests por día.

## v1.12 - Avisos locales por bajas temperaturas

- Se retiró la consulta directa del navegador a Weather.com y su credencial embebida. Home ahora obtiene la observación actual desde `GET /api/current`, que lee exclusivamente la última fila de D1; la key existente no se rotó y permanece sólo como secret del Worker.
- `/api/current` ahora declara fuente `d1` y estado `available`, `stale` o `unavailable`, conserva `data` por compatibilidad y no hace solicitudes meteorológicas adicionales. El refresco de Home pasó de 150 segundos a cinco minutos, coherente con la captura de diez minutos.
- Se añadió `GET /api/advisories`, separado de las Alertas Oficiales SMN, para evaluar avisos automáticos no oficiales de bajas temperaturas.
- El endpoint lee exclusivamente el pronóstico horario vigente ya cacheado en D1, las dos últimas observaciones y el estado EMA; no solicita Weather.com ni Meteored, no añade cron, tablas, migraciones ni secretos.
- Se incorporaron las categorías propias `information` (mínima prevista ≤4 °C) y `attention` (mínima prevista ≤2 °C o sensación ≤0 °C durante dos horas consecutivas con temperatura ≤10 °C). La categoría `attention` prevalece para evitar duplicados.
- La observación PWS sólo confirma un aviso predictivo cuando EMA está `FRESH` y `OK`, existen dos lecturas recientes y continuas, y ambas cumplen el criterio térmico. No puede originar avisos por sí sola.
- Home incorpora «Condiciones locales destacadas» con el producto «Avisos Meteo Ituzaingó», disclaimer permanente y estados diferenciados para ausencia válida de avisos y cobertura insuficiente. No se usan niveles, colores ni lenguaje oficial del SMN.
- Quedan fuera de alcance condición sostenida, calor, viento, precipitación, tormentas, heladas, visibilidad, presión y cualquier recomendación sanitaria.

## v1.11 - pendiente de deploy

- Se añadió localmente el monitor de frescura EMA con estados independientes de datos y captura, umbral de 30 minutos, incidentes determinísticos y outbox idempotente; no fue desplegado ni configurado para enviar correos.
- Se incorporó una migración pendiente para el estado singleton y las notificaciones, junto con pruebas determinísticas de stale, recuperación, recordatorio y retry simulado.

## v1.10 - 2026-09-09

- El generador social ahora analiza madrugada, mañana, tarde y noche en `America/Argentina/Buenos_Aires`, fusionando únicamente mañana/tarde normales con la misma condición validada.
- Se incorporaron POP, precipitación horaria acumulada sólo con cobertura completa, ráfagas relevantes, sensación térmica y reglas editoriales documentadas para fresco/frío, calor y «Ventoso», sin solicitudes Meteored adicionales.
- Se corrigió la semántica social de `symbol` 5, 12 y 13 según la validación JSON v1: «Cubierto» y lluvia débil; no se generan «chaparrones».
- Los símbolos no auditados no reciben condición inventada y se registran una vez por ejecución. La descripción de cielo requiere ahora al menos 60 % de horas con símbolos JSON v1 validados; una minoría conocida no representa un período mayoritariamente desconocido. Una lista centralizada mantiene prohibidos fenómenos no validados, incluidos tormentas, granizo, niebla, heladas, severidad y lluvia intensa.

## v1.9.1 - 2026-09-08

- Se corrigió CORS en `GET /api/alerts`: las respuestas frescas y cacheadas del módulo SMN ahora reutilizan la política centralizada del Worker y permiten la consulta pública desde GitHub Pages.
- Se preservan el cuerpo, `Content-Type` y `Cache-Control` de la respuesta de alertas; los errores controlados ya utilizaban el mismo helper. No se modificaron feed, CAP, parser, caché, D1, crons, frontend ni la lógica que interpreta `alerts: []` como ausencia válida de alertas.

## v1.9 - 2026-09-07

- Se integraron alertas meteorológicas oficiales del SMN mediante descubrimiento HTML del feed oficial, RSS/CAP XML seguro, Cache API y filtro point-in-polygon para Ituzaingó.
- Se agregó `GET /api/alerts` y un módulo compacto en Home; sin alerta local informa el estado correcto sin confundirlo con nivel verde.
- No se interpretan ni muestran amarillo, naranja, rojo, verde o `severity` CAP.

## v1.8.4 - 2026-09-06

- Se recuperaron de forma controlada 114 observaciones reales de WeatherCloud para el hueco comprendido entre `2026-09-05T20:49:18.000Z` y `2026-09-06T15:40:01.000Z`, sin actualizar, borrar, reemplazar ni alterar registros existentes.
- La importación conserva UTC, normaliza el formato numérico regional, registra temperatura, sensación, punto de rocío, humedad, presión, viento, ráfaga y dirección; lluvia e intensidad permanecen en 0 mm y 0 mm/h según el CSV original.
- Se excluyeron deliberadamente dos filas posteriores al hueco seguro. La verificación final confirmó 114 timestamps recuperados únicos, continuidad de 10 minutos y la captura automática posterior activa.
- Se añadió una herramienta administrativa reproducible de preview/aplicación idempotente y el informe de auditoría `docs/WEATHERCLOUD_RECOVERY_2026-09.md`; no se modificó Worker, cron, frontend, secretos ni diseño.

## v1.8.3 - 2026-09-06

- Se restauró la captura histórica automática haciendo explícita la asignación de cada cron en `scheduled()`: `*/10 * * * *` captura Weather.com en D1 y `1 3 * * *` genera el pronóstico social. Ambos triggers permanecen activos en el mismo Worker.
- Se validaron capturas consecutivas reales posteriores al deploy, sin rellenar el hueco de cobertura anterior. El resumen diario vuelve a informar datos disponibles y cobertura parcial.

## v1.8.2 - 2026-09-05

- Se corrigió la lectura de CSRF en el panel privado: el login devuelve `csrf` en la raíz del JSON y el frontend ya no intenta acceder a un objeto `data` inexistente.
- Se incorporó restauración de sesión con endpoint privado y CSRF validado para que una recarga mantenga el panel y sus operaciones protegidas, sin modificar secrets ni el contrato de login.

## v1.8.1 - 2026-09-05

- Se corrigió el JavaScript servido por el panel privado: un salto de línea real dentro de una cadena de `redes.js` impedía que el navegador analizara el script y, por lo tanto, no registraba el login.
- El escape se corrigió en la fuente `socialScript()` del Worker. El recurso publicado valida con Node, la contraseña correcta devuelve `200` y la incorrecta devuelve `401`.

## v1.8 - 2026-09-05

- Se incorporó un generador diario y determinístico de pronóstico para redes, basado en datos reales horarios y diarios de Meteored, con texto breve de mañana/tarde, noche, viento, mínimas/máximas y enlace al blog; no publica en ninguna red social.
- Se añadió el panel privado same-origin del Worker con login, sesión temporal firmada, CSRF, limitación básica de intentos, edición, regeneración, copia por publicación e historial de hasta 30 pronósticos.
- Se creó la migración no destructiva para pronósticos, caché Meteored y límites de login; `forecast_date` es único para que la generación diaria sea idempotente.
- Meteored se trasladó a un proxy cacheado del Worker y su credencial dejó de viajar en el dashboard público. Se agregó el cron `1 3 * * *` para las 00:01 de Argentina y se conservó la captura `*/10 * * * *`.

## v1.7.1 - 2026-09-05

- Se corrigieron los endpoints de estadísticas que podían finalizar con `error code: 1102` de Cloudflare Workers y provocar el mensaje de indisponibilidad aunque D1 tuviera datos reales.
- La conversión UTC a calendario `America/Argentina/Buenos_Aires` ahora se memoriza por día UTC durante cada agregación, evitando ejecutar `Intl` por cada observación. Se conservan el timezone, la metodología de lluvia, los contratos JSON y la agregación en backend.
- Se verificó la hidratación publicada de meses `2026-08` y `2026-09`, el año `2026`, las estadísticas parciales de septiembre, el año en curso, todo el histórico y ambos gráficos diarios.

## v1.7 - 2026-09-05

- Se añadió en `historicos.html` una capa de estadísticas reales por mes, año y «Desde el inicio», con opciones derivadas de D1, extremos con fecha/hora argentina, medias registradas, humedad, presión, racha máxima, lluvia, día más lluvioso, días con precipitación, observaciones y cobertura.
- Se incorporaron `GET /api/statistics/info` y `GET /api/statistics`: el Worker agrega datos y devuelve sólo resultados y series diarias compactas para Chart.js; no se descargan registros masivos al navegador ni se crean tablas, índices, D1, Worker o cron nuevos.
- Los acumulados de período y el día más lluvioso reutilizan la metodología validada de lluvia diaria de v1.6. Las comparativas de meses/años en curso usan el mismo tramo transcurrido del período anterior; sin cobertura suficiente se informa la limitación y la lluvia se expresa como diferencia absoluta.
- El bloque pasó a llamarse «Récords de la estación» y suma el día más lluvioso, siempre delimitado desde el inicio real del histórico. Los resultados no se presentan como climatología oficial.
- Se documentaron metodología, cobertura, límites y contratos en `STATISTICS.md`, `HISTORY_API.md`, `DAILY_SUMMARY.md`, `README.md` y `AI_INSTRUCTIONS.md`.

## v1.6.1 - 2026-09-04

- Se retiró de Home el bloque local «Registros recientes», que resumía una ventana parcial de `localStorage` y podía contradecir los extremos diarios de D1.
- «Resumen de hoy» queda como única referencia visible de máximas, mínimas, ráfaga, humedad, presión, lluvia, horarios y cobertura del día argentino.
- Se renombró el encabezado público a «Resumen diario», sin cambiar cálculos, endpoint, precipitación, tendencias de cabecera ni servicios meteorológicos.

## v1.6 - 2026-09-04

- Se incorporó el resumen meteorológico diario basado en observaciones reales de Cloudflare D1: máximas, mínimas, horas de extremos, humedad, presión, viento, ráfaga, lluvia y cobertura.
- La Home muestra una frase local determinística y compara hoy hasta ahora con ayer hasta la misma hora; el resumen de Históricos reutiliza el selector de fecha y presenta los extremos diarios disponibles.
- Se agregó `GET /api/daily-summary`, con límites de día en `America/Argentina/Buenos_Aires`, validación de datos y consultas acotadas al rango diario.
- La precipitación diaria se calcula desde `precip_total` con primera lectura, diferencias consecutivas y manejo de reinicios; no se suman acumulados completos.
- Se documentaron metodología, API, cobertura, limitaciones y uso editorial futuro sin crear servicios, bases ni tareas nuevas.

## v1.5 - 2026-08-28

- Se reforzó el SEO técnico de Dashboard e Históricos con títulos, descripciones, canonical, Open Graph, Twitter Cards, favicon y datos estructurados `WebSite`/`WebPage` válidos en HTML estático.
- Se añadieron `sitemap.xml` y `robots.txt` en la raíz de GitHub Pages, exclusivamente con las dos páginas públicas canónicas.
- Se mejoró la semántica de cabecera y footer, la navegación interna crawlable, el texto descriptivo mínimo y el foco visible sin cambiar la identidad gráfica.
- Radar y satélite conservan carga diferida y ahora declaran decodificación asíncrona para reducir trabajo de renderizado no crítico.
- Se documentaron Search Console, seguridad de credenciales, preparación responsable de AdSense y la integración final recomendada con Blogger; no se instalaron anuncios, verificaciones, `ads.txt`, contadores ni servicios pagos.

## v1.4 - 2026-08-24

- Se incorporó Cloudflare Web Analytics mediante el beacon oficial para `dashboard.html` e `historicos.html`, sin cambios visuales ni funcionales en los servicios meteorológicos.
- Se centralizaron el Site Token público por host y el cargador no bloqueante; el beacon se añade una sola vez por documento y se excluye en `localhost`, `127.0.0.1` y `::1`.
- Se documentaron métricas, privacidad técnica, limitaciones de eventos personalizados, compatibilidad futura con Blogger y consideraciones previas a una eventual monetización.
- No se instrumentaron eventos personalizados, no se creó contador público y no se usaron D1, Worker, cron ni datos de visitantes propios para analítica.

## v1.3.4 - 2026-08-23

- Se corrigió el parser temporal del pronóstico horario Meteored y se restauró la visualización de franjas futuras.
- La selección utiliza el epoch real de `end` en milisegundos, ordena las horas válidas y conserva hasta 12 futuras, incluido el cruce de medianoche.
- Se mantuvieron cache, expiración y consumo de Meteored sin peticiones adicionales del cambio.

## v1.3.3 - 2026-08-23

- Se corrigió la selección del pronóstico horario: «Próximas horas» muestra hasta 12 franjas futuras según el instante actual de Ituzaingó.
- El filtrado usa el timestamp `end` real de Meteored, atraviesa correctamente la medianoche y mantiene el formato de 24 horas.
- La lista se recalcula localmente al comenzar una nueva hora usando el pronóstico cacheado, sin solicitudes Meteored adicionales.

## v1.3.2 - 2026-08-23

- Se corrigió la conversión UTC → `America/Argentina/Buenos_Aires` en las exportaciones CSV.
- Las exportaciones de 24 h, 7 d y 30 d ahora muestran fecha y hora local argentina en formato de 24 horas.
- Las exportaciones y consultas por fecha respetan exactamente el día calendario argentino mediante un rango UTC semiabierto.

## v1.3.1 - 2026-08-23

- Se corrigió el mapeo entre los períodos visuales y los parámetros válidos de exportación CSV (`24h`, `7d`, `30d`).
- La exportación CSV ahora se descarga de forma controlada sin abandonar la página de Históricos, con estado de carga y manejo de errores.
- Se corrigió la exportación de 24 horas, 7 días, 30 días y fecha personalizada.

## v1.3 - 2026-08-23

- Se añadieron comparativas de 24 h, 7 días y 30 días contra el período anterior equivalente, calculadas en Cloudflare D1.
- Se incorporaron resumen diario narrativo y por indicadores, consulta de una fecha real, gráficos actualizables sin recargar y exportación CSV UTF-8 con BOM.
- Se añadieron récords de temperatura, ráfaga, presión y humedad desde el inicio real de la base D1, junto con información de primera, última y total de observaciones.
- Se ampliaron los endpoints históricos del Worker existente con validación estricta de períodos y fechas; no se modificaron D1, cron, la captura ni las fuentes meteorológicas.

## v1.2.1 - 2026-08-20

- Se corrigió la carga de «Temperatura registrada» en Home: ahora solicita explícitamente las últimas 24 horas mediante el mismo cliente de API utilizado por Históricos.
- Se unificó el acceso a la API histórica en `js/history-api.js` y se eliminó la referencia residual a un período inexistente que convertía un error interno en un falso aviso de indisponibilidad.
- Se corrigieron los tooltips: la dirección del viento se muestra una sola vez y exclusivamente en el gráfico de viento y ráfagas.
- Se centralizó el formato de fecha y hora en `js/datetime-utils.js`, con `es-AR`, `America/Argentina/Buenos_Aires` y reloj de 24 horas en Home, pronóstico, radar, satélite e históricos.

## v1.2 - 2026-08-20

- Se incorporó `historicos.html`, una página dedicada con gráficos reales de temperatura, humedad, presión, viento/ráfagas e intensidad de precipitación.
- Se añadió navegación de retorno al tiempo actual y una previsualización compacta de temperatura de 24 horas con enlace a todos los históricos desde la home.
- Se reutiliza una consulta por período (24 h, 7 d, 30 d), con caché en memoria de diez minutos y agregación horaria existente para períodos largos.
- Se agregó `/api/history/info` para informar la fecha real de inicio del histórico y su cantidad de observaciones.
- El acumulado de lluvia se calcula únicamente como diferencias entre lecturas consecutivas de `precip_total`; no se suman acumulados repetidos.

## v1.1 - 2026-08-19

- Se implementó el histórico permanente real mediante Cloudflare Worker + D1, sin sustituir las observaciones actuales de Weather.com en el dashboard.
- Se creó la captura programada cada 10 minutos con inserción idempotente, timestamps UTC, migración versionada e índice temporal.
- Se incorporó la API propia `/api/current`, `/api/history`, `/api/stats/today` y `/api/stats/daily`, con parámetros validados y CORS configurado para GitHub Pages.
- Se añadió la sección responsive «Temperatura registrada» con gráfico de datos reales, selector 24 horas / 7 días / 30 días, conversión horaria a Argentina y fallback controlado.
- Se mantiene la cuota inicial de Cloudflare Workers Free + D1 Free; no se activaron servicios pagos ni se añadieron secretos al repositorio.

## v1.0 - 2026-08-17

- Se incorporó un registro temporal local de observaciones de la estación, con expiración a 24 horas y un máximo de 96 muestras por dispositivo.
- Se añadieron tendencias de temperatura y presión en la cabecera; se muestran únicamente con una muestra válida a aproximadamente 30 o 60 minutos.
- Se incorporó el indicador de confort, Humidex, índice de calor y wind chill cuando las condiciones observadas permiten aplicar cada fórmula.
- Se añadieron registros recientes locales (máximos/mínimos de temperatura, humedad, presión y ráfagas), correctamente identificados como datos del dispositivo.
- La precipitación ahora diferencia intensidad actual y acumulado; viento incluye velocidad, rumbo cardinal y grados.
- Se creó una sección condicional de condiciones destacadas basada exclusivamente en observaciones locales y umbrales configurables.
- El pronóstico diario ahora traduce el código `symbol` de Meteored a un estado meteorológico profesional, sustituyendo la leyenda genérica «Pronóstico Meteored» sin aumentar consultas.
- Se reforzaron metadatos Twitter, foco visible y protección contra overflow horizontal, sin alterar la identidad visual.
- Se documentó la arquitectura futura de históricos, la preparación para monetización y la analítica futura sin incorporar backend, anuncios ni tracking.

## v0.11 - 2026-08-17

- Se eliminó completamente el mapa meteorológico, Leaflet, sus recursos CDN, controles, listeners y estilos exclusivos para retirar una función con problemas persistentes sin afectar el dashboard.
- Se sustituyó la fuente satelital activa CX2SA por el visor oficial HTTPS de CONAE GOES-19.
- Se incorporó una animación real de seis imágenes de Argentina, inicialmente en Infrarrojo de Onda Larga, con producto seleccionable (Infrarrojo, Visible Banda 2, RGB Microfísica nocturna y Vapor de agua).
- Se añadieron controles de reproducir/pausar, cuadro anterior/siguiente y actualización independiente; la secuencia se renueva cada 30 minutos, según la frecuencia del producto seleccionado en CONAE.
- Se muestra el timestamp UTC provisto por CONAE, atribución visible y un estado de disponibilidad controlado sin interferir con radar, observaciones ni pronósticos.
- Se ajustó el visor satelital para móvil, tablet y escritorio sin cambiar la identidad visual existente.

## v0.10 - 2026-08-15

- Se integró Meteored para los pronósticos horario y extendido de Ituzaingó: muestra datos reales, 12 horas iniciales y 5 días, con caché local gobernada por `expiracion`.
- Se añadió un radar visible de Ezeiza mediante `radarProvider`, con actualización independiente cada 10 minutos, cache busting y botón de actualización manual.
- Se incorporó la sección de imagen satelital y su `satelliteProvider`; se informa la indisponibilidad en GitHub Pages/Blogger HTTPS porque la fuente CX2SA solo respondió por HTTP.
- Se reconstruyó el mapa Leaflet con centro y zoom configurables, teselas OpenStreetMap sin límites locales, botón «Volver», popup con datos reales y redimensionamiento ante cambios de tamaño u orientación.
- Se eliminó el polling de pronósticos no autorizado de Weather.com; Meteored se consulta solo cuando vence su caché.
- Se documentaron las fuentes provisionales, la estrategia de caché y las limitaciones de licencia y contenido mixto.

## v0.9.5 - 2026-08-13

- Se reconstruyó la inicialización de Leaflet: mosaico base optimizado, zoom nativo, botón de retorno, marcador accesible, popup moderno y ajuste de tamaño mediante `ResizeObserver` y `invalidateSize`.
- Se eliminó CSS responsive duplicado sin cambiar la identidad visual.
- Se mejoró el aviso de pronóstico para especificar que el bloqueo es la falta de autorización del endpoint de Weather.com.
- Se auditó OpenWeather y se documentó como fuente complementaria potencial, sin integrar credenciales ni sustituir Weather.com como fuente de la estación.
- Se descartó el radar de ClimaSurGBA: su licencia CC BY-NC-SA no permite el futuro uso comercial y su visor de Ezeiza informa imagen desactualizada.
- Se creó `ARCHITECTURE.md` con una propuesta GitHub Pages + Azure Functions + Azure Table/Blob Storage para históricos propios.

## v0.9 - 2026-07-19

- Se auditó Weather.com/Weather Underground y Weathercloud; se incorporó `DATA_SOURCES.md` con endpoints, autenticación, licencias, resultados de autorización y funcionalidades pendientes.
- Se verificó que la clave actual autoriza las observaciones PWS actuales, pero devuelve `401` para históricos rápidos, históricos de 7 días, históricos por fecha e índice UV. No se habilitaron gráficos ni datos simulados.
- El pronóstico conserva la integración oficial de Weather.com y comunica la limitación de licencia cuando los endpoints de pronóstico no están habilitados.
- Se configuró el zoom inicial del mapa y se garantiza que el popup de la estación se sincronice aun si la observación llega antes de que Leaflet termine de inicializarse.
- Se añadieron metadatos Open Graph, robots y datos estructurados `WeatherStation` para mejorar SEO técnico sin alterar la interfaz.
- No se integraron radar, calidad del aire, alertas, astronomía ni capas satelitales: requieren productos/licencias no autorizados o una fuente compatible con monetización que no está disponible actualmente.

## v0.8 - 2026-07-19

- Se amplió el renderizado de pronósticos de Weather.com para incluir probabilidad de lluvia y velocidad de viento por hora; el extendido ahora muestra probabilidad de precipitación junto a mínima, máxima, icono y descripción.
- Se identificó visualmente la fuente de los pronósticos cuando los endpoints de Weather.com estén autorizados.
- Se mantiene el aviso de indisponibilidad cuando la clave no autoriza los productos de pronóstico, sin emplear datos simulados.
- No se integró una alternativa gratuita: Open-Meteo y RainViewer restringen sus capas gratuitas a usos no comerciales, incompatibles con la futura monetización prevista para el sitio.
- El mapa Leaflet ahora tiene marcador profesional de la estación, popup actualizado con datos locales y control para volver a centrarlo.
- Se documentó la limitación del radar: el SMN no publica una integración de radar documentada para terceros, por lo que no se incorporaron capas no autorizadas ni imágenes estáticas.

## v0.7 - 2026-07-18

- El estado actual usa `wxPhraseMedium`, `wxPhraseLong` o `wxPhraseShort` cuando la estación lo informa; se añadió una clasificación de respaldo basada en precipitación, humedad y viento.
- Se sustituyó la tarjeta de radiación solar por punto de rocío, obtenido de la API o calculado con la fórmula de Magnus.
- Se incorporaron secciones responsive de pronóstico horario (12 horas) y extendido (5 días), conectadas a los endpoints oficiales v3 de Weather.com.
- Los pronósticos solo se muestran cuando la clave dispone de autorización para esos productos; en caso contrario se informa claramente sin usar datos simulados.
- Se incorporó un mapa de ubicación con Leaflet y OpenStreetMap, compatible con GitHub Pages y Blogger.
- Se preparó la sección de radar meteorológico para conectar una fuente pública en una próxima versión; todavía no incluye capas de radar por no haber una fuente abierta validada en esta implementación.

## v0.6 - 2026-07-18

- Rediseño completo del dashboard con una cabecera y jerarquía visual renovadas.
- Diseño responsive creado con enfoque móvil primero.
- Tarjetas de condiciones modernizadas y agregado de la lectura de ráfagas.
- Corrección de textos UTF-8 y reemplazo de emojis por iconos de Font Awesome.
- Mejoras de accesibilidad, estados de carga/error y manejo seguro de datos incompletos.
