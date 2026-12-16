# Construcción reproducible de RC4-EMA

Base verificada: `D:\Projects\MeteoItuzaingo\releases\RC3-SMN`.

Bundle base RC3-SMN SHA-256: `763123112D08BF1AA38D30F11D8C3DB33D0B7896554D8B61CD7057EECDFAB51F`.

La release se construye copiando RC3-SMN sin `node_modules`, cachés ni artefactos temporales, y superponiendo exclusivamente la integración EMA documentada en `INTEGRATION.md`, su configuración deshabilitada por defecto, sus pruebas y esta documentación.

El bundle definitivo se genera sin publicar mediante:

```powershell
npx.cmd wrangler deploy --dry-run --config .\wrangler.jsonc --outdir .\dist
```

Validaciones obligatorias previas: `npm.cmd test`, pruebas especializadas P1-C7/Hito 5/SMN, `node --check`, `git diff --check` y las pruebas EMA. `SHA256SUMS.txt` permite verificar cada archivo entregado.

La configuración de publicación mantiene los cuatro crons de RC3-SMN y `EMA_EMAIL_NOTIFICATIONS_ENABLED = "false"`. No contiene secretos.
