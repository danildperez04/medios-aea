# 0005 — Fuera de servicio sin fecha; el mantenimiento con fechas es un bloqueo

- **Estado:** Aceptada
- **Fecha:** 2026-12-02
- **Decide:** responsable del proyecto, a partir de la propuesta de #126

## Contexto

Había dos formas de sacar un vehículo de servicio y no se conectaban:

- el **estado** `MAINTENANCE` del vehículo, que se activa con un botón de la tabla, sin
  fechas y sin motivo;
- el **bloqueo** (HU-07, RF-08), con rango de fechas, motivo (`MAINTENANCE`,
  `ADMINISTRATIVE`, `OTHER`) y descripción.

Un bloqueo de hoy no cambiaba el estado, ni el estado creaba un bloqueo. El dato
"vehículos en mantenimiento" del dashboard (HU-23, RF-26) salía distinto según de dónde
se leyera: el resumen de "Hoy" contaba solo los de estado `MAINTENANCE` y no veía un
vehículo en el taller con un bloqueo.

## Opciones consideradas

1. **Solo bloqueos**: quitar el estado `MAINTENANCE`. Obliga a inventar una fecha de fin
   cuando no se sabe cuándo vuelve el vehículo (una pieza que no llega, un accidente), y
   un bloqueo "hasta 2099" esconde el problema en la agenda.
2. **Que el estado y el bloqueo se sincronicen**: marcar el estado crea un bloqueo
   abierto y un bloqueo de hoy cambia el estado. Necesita una tarea que cambie el estado
   cuando el bloqueo empieza y termina, y deja dos datos que pueden contradecirse si una
   de las dos escrituras falla.
3. **Cada forma con un significado propio y una sola consulta que lea las dos**: el
   estado `MAINTENANCE` es "fuera de servicio, sin fecha de regreso"; todo mantenimiento
   con fechas es un bloqueo con motivo `MAINTENANCE`. Nada se sincroniza.

## Decisión

La opción 3:

- En el panel, el estado `MAINTENANCE` se llama **"Fuera de servicio"**. El botón de la
  tabla y el diálogo de bloqueos explican cuándo usar cada uno.
- **Vehículo en mantenimiento un día** = estado `MAINTENANCE`, o un bloqueo con motivo
  `MAINTENANCE` que toca ese día de Managua. Los bloqueos administrativos u "otro" no
  cuentan, ni los vehículos dados de baja. Si las dos condiciones se cumplen, el vehículo
  aparece una vez, como fuera de servicio.
- Una sola consulta responde la pregunta: `VehiclesService.inMaintenance()`, expuesta en
  `GET /vehicles/maintenance`. El dashboard (HU-23) y cualquier otro lugar la usan; nadie
  vuelve a calcularlo por su cuenta.

No hay migración: los dos datos ya existían; cambia qué significa cada uno.

## Consecuencias

- El dato es el mismo en el dashboard, en los reportes y en la API.
- La agenda y la disponibilidad no cambian: las dos formas ya impedían asignar el
  vehículo (RN-04); solo cambia el texto ("Fuera de servicio").
- Quien marcaba el estado para un taller con fecha conocida debe usar un bloqueo. Los
  vehículos que hoy estén en `MAINTENANCE` con fecha de regreso conocida conviene
  pasarlos a bloqueo a mano.
- Si un día se agregan otros medios (`EQUIPMENT`), la misma regla aplica: la consulta
  parte de `resource`.
