# Vista previa de CSV Bancamiga en la app móvil

La pantalla de detalle de una cuenta ofrece **Vista previa CSV Bancamiga**. La ruta fija esa cuenta, muestra su nombre y moneda cuando están disponibles, y permite elegir un único archivo CSV y pedir explícitamente la lectura. El backend confirma la cuenta y la propiedad en `POST /bank-import/accounts/{id}/bancamiga/preview/`.

La vista previa es de solo lectura: no guarda movimientos, no crea ni modifica el libro mayor, no ejecuta clasificación ni deduplicación, y no usa las pantallas ni los flujos de Binance. Las referencias repetidas se muestran como filas normales.

## Flujo y estados

1. **Seleccionar archivo CSV** abre el selector del sistema con `copyToCacheDirectory: false`, un solo archivo y filtros CSV. La app nunca borra ni modifica el archivo original del usuario.
2. El archivo debe tener extensión `.csv`, no estar vacío y no superar 2 MiB. Estos límites se comprueban antes de enviar nada.
3. **Leer vista previa** es la única acción que envía el archivo. Mientras se lee se muestra un estado de carga y **Cancelar vista previa**; cancelar aborta la solicitud y descarta cualquier respuesta tardía.
4. Si el usuario cambia de cuenta, de origen configurado o de sesión, o sale de la pantalla, se cancela la solicitud y se borra la vista previa de la memoria de la pantalla.
5. Los estados vacío, error, parcial y cancelado tienen texto explícito y accesible. Los errores usan mensajes estáticos en español; nunca se muestra el cuerpo de la respuesta, el CSV ni valores crudos.

El resumen de la lectura usa una tarjeta compacta con los contadores de filas de datos, aceptadas y rechazadas, la codificación y el archivo. Si el backend marca `truncated`, se avisa que solo se leyó una parte. Los avisos de filas rechazadas se agrupan en una tarjeta con el número de línea y el mensaje estático del código de error; no se repiten los valores del archivo.

Las filas aceptadas usan la misma tarjeta compacta que el Historial normal y la vista previa de Binance: icono de ingreso o gasto, descripción, línea y referencia, fecha, importe con signo y saldo. La lista se pagina en el cliente en páginas estables de 20 filas, con **Página anterior** y **Página siguiente**, el texto `Mostrando 1–20 de N filas aceptadas` y el contador `Página actual / total`. La paginación no vuelve a pedir datos: cambia de página sobre la vista previa ya cargada. La página vuelve a la primera al elegir otro archivo, al pedir una nueva vista previa y cuando cambian la cuenta, el origen o la sesión.

Los importes `debit`, `credit` y `balance` se conservan exactamente como cadenas decimales recibidas, sin convertirlos a número ni reformatearlos. La fecha local `occurred_at` se muestra tal como la informa el backend, sin convertir zona horaria.

## Posibles coincidencias con movimientos existentes

La respuesta puede incluir una proyección opcional de solo lectura, `reconciliation`, con `{ complete, rows: [{ line, candidate_count, candidates: [{ id, kind, occurred_at, amount, currency }] }] }`. Los candidatos son movimientos que ya existen en el libro mayor del usuario; la app solo los presenta y nunca los vincula, confirma, registra ni modifica. Cada fila aceptada muestra una insignia compacta y, solo si hay candidatos, el control **Ver coincidencias**; los detalles aparecen después de un toque y se ocultan con **Ocultar coincidencias**:

- **Posible coincidencia** para un único candidato de tipo `income`, `expense` o `transfer`.
- **Posible P2P de Binance** cuando el candidato único tiene procedencia P2P persistida y propiedad verificada por el backend. La etiqueta no se deduce del texto del movimiento ni del CSV.
- **Varias coincidencias · N** usando el `candidate_count` exacto cuando hay más de un candidato. Al expandir se muestra el tipo, la fecha, el importe y la moneda exactos de cada candidato incluido; si el conteo supera los cinco incluidos, aparece `Se muestran 5 de N`.
- **Sin coincidencia · Entrada** o **Sin coincidencia · Salida** solo cuando la comparación es completa y la fila tiene una lista de candidatos vacía. La dirección se toma del débito o crédito de la fila Bancamiga.

Las coincidencias permanecen colapsadas al cargar la vista previa. La expansión se reinicia al cambiar de página, al pedir una nueva vista previa, al elegir otro archivo y cuando cambian la cuenta, el origen o la sesión.

