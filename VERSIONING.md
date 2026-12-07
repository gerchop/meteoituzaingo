# Versionado de Meteo Ituzaingó

La versión pública sigue `MAJOR.MINOR.PATCH`:

- `MAJOR`: cambio incompatible de producto o contrato público.
- `MINOR`: nueva funcionalidad compatible.
- `PATCH`: corrección compatible sin nueva funcionalidad pública.
- `RC`: identificador interno de una release candidata del backend; no reemplaza la versión pública.

Fuentes de autoridad:

- `js/version.js`: versión exacta del frontend publicado y build público.
- `GET /api/version`: versión efectiva del backend desplegado, release RC, metadata oficial del Worker y compatibilidad declarada.
- `CHANGELOG.md`: historial de versiones públicas acreditadas.

La interfaz consulta `/api/version` sólo cuando el usuario abre el detalle de versión, como máximo una vez por carga. Un fallo del endpoint no bloquea ninguna función meteorológica.
