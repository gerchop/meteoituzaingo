# SMN-V3-09 — validación productiva controlada

Fecha: 2026-12-22.

## Resultado

- Infraestructura RC16 con SAT apagado: PASS.
- Adquisición automática SAT: BLOCKED por HTTP 429 del primer documento CAP.
- Validación funcional con alerta SAT real: pendiente.
- Estado productivo final: RC16 activo con ACP operativo y SAT desactivado.

## Migración

- `0025_add_smn_v3_channel_state.sql` aplicada correctamente.
- Bookmark anterior: `00008f49-0000000a-00005149-f59628aca6e5bed95201a955e4708e7f`.
- RC15 permaneció compatible después de la migración.

## Versiones

- Compatibilidad SAT apagado: `089b8c08-9aa9-49e3-b012-57c3e62111ac`.
- Prueba SAT límite 8: `170268b9-ea16-44b5-abbb-c63c8881b98c`.
- Estado final SAT apagado: `80c5ee87-1974-4163-8378-0a0213c31a17`.

## Primer ciclo SAT natural

- Inicio: `2026-12-22T17:25:21.229Z`.
- Resultado: `cooldown` por HTTP 429 del primer CAP.
- Índice: accesible; 281 candidatos.
- Solicitudes realizadas: 2 (índice + primer CAP).
- CAP examinados: 1.
- Relevantes: 0.
- Pendientes: 273.
- Transferencia informada: 205751 bytes.
- Duración interna SAT: 1524 ms.
- Invocación completa: 3894 ms de pared, 26 ms CPU, outcome `ok`.
- D1: 17 consultas, 581 filas leídas y 8 escritas reportadas como lower bound.
- Reserva diaria: 18/216.
- Lease: liberado.

El criterio de detención se aplicó inmediatamente. No hubo reintentos, aumento de límites ni cambio de infraestructura. SAT fue desactivado en el siguiente despliegue.

## Continuidad

ACP se ejecutó con éxito antes y después del despliegue RC16. Captura, EMA, incremental y APIs públicas permanecieron operativos. La prueba no acredita adquisición SAT ni justifica publicar el frontend 1.20.0.

## Corrección posterior incorporada

El tratamiento de `Retry-After: 0` ahora aplica un piso conservador de 15 minutos. SAT permanece desactivado, por lo que la corrección no genera nuevas solicitudes.