Un pago móvil genérico nunca se asume P2P ni se marca automáticamente como ingreso o gasto. La app no muestra notas, identificadores de origen de Binance, cuentas ajenas ni otros campos opacos del backend. Los importes y las fechas ISO se conservan como cadenas exactas. El parser exige que las filas de la comparación cubran exactamente una vez las filas aceptadas, que `candidates` contenga `min(candidate_count, 5)` elementos con identificadores positivos distintos, y que `candidate_count` sea un entero finito de hasta 5000. Un `id` y una línea inválidos o un hecho mal tipado invalidan solo la proyección.

Si `reconciliation` no está presente, no es válida o llega con `complete: false`, la pantalla muestra **Comparación no disponible** y no presenta esas filas como «sin coincidencia»; la vista previa bancaria base sigue visible. Un `complete: false` ignora cualquier entrada parcial. La comparación es una sugerencia: no demuestra que el movimiento bancario sea la misma operación, no confirma novedad y no crea ninguna asociación.

## Transporte y seguridad

- El origen se valida antes de cada solicitud. Se acepta HTTP o HTTPS solo hacia la URL exacta configurada en la app (`apiClient.defaults.baseURL` o `EXPO_PUBLIC_API_URL`), incluido un servidor sin dominio, una IP de LAN o loopback/emulador y también fuera de `__DEV__`. Se rechazan las URLs con credenciales embebidas, query o fragmento, otros protocolos, URLs malformadas y cualquier origen distinto al configurado; en esos casos no se lee ni se envía el archivo.
- La pantalla no muestra avisos de transporte ni diagnósticos de conexión: la política HTTP/HTTPS vive solo en la validación del origen y en el transporte autenticado.
- Se usa `expo/fetch` con `redirect: 'error'` y un `FormData` con un único campo `file`. En nativo se envía un `File` de `expo-file-system` sobre el URI concedido; en web se envía el `File` del navegador.
- Se usa el token de sesión existente, sin refresco automático, sin reintentos y sin reenvío. Si el token o el origen cambian durante la solicitud, la respuesta se descarta.
- No se guarda el CSV, el cuerpo de la respuesta ni datos de la vista previa en registros, almacenamiento, telemetría o parámetros de ruta. La pantalla no escribe en `SecureStore`.
- El endpoint devuelve `Cache-Control: no-store`; la app no solicita ni conserva caché propia.

## Límites del contrato

El backend acepta archivos de hasta 2 MiB, 5000 filas de datos, 512 caracteres por campo y 200 avisos por respuesta. Los errores de archivo (`missing_file`, `empty_file`, `file_too_large`, `unsupported_encoding`, `invalid_header`, `malformed_csv`) se traducen a mensajes seguros. La app no infiere el banco por el nombre de la cuenta: el usuario abre la cuenta correcta desde su detalle.

## Synthetic development preview (opt-in)

The mobile app can optionally send a small embedded sample statement instead of a user file. This mode exists only to exercise the preview screen over development HTTP against a backend that implements the dedicated synthetic route; it never uses a real statement and never changes the normal transport rules.

