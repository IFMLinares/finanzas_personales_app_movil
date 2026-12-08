# Registrar un abono de Binance Pay como ingreso

Solo está disponible cuando la vista previa acotada incluye `new_income` para un abono verificado de Binance Pay dentro del límite de importación (desde esa fecha, inclusive). Ese objeto trae el importe exacto del libro mayor, la cuenta (`id`, `name`, `currency`), una huella propia y las dos confirmaciones requeridas. La app no deriva el importe ni la cuenta de otros campos.

## Flujo explícito

1. Actualiza la vista previa o abre **Movimientos de Binance pendientes** en Historial.
2. En la fila del abono aparece **Registrar ingreso** (o **Registrar como ingreso**). Abrir la revisión no selecciona la fila, no la marca para el registro por lotes y no envía nada.
3. La revisión muestra el importe exacto de cuatro decimales tal como lo devuelve el servidor (sin redondearlo a dos decimales) y la cuenta que usaría el servidor, y pide confirmar por separado, ambas desmarcadas al abrir:
   - **Confirmo que fue un pago de otra persona.**
   - **Confirmo que no lo registré antes.**
4. **Registrar ingreso** permanece deshabilitado hasta que las dos afirmaciones estén marcadas. Si ya lo registraste manualmente, cancela y usa **Vincular al registro existente** desde [la revisión de registros](binance-sync-association.md).

Estas confirmaciones son declaraciones de la persona, no deducciones de los datos del proveedor. El ingreso es independiente de la selección y de la confirmación por lotes: nunca se envía junto con **Confirmar registro** ni se marca automáticamente.

## Contrato de integración

- `POST /api/binance/accounts/{account_id}/sync/events/{event_id}/income/` se envía solo con `{ "fingerprint": "<new_income.fingerprint>", "paid_by_someone_else": true, "not_previously_recorded": true }`. Se usa la huella de `new_income`, no la del evento; no se envían importe, fecha ni cuenta. Se valida la misma sesión, usuario y origen con el transporte fijado de confirmación.
- `201` devuelve `event_id`, `transaction_id` y `status: "created"`. La app cierra la revisión, avisa **Ingreso registrado** y actualiza la vista previa o la cuenta de Historial. No hay registro automático ni reintento implícito.
- `409 already_consumed` significa que esa orden ya se usó para el propietario. La app avisa que no se creó otro ingreso y actualiza la vista; no reenvía la solicitud.
- Otros `409` (vista previa desactualizada, conexión no verificada o evento no elegible) cierran la revisión y piden actualizar los datos antes de intentarlo otra vez. `400 invalid_request` y una respuesta incierta no se interpretan como éxito.
- El estado de la revisión queda ligado a la cuenta, el evento y la huella exactos; si cambian, no se envía. Un doble toque y una segunda solicitud concurrente se bloquean localmente antes de la primera espera.
