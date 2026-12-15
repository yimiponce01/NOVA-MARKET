# Changelog

## Identificación de clientes sin cupo por jornada

- Quitado el límite de 30 identificaciones cada 24 horas por IP, que compartían todas las cajas. Se conservan la sesión, el rol CAJERO, la validación del DNI, un límite por IP solo para intentos rechazados y un tope por usuario contra automatismos. Los DNI nuevos consecutivos esperan su turno en Scrall en vez de mostrar un error.

## Hito de 500 compras con ajustes DEMO

- Los ajustes DEMO (`ajuste_compras_demo`) también cuentan para los hitos de fidelidad del punto de venta y para `/clientes/:id/fidelizacion`, siempre desglosados como DEMO. Siguen sin afectar a ventas, caja, stock, pagos ni reportes. Esto sustituye lo indicado en la cabecera de la migración 016 sobre los hitos.
- `/api/health` informa el commit desplegado en Render (`commit`).

## Recuperación de contraseña

- La sesión del enlace de recuperación solo permite cambiar la contraseña de su propia cuenta: no consulta el perfil, no da acceso a la aplicación y se cierra al terminar. Antes, una cuenta sin perfil perdía la sesión antes de guardar, y un enlace vencido podía cambiar la contraseña de otra cuenta abierta en el navegador.

## Ajustes DEMO del contador anual de compras

- Migración 016: tabla `ajuste_compras_demo`, separada de `venta`. El contador anual del cliente muestra compras reales + ajuste DEMO, con el desglose visible. No afecta a ventas, caja, stock ni reportes. Aplícala antes de desplegar este backend.

## Cajas simultáneas, reportes paginados y correcciones de datos

- Migración 015: varias cajas abiertas a la vez, con un solo turno por caja y por cajero; nueva caja CAJA-02. El cajero elige una caja libre (antes se abría siempre la caja 1).
- Reportes: los cuatro empiezan contraídos y solo uno puede estar abierto; paginación en el backend de 5, 10 o 30 registros con totales del conjunto filtrado. La exportación sigue incluyendo todos los registros.
- Quitada la flecha del perfil, que no tenía menú.
- Datos de producción corregidos (sin migración): nombre de Christian Domínguez Alvarado, alta de la cliente Keiko que solo existía en local, y cinco textos de productos guardados con una mala conversión de caracteres (por ejemplo, «Azúcar rubia 1 kg»).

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
