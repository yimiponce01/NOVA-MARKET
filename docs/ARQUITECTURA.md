# Arquitectura

## Capas

El proyecto conserva las tres capas del informe:

1. **Presentación:** React + Vite. Las páginas consumen JSON y nunca acceden directamente a PostgreSQL.
2. **Lógica de negocio:** Express, rutas, validadores, servicios y middleware de autorización.
3. **Persistencia:** repositorios/servicios SQL sobre `pg.Pool`, migraciones versionadas y transacciones.

## Flujo

```text
React → apiClient → API REST → autenticación/autorización → servicio → PostgreSQL
```

Las respuestas usan:

```json
{
  "success": true,
  "data": {},
  "message": "Operación realizada."
}
```

Los errores incluyen `success: false`, `message`, `code` y, para validación, `details`.

## Transacciones críticas

- Confirmar venta: bloquea venta e inventarios, valida pago, descuenta stock, crea movimientos, alertas y auditoría.
- Cerrar caja: calcula pagos aprobados por método, esperado, diferencia y auditoría.
- Crear/recepcionar orden: conserva detalles; la recepción incrementa inventario, movimientos y lotes.
- Emitir comprobante: bloquea correlativo, crea comprobante y actualiza la referencia compatible en venta.

## Seguridad

- Identidad y contraseñas: Supabase Auth. El frontend inicia sesión con signInWithPassword y envía el access token como Authorization: Bearer.
- El backend valida el token con Supabase Auth (/auth/v1/user) y resuelve la identidad mediante public.usuario.auth_user_id; rol y estado proceden de public.usuario y public.rol.
- Los roles se comprueban en backend; la navegación del frontend no sustituye la autorización del servidor.
- Helmet, CORS configurable, límite de JSON y rate limit en /api/auth.
- SQL parametrizado y auditoría de operaciones críticas.

La trazabilidad del flujo POS y su validación E2E local están en [Sesión 30](s30/README.md). No se probó este flujo contra producción.
