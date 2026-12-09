# Vista previa de CSV Bancamiga en la app móvil

La pantalla de detalle de una cuenta ofrece **Vista previa CSV Bancamiga**. La ruta fija esa cuenta, muestra su nombre y moneda cuando están disponibles, y permite elegir un único archivo CSV y pedir explícitamente la lectura. El backend confirma la cuenta y la propiedad en `POST /bank-import/accounts/{id}/bancamiga/preview/`.

La vista previa es de solo lectura: no guarda movimientos, no crea ni modifica el libro mayor, no ejecuta clasificación ni deduplicación, y no usa las pantallas ni los flujos de Binance. Las referencias repetidas se muestran como filas normales.

## Flujo y estados

1. **Seleccionar archivo CSV** abre el selector del sistema con `copyToCacheDirectory: false`, un solo archivo y filtros CSV. La app nunca borra ni modifica el archivo original del usuario.
2. El archivo debe tener extensión `.csv`, no estar vacío y no superar 2 MiB. Estos límites se comprueban antes de enviar nada.
3. **Leer vista previa** es la única acción que envía el archivo. Mientras se lee se muestra un estado de carga y **Cancelar vista previa**; cancelar aborta la solicitud y descarta cualquier respuesta tardía.
4. Si el usuario cambia de cuenta, de origen configurado o de sesión, o sale de la pantalla, se cancela la solicitud y se borra la vista previa de la memoria de la pantalla.
5. Los estados vacío, error, parcial y cancelado tienen texto explícito y accesible. Los errores usan mensajes estáticos en español; nunca se muestra el cuerpo de la respuesta, el CSV ni valores crudos.

La lista de filas aceptadas usa una lista virtualizada y está acotada a 5000 filas. Los contadores muestran filas de datos, aceptadas y rechazadas. Si el backend marca `truncated`, se avisa que solo se leyó una parte. Los avisos de filas rechazadas usan solo el número de línea y el mensaje estático del código de error; no se repiten los valores del archivo.

Los importes `debit`, `credit` y `balance` se conservan exactamente como cadenas decimales recibidas, sin convertirlos a número ni reformatearlos. La fecha local `occurred_at` se muestra tal como la informa el backend, sin convertir zona horaria.

## Transporte y seguridad

- El origen se valida antes de cada solicitud. Se acepta HTTP o HTTPS solo hacia la URL exacta configurada en la app (`apiClient.defaults.baseURL` o `EXPO_PUBLIC_API_URL`), incluido un servidor sin dominio, una IP de LAN o loopback/emulador y también fuera de `__DEV__`. Se rechazan las URLs con credenciales embebidas, query o fragmento, otros protocolos, URLs malformadas y cualquier origen distinto al configurado; en esos casos no se lee ni se envía el archivo.
- HTTP no cifra el transporte. Cuando el origen configurado usa HTTP, la pantalla muestra un aviso no bloqueante: el extracto real y el token de sesión viajan sin cifrar, así que conviene usar solo una red de confianza. El aviso no cambia el alcance, la autenticación ni el origen permitido.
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

## Verificación

Las pruebas de `tests/bancamiga/` cubren la validación HTTP/HTTPS del origen configurado, el aviso de transporte sin cifrar, el alcance de cuenta y sesión, el `FormData` nativo y web, el tamaño y tipo de archivo, la ausencia de reintentos, la sanitización de avisos, los decimales exactos, los estados de la pantalla, las solicitudes obsoletas y la limpieza al salir. Se usan archivos sintéticos y transportes simulados; no se probó un dispositivo real ni un backend en vivo.
