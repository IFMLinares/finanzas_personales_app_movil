# Confirmar movimientos de Binance

1. Guarda un límite inicial de importación y, para P2P, la cuenta bancaria predeterminada. Actualiza la vista previa.
2. Selecciona de 1 a 100 movimientos elegibles. Ninguno se selecciona automáticamente. Pulsa **Revisar selección** y verifica los importes.
3. Pulsa **Confirmar registro**. Actualizar la vista previa, abrir la pantalla o seleccionar una fila nunca registra movimientos.

Cada venta P2P elegible se registra como una sola transferencia `Cambio P2P a <cuenta destino>`: débito bruto, incluida la comisión, y crédito por el fiat recibido. No hay un gasto separado por la comisión. Un pago saliente elegible de Binance Pay se registra como gasto. Los movimientos ambiguos y la cobertura no verificada de tarjeta quedan fuera. USDT se trata nominalmente 1:1 en la cuenta USD; los importes del libro mayor usan cuatro decimales. No se convierte el activo USD de Binance en USDT.

Si se interrumpe la confirmación, **Reintentar confirmación** vuelve a enviar solo la solicitud guardada, con la misma clave, cuenta, usuario y servidor. No hay reintento automático, sustitución de la clave ni cambio de cuenta. Si no se puede validar la sesión o guardar de forma privada la solicitud exacta, la app no la envía. Un conflicto de clave conserva la solicitud; un rechazo definitivo exige actualizar la vista previa y confirmar una nueva selección.

En HTTP, el permiso de esta pantalla está apagado por defecto y debe volver a otorgarse al reabrirla, incluso para reintentar. No se reutiliza el permiso para verificar la clave de Binance.

La referencia interna de Binance (`Binance sync reference v1: …` y la línea de metadatos generada) permanece guardada para la deduplicación, pero no se muestra en el Historial, el detalle, el ticket compartido ni el campo de notas al editar. Solo se muestra el texto escrito por la persona. Al guardar una edición se conservan intactos la referencia y los metadatos originales, incluso si se cambia o se borra el texto visible; las notas normales que solo se parecen a la referencia no se modifican.