- It requires `__DEV__` and the exact inline Expo variable `EXPO_PUBLIC_BANCAMIGA_SYNTHETIC_HTTP_ORIGIN`. The variable must equal the active API base URL (`apiClient.defaults.baseURL` or `EXPO_PUBLIC_API_URL`), including port and path, so it can never point somewhere the app is not already configured to use.
- The explicit origin must be canonical HTTP IPv4 inside `100.64.0.0/10`, with no userinfo, query, fragment, wildcard or non-canonical forms. A private address by itself grants nothing, and production (`__DEV__` false) always rejects the mode. Enabling the mode does not change Tailscale or any other network configuration and does not expose the backend more broadly.
- `fetchBancamigaSyntheticPreview(scope, { signal })` uses the supplied scope only to gate local access and reset; it never sends the real account id or user id. It builds the sample CSV internally (one metadata row, the Bancamiga headings, two valid movements) and never accepts a picker asset, URI or caller-supplied bytes. The native multipart part is an in-memory object with `bytes()`, `name` and `type`; web uses a `Blob` with the same content.
- Synthetic requests POST to the fixed development sandbox route `/api/dev/bancamiga/synthetic-preview/` on that exact origin. The route carries no account identifier: the backend must be configured to serve only the embedded synthetic multipart CSV and to return the normal preview shape with the synthetic account id `'1'`.
- The synthetic request is credential-free: it does not read `SecureStore`, does not send an `Authorization` header, does not set or send cookies and uses `credentials: 'omit'`. There is no authentication fallback for this route.
- The regular preview path keeps the existing bearer token and real account id in every environment. It accepts HTTP or HTTPS only for the exact configured server URL, so a demonstration origin that is also the active configuration stays available to the normal picker; the synthetic action remains a separate, credential-free call to its fixed `/dev/bancamiga/synthetic-preview/` route and never becomes a session or an alternative transport for user files.
- The screen always shows the regular CSV picker and keeps **Probar con CSV sintético** as an additional explicit action only when the synthetic origin equals the same active origin. HTTPS, loopback and other environments keep the original picker without the synthetic action. Account, origin and session changes still clear the previous selection and preview.
- The exact-origin recheck happens before and after the request; cancellation, `redirect: 'error'`, no retries, safe error messages and the no-logging/no-storage rules apply equally to the synthetic request. This mode requires the dedicated synthetic route to exist on the development backend and does not make it reachable in production.

Cuando la vista previa normal responde `404`, el mensaje ahora indica explícitamente el estado HTTP y que puede faltar la ruta en el servidor configurado o no existir la cuenta, en lugar de atribuirlo solo a permisos de la cuenta.

## Confirmación explícita de filas

Cuando la lectura incluye la huella aditiva `statement_sha256`, la pantalla permite decidir cada fila aceptada y confirmar el lote explícitamente. Si la huella no está presente o no tiene 64 caracteres hexadecimales minúsculos, la vista previa sigue siendo de solo lectura y no ofrece ninguna acción de confirmación. Nunca se confirma por el solo hecho de leer el archivo.

Cada fila aceptada ofrece tres decisiones excluyentes:

- **Registrar como nuevo**: elige una categoría propia cuyo tipo coincida con la dirección de la fila. Un crédito se guarda como ingreso (`IN`) y un débito como gasto (`EX`). Las categorías del tipo contrario no se muestran.
- **Vincular a un movimiento existente**: solo se puede elegir uno de los candidatos exactos que el backend propuso para esa fila y ese lado de la cuenta. La opción queda deshabilitada si no hay candidatos o si la comparación no está completa.
- **Dejar pendiente**: es el valor por defecto. No se guarda ni se vincula nada.

Las decisiones se mantienen al cambiar de página. El botón **Revisar confirmación** abre una revisión separada que enumera, para todas las filas aceptadas, la acción elegida, la categoría o el movimiento exacto y el cambio de saldo de esa fila en la moneda de la cuenta. Los importes se calculan con aritmética decimal de punto fijo, sin convertir a coma flotante. Una fila pendiente o vinculada muestra `0.00` y el total exacto suma solo las filas nuevas.

Solo el botón final **Confirmar** envía `POST /bank-import/accounts/{id}/bancamiga/confirm/` con el archivo original ya seleccionado, la misma huella `statement_sha256` y la lista JSON `decisions` en el orden de las filas. Antes de enviar se validan la huella, la categoría y la dirección, el candidato elegido, el límite de 100 decisiones y la ausencia de vínculos duplicados. Si algo no es válido, se muestra el motivo y no se envía nada.

La confirmación es de un solo vuelo, incluido un doble toque en el mismo instante: el segundo toque no crea otra solicitud. Al completarse, la pantalla muestra si cada línea quedó creada, vinculada o pendiente y no vuelve a enviar la misma confirmación. Un reintento solo ocurre después de un rechazo explícito del servidor y siempre es una acción nueva del usuario. Si el archivo, la vista previa, la cuenta, el origen o la sesión cambian mientras una confirmación está en curso, la solicitud se aborta, la respuesta tardía se descarta y no se anuncia ningún éxito. Los errores del servidor se muestran como mensajes estáticos en español y nunca se presenta un rechazo como confirmación completada.

Solo se envían el archivo, la huella y las decisiones. La pantalla y el servicio no guardan el CSV, el cuerpo de la respuesta ni las decisiones en almacenamiento, registros ni telemetría, y no reintentan ni llaman a Binance. La confirmación reutiliza exactamente la misma sesión, la misma URL configurada y la misma política de transporte de la vista previa.

