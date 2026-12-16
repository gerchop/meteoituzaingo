# Ejemplos locales de correos EMA

Estos ejemplos se generaron localmente con datos simulados. No se enviaron.

## Interrupción inicial

Asunto: `Meteo Ituzaingó — Interrupción de datos meteorológicos`

```text
Estado actual: datos desactualizados.
Fecha de detección: 1/12/26, 08:00 ART
Última observación válida: 1/12/26, 07:00 ART
Tiempo sin datos: 1 h 0 min
Estado de captura: ERROR.
La captura informó un error; no se atribuye la causa a la estación física.
Identificador del incidente: 2026-12-01T10:30:00.000Z
Meteo Ituzaingó: https://gerchop.github.io/meteoituzaingo/
```

## Interrupción persistente

Asunto: `Meteo Ituzaingó — Interrupción meteorológica persistente`

```text
Estado actual: la interrupción continúa.
Fecha del recordatorio: 1/12/26, 11:00 ART
Última observación válida: 1/12/26, 07:00 ART
Tiempo sin datos: 4 h 0 min
Estado de captura: OK.
No se determinó una causa específica; no se atribuye la interrupción a la estación física.
Identificador del incidente: 2026-12-01T10:30:00.000Z
Meteo Ituzaingó: https://gerchop.github.io/meteoituzaingo/
```

## Recuperación

Asunto: `Meteo Ituzaingó — Servicio meteorológico recuperado`

```text
Estado actual: datos actualizados.
Fecha de recuperación: 1/12/26, 11:01 ART
Nueva observación válida: 1/12/26, 11:00 ART
Duración aproximada del incidente: 3 h 31 min.
Estado de captura: OK.
Identificador del incidente: 2026-12-01T10:30:00.000Z
Meteo Ituzaingó: https://gerchop.github.io/meteoituzaingo/
```
