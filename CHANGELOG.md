# Changelog

## Dos roles: ADMINISTRADOR y CAJERO

- Migración 014: los perfiles con otros roles pasan a CAJERO y se eliminan ASISTENTE_ADMINISTRATIVO, LOGISTICA_ALMACEN, ENCARGADO_INVENTARIO y TRABAJADOR. Una restricción impide crear otros roles.
- Las cuentas nuevas se crean como CAJERO y el registro ya no hereda perfiles existentes por coincidir el correo.
- Almacén, inventario, proveedores, órdenes y la gestión del catálogo quedan solo para ADMINISTRADOR.

## Función adicional 4 — Música ambiental suave

- Añadidos controles de música instrumental ambiental con volumen bajo por defecto, pausa y silencio.
- Persistidas las preferencias y gestionada la reproducción tras la primera interacción del usuario.

## MODIFICACIÓN 29 — Supabase Auth

- Migrado el inicio de sesión, registro, sesión, recuperación y cambio de contraseña a Supabase Auth.
- Añadida migración SQL para enlazar `public.usuario` con `auth.users` y asignar TRABAJADOR de forma segura a registros nuevos.
- El backend valida access tokens con Supabase y consulta estado y rol desde PostgreSQL.
- Las altas y cambios administrativos de cuentas Auth usan una clave secreta solo en el backend.
- TRABAJADOR puede consultar inventario y alertas; no puede registrar movimientos ni atender alertas.
- Añadidas instrucciones de configuración y enlace de perfiles existentes.

## Segunda etapa

- Sustituido login demo por bcrypt, JWT y roles persistidos.
- Añadido esquema PostgreSQL, migraciones y seed.
- Implementados módulos de caja, ventas, pagos, comprobantes, catálogo, inventario, alertas, proveedores, órdenes, recepción, usuarios, reportes, configuración, respaldos y auditoría.
- Migrada la identidad visual verde del prototipo al frontend real.
- Añadida navegación responsive y estados de carga, error, éxito y vacío.
- Añadidas pruebas backend y frontend.
- Integraciones externas deshabilitadas explícitamente en ausencia de credenciales.