## Conciliación bancaria primero desde Binance

Si Bancamiga llegó primero y su abono ya se guardó como ingreso, la vista previa de Binance marca ese movimiento con la pista opcional `bank_import_conflict` (`candidate_count`, `more`, `reason`). Esa fila nunca forma parte de la selección masiva ni del `POST /sync/confirm/`, tampoco en Historial: la app la presenta como **Coincidencia con un ingreso de Bancamiga · no se registra como nuevo**. Solo ofrece **Revisar coincidencia bancaria**, que consulta el plan dedicado `GET /binance/accounts/{id}/sync/events/{event_id}/bank-reconciliation/` sin escritura alguna.

La revisión muestra qué cambia: el débito verificado en la cuenta de Binance, el crédito en la cuenta destino que ya estaba acreditado, la tasa efectiva y el registro bancario exacto que se reemplaza conservando su identificador. El cambio de saldo de Bancamiga aparece como `0,00` (sin cambio): no se vuelve a acreditar nada ni se crea otro movimiento. La app no elige candidato ni confirma por sí sola, ni siquiera cuando el plan tiene una sola coincidencia; el usuario debe seleccionarla y pulsar **Convertir coincidencia bancaria**.

El `POST` dedicado envía solo `{ fingerprint, candidate: { statement_sha256, line, transaction_id, transaction_fingerprint } }` y se rechaza localmente si el plan o el evento cambiaron, si el candidato no es la fila exacta del plan, si hay varias coincidencias o si el estado de cuenta no es concluyente. La respuesta se acepta únicamente si prueba el mismo evento, el mismo `transaction_id`, las mismas cuentas, importes y tasa verificados y `bank_delta: "0.0000"`. La solicitud es de un solo vuelo: un doble toque no envía dos conversiones, y un cambio de cuenta, origen o sesión aborta la solicitud y descarta la respuesta tardía. Los errores `stale_preview`, `stale_settings`, `event_not_eligible`, `candidate_not_eligible`, `ambiguous_candidates` y `already_consumed` se muestran como datos desactualizados y nunca como éxito. Los flujos anteriores de compra P2P, gasto de Binance Pay y movimientos sin conflicto conservan su comportamiento.

## Verificación

Las pruebas de `tests/bancamiga/` cubren la validación HTTP/HTTPS del origen configurado, el alcance de cuenta y sesión, el `FormData` nativo y web, el tamaño y tipo de archivo, la ausencia de reintentos, la sanitización de avisos, los decimales exactos, los estados de la pantalla, las solicitudes obsoletas y la limpieza al salir. También cubren el resumen compacto, las filas aceptadas con la estructura del Historial y de Binance, y la paginación de 20 filas con sus cortes de página, la última página, los controles y el reinicio de página al cambiar archivo, vista previa, cuenta, origen o sesión. La reconciliación opcional se prueba con candidatos P2P y de gasto/ingreso colapsados y expandidos con un solo toque, filas sin coincidencia en una lectura completa, listas ambiguas con conteo mayor a los cinco mostrados, el reinicio de la expansión al paginar, pedir otra vista previa y cambiar de sesión, límites y campos inválidos que degradan a comparación no disponible sin perder la vista previa, proyección ausente o incompleta, y datos sintéticos grandes paginados. Se comprueba además que la pantalla y el servicio no exponen avisos de transporte ni diagnósticos de conexión. La confirmación se prueba con la huella exacta, decisiones nueva/vincular/pendiente, categorías filtradas por dirección, deltas exactos con punto fijo, revisión separada sin escritura previa, selecciones conservadas entre páginas, doble toque en un solo vuelo, repetición completada sin reenvío, rechazo sin falso éxito, entrada inválida sin POST, falta de huella que mantiene la lectura como solo lectura y respuestas tardías descartadas. Se usan archivos sintéticos y transportes simulados; no se probó un dispositivo real ni un backend en vivo. La conciliación bancaria primero se prueba además con planes válidos, ambiguos, obsoletos y malformados, huellas y cuentas alteradas, selección manual obligatoria, doble toque con una sola conversión, cambio de sesión sin POST, bloqueo de la confirmación ordinaria tanto en la vista previa como en Historial y conservación del mismo `transaction_id` con `bank_delta` cero.
