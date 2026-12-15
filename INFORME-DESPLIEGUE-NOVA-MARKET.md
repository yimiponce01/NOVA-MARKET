# Informe de despliegue — NOVA MARKET

Fecha: 14 de diciembre de 2026

> **Actualización (14/12/2026, noche):** este informe describe la primera publicación del frontend. Después se migró Supabase remoto (001–015), se desplegó el backend en Render (https://nova-market-api-dnb9.onrender.com) y se configuró `VITE_API_URL` en Vercel. El estado vigente está en `docs/DEPLOYMENT-PRODUCTION.md`.

**Estado en el momento de este informe:** el frontend estaba publicado en https://nova-market-sigma.vercel.app; el backend aún no estaba desplegado y Supabase remoto no estaba migrado.

## 1. Publicación en GitHub
| Rama | Antes | Después | Método |
|---|---|---|---|
| `main` | `7b776ad` | `34cc3ca` | Push normal, avance directo sin reescribir el historial |
| `integracion/main-estable` | (no existía en el remoto) | `34cc3ca` | Push normal, rama nueva |

- **Verificación:** se hizo con `git ls-remote`; las dos ramas remotas apuntan a `34cc3ca`.
- **Comprobación previa de lo publicado:**
  - no hay archivos `.env` reales, certificados ni volcados; solo plantillas `*.example` con marcadores;
  - las cadenas de conexión que aparecen son marcadores o valores inventados de las pruebas.
- **Contraseña de `demo_cajero`:** no está en ningún archivo actual; la plantilla usa `CAMBIA_ESTA_CLAVE_DEMO_CAJERO`. **El valor anterior sigue en el historial público desde `b6520b1`**; borrarlo exigiría reescribir el historial y no se ha hecho.
- **Respaldos intactos:** `stash@{0}`, `stash@{1}`, `respaldo/main-0ec23e1`, `respaldo/stash0` y `respaldo/stash1`, y los 3 archivos de respaldo sin seguimiento.

## 2. Proyecto en Vercel
- **Equipo:** `nova-market5` (NOVA MARKET), plan **Hobby (gratuito)**.
- **Proyecto anterior:** `nova-market-5zif` ya no existía; el equipo no tenía proyectos.
- **Proyecto creado:** `nova-market` (`prj_khPpdQnKks9vJl6UO0ZSUOxeCN9a`), conectado a `yimiponce01/NOVA-MARKET` con rama de producción `main`, así que cada push a `main` lo despliega solo.
- **Configuración:** la descrita en [docs/DEPLOYMENT-PRODUCTION.md](docs/DEPLOYMENT-PRODUCTION.md): raíz `frontend`, Vite, Node 24.x, `pnpm install --frozen-lockfile`, `pnpm build` y `dist`.
- **Variables configuradas** (solo nombres):
  - `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY`, en Production y Preview;
  - antes de configurarlas se comprobó que la URL es `https://<ref>.supabase.co`, del mismo proyecto que usa el backend, y que la clave es la publicable (`sb_publishable_`).
- **Variable no configurada:** `VITE_API_URL`, porque no existe backend público.
- **Coste:** no se activó ningún plan de pago ni se compró ningún dominio.

## 3. Despliegue
| Dato | Valor |
|---|---|
| Despliegue | `dpl_AfbgRwXuxQRRkCb6SYyBhRj1kqpY`, commit `34cc3ca`, estado **READY** |
| URL pública | https://nova-market-sigma.vercel.app |
| Build | pnpm 10 detectado; lockfile al día; 191 paquetes. El bundle resultante (`index-Ilp81sqG.js`) es idéntico al build local validado |

## 4. Comprobaciones realizadas
| Comprobación | Resultado |
|---|---|
| HTTPS | 200. `http://` redirige con 308 a `https://`. HSTS activo |
| Página principal | 200 `text/html` |
| Rutas SPA (`/pos`, `/login`, `/inventario`, una ruta inexistente) | 200 al cargar o recargar, sin 404 |
| JS y CSS | 200, con el tipo correcto (588 KB y 69 KB) |
| Audio (`ambiente.mp3`, `cumpleanos.mp3`, `fidelidad.mp3`) | 200 `audio/mpeg` |
| Navegador real (Edge sin interfaz) en `/login` | Muestra «Bienvenido de nuevo», correo, contraseña e «Ingresar al sistema» |
| Navegador real en `/pos` sin sesión | Redirige a la pantalla de acceso |
| Consola del navegador | Sin errores de la aplicación |
| Inicialización de Supabase | Correcta: con las variables ausentes la app lanzaría un error y la página quedaría en blanco |
| Red al cargar | Solo el propio dominio y Google Fonts; ninguna llamada a `localhost` ni a la API |

No se inició sesión, no se hicieron ventas ni escrituras y no se tocó ninguna base de datos.

## 5. Qué funciona y qué no
**Funciona:**
- la publicación del frontend en HTTPS;
- la navegación y la recarga de rutas;
- los archivos estáticos y el audio;
- la pantalla de acceso.

**Pendiente:**
- **Iniciar sesión y todo lo demás:** POS, inventario, caja, reportes, clientes, fidelidad y cumpleaños.
  - Al iniciar sesión, Supabase Auth valida la cuenta, pero la app pide el perfil a la API en `http://localhost:4000/api`, el valor por defecto mientras falte `VITE_API_URL`. Desde Internet esa petición falla.
  - Aunque hubiera backend, Supabase remoto no tiene las migraciones 005–013 registradas o aplicadas, y el backend actual necesita la 013.
- **Cuenta `demo_cajero` en Supabase Auth:** pendiente de autorización.

## 6. Próximos pasos (cada uno requiere autorización)
1. **Supabase remoto:** respaldo verificable; conciliar el registro de 005–007; aplicar 008–013; validar.
2. **Render:** desplegar el backend con las variables privadas y `CORS_ORIGINS` con el dominio de Vercel; comprobar `/api/health`.
3. **Vercel:** añadir `VITE_API_URL` y volver a desplegar.
4. **Supabase Auth:** configurar la cuenta `demo_cajero` con su contraseña.
5. Recorrido completo desde Internet: inicio de sesión por rol, venta, comprobante, caja, reportes y celebraciones.
6. Opcional: activar la verificación en dos pasos (2FA) en la cuenta de Vercel; el CLI lo recomienda.
