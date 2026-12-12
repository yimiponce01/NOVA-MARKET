# PostgreSQL real aislado para reportes

Este entorno usa PostgreSQL oficial 16, la base `nova_market_test`, el usuario exclusivo `nova_market_test_user`, el puerto local `127.0.0.1:55432` y el volumen exclusivo `nova-market-reports-pg-test-data`. No lee ni modifica archivos `.env` del proyecto. `start.ps1` crea una contraseña aleatoria local en `.env.test`, ignorada por Git.

Desde PowerShell, en `backend/tests/postgres`:

```powershell
./start.ps1
./check.ps1
./test.ps1
./stop.ps1
```

Las pruebas aplican a esta instancia aislada 001, 002 y 004, que son compatibles con PostgreSQL estándar. Se omite deliberadamente 003 porque crea los vínculos y triggers de Supabase Auth y requiere `auth.users`, que este servicio no ofrece. Por eso este entorno valida reportes y no representa la instalación completa ni puede validar login. Los fixtures se insertan dentro de una transacción de prueba y se revierten al terminar. El historial de migraciones de esta base de pruebas es independiente; no se ejecutan migraciones contra otro servicio.

Los scripts de Docker seleccionan explícitamente el proyecto `nova-market-reports-test`, el compose de esta carpeta, el contenedor `nova-market-reports-pg-test-db` y el volumen `nova-market-reports-pg-test-data`. `stop.ps1` solo detiene ese servicio y conserva el volumen para inspección. No uses `down -v`; no es necesario para la limpieza habitual.

Para eliminar el entorno manualmente, primero confirma el nombre exacto con `docker ps -a` y `docker volume ls`. La eliminación del contenedor `nova-market-reports-pg-test-db` y del volumen `nova-market-reports-pg-test-data` destruye exclusivamente la instancia y sus datos ficticios `nova_market_test`. Ese borrado no lo realiza ningún script de este directorio.
