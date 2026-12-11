# PostgreSQL real aislado para reportes y ventas

Este entorno usa PostgreSQL oficial 16, la base `nova_market_test`, el usuario exclusivo `nova_market_test_user`, el puerto local `127.0.0.1:55432` y el volumen exclusivo `nova-market-reports-pg-test-data`. No lee ni modifica archivos `.env` del proyecto. `start.ps1` crea una contraseña aleatoria local en `.env.test`, ignorada por Git.

Desde PowerShell, en `backend/tests/postgres`:

```powershell
./start.ps1
./check.ps1
./test.ps1
./stop.ps1
```

`test.ps1` ejecuta la validación de reportes y de idempotencia de ventas. Ambas conexiones verifican nombre de base, usuario, host loopback y puerto dedicado antes de operar. La suite aplica, en orden, las migraciones productivas a esta base.

La validación de reportes revierte fixtures e historial en una transacción. La prueba de ventas crea usuario, rol, cajas y turno ficticios con identificadores únicos; llama concurrentemente al `POST /api/ventas` Express real con igual usuario, clave y cuerpo; comprueba el mismo ID y una única venta y fila idempotente. Después reutiliza la clave con otra caja y verifica `409 IDEMPOTENCY_KEY_REUSED` sin crear otra venta. Un bloque `finally` elimina solamente las filas identificadas por esos IDs/clave de prueba, incluso si una aserción falla.

La prueba usa el proceso de API embebido en Supertest y un JWT de prueba efímero; no inicia un listener ni lee `.env` local. El proceso de aplicación y la conexión de fixture usan exclusivamente la URL fijada por `test.ps1` a la base aislada.

Los scripts de Docker seleccionan explícitamente el proyecto `nova-market-reports-test`, el compose de esta carpeta, el contenedor `nova-market-reports-pg-test-db` y el volumen `nova-market-reports-pg-test-data`. `stop.ps1` solo detiene ese servicio y conserva el volumen para inspección. No uses `down -v`; no es necesario para la limpieza habitual.

Para eliminar el entorno manualmente, primero confirma el nombre exacto con `docker ps -a` y `docker volume ls`. La eliminación del contenedor `nova-market-reports-pg-test-db` y del volumen `nova-market-reports-pg-test-data` destruye exclusivamente la instancia y sus datos ficticios `nova_market_test`. Ese borrado no lo realiza ningún script de este directorio.
