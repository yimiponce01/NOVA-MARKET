# PostgreSQL real aislado para reportes, catálogo y ventas

Este entorno usa PostgreSQL oficial 16, la base `nova_market_test`, el usuario exclusivo `nova_market_test_user`, el puerto local `127.0.0.1:55432` y el volumen exclusivo `nova-market-reports-pg-test-data`. No lee ni modifica archivos `.env` del proyecto. `start.ps1` crea una contraseña aleatoria local en `.env.test`, ignorada por Git.

Desde PowerShell, en `backend/tests/postgres`:

```powershell
./start.ps1
./check.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\test.ps1
./stop.ps1
```

El arnés comprueba conexión loopback, puerto, base y usuario antes de ejecutar. `validate-reports.mjs` aplica a esta instancia aislada 001, 002, 004 y 005 si faltan; se omite deliberadamente 003 porque requiere `auth.users`. Esta base no representa la instalación completa ni valida login.

`validate-reports.mjs` prueba estrategias y reportes con fixtures transaccionales que se revierten. `validate-products.mjs` usa las funciones reales de servicio/repositorio contra PostgreSQL: creación e inventario inicial, categoría inválida, actualización, distinción omitido/null, restricciones reales de nulabilidad y rollback al chocar con código duplicado. Los fixtures de catálogo se eliminan en un bloque controlado al finalizar; únicamente se borran filas con códigos/categoría generados para esa ejecución. Ninguna prueba se conecta a la base de demostración o producción.

Los scripts de Docker seleccionan explícitamente el proyecto `nova-market-reports-test`, el compose de esta carpeta, el contenedor `nova-market-reports-pg-test-db` y el volumen `nova-market-reports-pg-test-data`. `stop.ps1` solo detiene ese servicio y conserva el volumen para inspección. No uses `down -v`; no es necesario para la limpieza habitual.

Para eliminar el entorno manualmente, primero confirma el nombre exacto con `docker ps -a` y `docker volume ls`. La eliminación del contenedor `nova-market-reports-pg-test-db` y del volumen `nova-market-reports-pg-test-data` destruye exclusivamente la instancia y sus datos ficticios `nova_market_test`. Ese borrado no lo realiza ningún script de este directorio.
`test.ps1` ejecuta `validate-reports.mjs`, `validate-products.mjs` y `validate-sale-idempotency.mjs`. Este ultimo requiere que 005 este registrada; comprueba replay, conflicto por huella distinta, aislamiento por usuario, reuso del borrador, concurrencia, bloqueo con el cierre de caja, RLS/privilegios y rollback. Los fixtures usan identificadores aleatorios y se limpian al terminar. El harness no aplica 003 porque el PostgreSQL aislado no incluye Supabase Auth.
