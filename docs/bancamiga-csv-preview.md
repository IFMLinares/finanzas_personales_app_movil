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

- El origen se valida antes de cada solicitud. Solo se acepta HTTPS. La única excepción es `__DEV__` con HTTP hacia loopback o el emulador (`localhost`, `127.0.0.1`, `::1`, `10.0.2.2`).
- Se usa `expo/fetch` con `redirect: 'error'` y un `FormData` con un único campo `file`. En nativo se envía un `File` de `expo-file-system` sobre el URI concedido; en web se envía el `File` del navegador.
- Se usa el token de sesión existente, sin refresco automático, sin reintentos y sin reenvío. Si el token o el origen cambian durante la solicitud, la respuesta se descarta.
- No se guarda el CSV, el cuerpo de la respuesta ni datos de la vista previa en registros, almacenamiento, telemetría o parámetros de ruta. La pantalla no escribe en `SecureStore`.
- El endpoint devuelve `Cache-Control: no-store`; la app no solicita ni conserva caché propia.

## Límites del contrato

El backend acepta archivos de hasta 2 MiB, 5000 filas de datos, 512 caracteres por campo y 200 avisos por respuesta. Los errores de archivo (`missing_file`, `empty_file`, `file_too_large`, `unsupported_encoding`, `invalid_header`, `malformed_csv`) se traducen a mensajes seguros. La app no infiere el banco por el nombre de la cuenta: el usuario abre la cuenta correcta desde su detalle.

## Verificación

Las pruebas de `tests/bancamiga/` cubren la validación de origen, el alcance de cuenta y sesión, el `FormData` nativo y web, el tamaño y tipo de archivo, la ausencia de reintentos, la sanitización de avisos, los decimales exactos, los estados de la pantalla, las solicitudes obsoletas y la limpieza al salir. Se usan archivos sintéticos y transportes simulados; no se probó un dispositivo real ni un backend en vivo.
