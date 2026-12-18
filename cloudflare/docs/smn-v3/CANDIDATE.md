# RC13-SMNV3 — candidato preproductivo

## Identidad

- Base: `518938b67611414eb27c1f0dca136be6e43be382` (RC12-ECO05).
- Backend candidato: `1.20.0`.
- Producto/frontend: `1.19.0`, sin cambios.
- Esquema candidato: `0001-0024`.
- Configuración final: SMN V3 activado y SMN V2 desactivado.
- La transición productiva usa versiones temporales con V3 apagado y una barrera con ambos motores apagados antes de activar V3.

## Garantías locales

- Un único selector elige V2 o V3; nunca ambos realizan sincronizaciones externas.
- El cron existente se conserva. V3 sólo acepta el slot `HH par:05 UTC`, doce veces al día.
- Máximo cuatro CAP por ciclo, sin reintentos inmediatos.
- Lease/fence independiente de V2, batch atómico y rechazo de writers obsoletos.
- Snapshot conocido persiste ante 429, red, RSS vacío/parcial y reinicios.
- API pública sólo consulta D1 local y mantiene el contrato de frontend 1.19.0.
- La migración 0024 es aditiva y no activa V3.

## Despliegue propuesto — no ejecutado

1. Snapshot productivo, salud y recuperación RC12.
2. Aplicar exclusivamente 0024 mediante Wrangler D1.
3. Desplegar temporalmente RC13 con V2 activo y V3 apagado para verificar compatibilidad.
4. Desplegar una barrera temporal con V2/V3 apagados y esperar el drenaje completo del lease V2.
5. Desplegar la configuración final con V2 apagado y V3 activo.
6. Observar sincronizaciones naturales; el selector impide llamadas simultáneas V2/V3 y ambos motores comparten el cooldown del origen.
7. No acreditar V3 hasta observar una alerta oficial real aplicable a Ituzaingó.

## Recuperación

Apagar `SMN_V3_ENABLED` restaura la selección de SMN V2. La migración 0024 permanece porque es aditiva; no se borran snapshots V3, tablas V2, cuarentena ni descartes terminales. RC12-ECO05 sigue siendo recovery lógico compatible una vez aplicada 0024 porque no consulta las tablas nuevas.

## ECO-06

Evidencia suministrada, no equivalente a una jornada UTC certificada:

- D1 detallado: aproximadamente 1,19 M rows read; tarjeta general: 2 M.
- 7,49k escrituras, 11,53k consultas y 17,67 MB.
- Worker: 1,03k invocaciones, 0,0% errores y CPU P99 73 ms.
- Consultas SMN V2 identificadas: aproximadamente 810.790 rows read.

El intervalo supera 24 horas e incluye tiempo anterior a RC12. No cierra ECO-06 ni acredita ahorro. Este candidato restaura el muestreo estadístico temporal del 100% al 1%, sin agregar consultas ni escrituras.

## Limitaciones

- No existe fixture preservado del episodio del 17/12/2026.
- Las métricas SQLite no representan facturación D1.
- Un CAP que desaparece del RSS antes de ser seleccionado no se descarga fuera del RSS y puede quedar sin detectar.
- RSS no está acreditado como inventario completo; la cobertura pública permanece parcial.
