# PostgreSQL real aislado para reportes y catálogo S29

Este entorno usa PostgreSQL oficial 16, la base `nova_market_test`, el usuario exclusivo `nova_market_test_user`, el puerto local `127.0.0.1:55432` y el volumen exclusivo `nova-market-reports-pg-test-data`. No lee ni modifica archivos `.env` del proyecto. `start.ps1` crea una contraseña aleatoria local en `.env.test`, ignorada por Git.

Desde PowerShell, en `backend/tests/postgres`:

```powershell
./start.ps1
./check.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\test.ps1
./stop.ps1
```

El arnés comprueba conexión loopback, puerto, base y usuario antes de ejecutar. validate-reports.mjs aplica las migraciones compatibles 001, 002, 004, 005 y 006 si faltan; la 003 se omite porque requiere auth.users. validate-birthday-concurrency.mjs prueba en PostgreSQL real la unicidad de felicitaciones con dos solicitudes simultaneas. Esta base no representa la instalacion completa ni valida login.

`validate-reports.mjs` prueba estrategias y reportes con fixtures transaccionales que se revierten. `validate-products.mjs` usa las funciones reales de servicio/repositorio contra PostgreSQL: creación e inventario inicial, categoría inválida, actualización, distinción omitido/null, restricciones reales de nulabilidad y rollback al chocar con código duplicado. Los fixtures de catálogo se eliminan en un bloque controlado al finalizar; únicamente se borran filas con códigos/categoría generados para esa ejecución. Ninguna prueba se conecta a la base de demostración o producción.

Los scripts de Docker seleccionan explícitamente el proyecto `nova-market-reports-test`, el compose de esta carpeta, el contenedor `nova-market-reports-pg-test-db` y el volumen `nova-market-reports-pg-test-data`. `stop.ps1` solo detiene ese servicio y conserva el volumen para inspección. No uses `down -v`; no es necesario para la limpieza habitual.

Para eliminar el entorno manualmente, primero confirma el nombre exacto con `docker ps -a` y `docker volume ls`. La eliminación del contenedor `nova-market-reports-pg-test-db` y del volumen `nova-market-reports-pg-test-data` destruye exclusivamente la instancia y sus datos ficticios `nova_market_test`. Ese borrado no lo realiza ningún script de este directorio.
