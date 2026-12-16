# RC2-HISTORY — exclusiones

El entrypoint histórico conserva SMN y EMA desde `src/production-reference.js`, derivado del bundle productivo recuperado. No incorpora al runtime el nuevo motor RC1-SMN, ownership/fencing SMN, saneamiento CAP ni el nuevo envío de outbox EMA.

No se publican cambios de frontend. Los fixtures HTML/CSS/JS que acompañan al artefacto sólo permiten reproducir pruebas y no forman parte del bundle Worker.

Todas las certificaciones permanecen desactivadas. No se ejecuta inicialización P1-C7, certificación administrativa ni saneamiento durante la publicación.
