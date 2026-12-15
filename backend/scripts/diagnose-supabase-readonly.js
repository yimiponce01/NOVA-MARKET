import 'dotenv/config';
import pg from 'pg';

let currentPhase = 'target_validation';
let failurePhase = null;

function safeTechnicalCode(error) {
  const candidates = [error?.code, error?.cause?.code];
  return candidates.find((code) => typeof code === 'string'
    && /^[A-Z0-9][A-Z0-9_-]{0,63}$/.test(code)) || null;
}

function classifyFailure(phase, code) {
  if (phase === 'target_validation' || phase === 'client_configuration') return 'configuración';
  if (/(?:TLS|SSL|CERT|CERTIFICATE)/i.test(code || '')) return 'TLS';
  if (phase === 'connect' || phase === 'cleanup') return 'conexión';
  if (phase === 'begin_read_only' || phase === 'rollback') return 'transacción';
  return 'consulta';
}

const MIGRATIONS = [
  '001_initial_schema.sql',
  '002_support_functions.sql',
  '003_supabase_auth.sql',
  '004_sales_payment_idempotency.sql',
  '005_sale_creation_idempotency.sql',
  '006_customer_birthdays.sql',
];

const EXPECTED_TABLES_001 = [
  'rol', 'usuario', 'cliente', 'categoria', 'producto', 'inventario',
  'movimiento_inventario', 'alerta_stock', 'proveedor', 'orden_compra',
  'detalle_orden_compra', 'lote', 'caja', 'cierre_caja', 'venta',
  'detalle_venta', 'pago', 'comprobante', 'reporte', 'auditoria',
  'configuracion', 'respaldo',
];

const EXPECTED_CONSTRAINTS_001 = [
  ['rol', 'rol_pkey', 'p', 'PRIMARY KEY (id_rol)'],
  ['rol', 'rol_nombre_key', 'u', 'UNIQUE (nombre)'],
  ['usuario', 'usuario_pkey', 'p', 'PRIMARY KEY (id_usuario)'],
  ['usuario', 'usuario_id_rol_fkey', 'f', 'FOREIGN KEY (id_rol) REFERENCES rol(id_rol)'],
  ['usuario', 'usuario_dni_key', 'u', 'UNIQUE (dni)'],
  ['usuario', 'usuario_correo_key', 'u', 'UNIQUE (correo)'],
  ['usuario', 'usuario_usuario_key', 'u', 'UNIQUE (usuario)'],
  ['usuario', 'usuario_estado_check', 'c', "CHECK (estado IN ('ACTIVO','INACTIVO','BLOQUEADO'))"],
  ['cliente', 'cliente_pkey', 'p', 'PRIMARY KEY (id_cliente)'],
  ['cliente', 'cliente_dni_key', 'u', 'UNIQUE (dni)'],
  ['cliente', 'cliente_ruc_key', 'u', 'UNIQUE (ruc)'],
  ['categoria', 'categoria_pkey', 'p', 'PRIMARY KEY (id_categoria)'],
  ['categoria', 'categoria_nombre_key', 'u', 'UNIQUE (nombre)'],
  ['producto', 'producto_pkey', 'p', 'PRIMARY KEY (id_producto)'],
  ['producto', 'producto_id_categoria_fkey', 'f', 'FOREIGN KEY (id_categoria) REFERENCES categoria(id_categoria)'],
  ['producto', 'producto_codigo_barra_key', 'u', 'UNIQUE (codigo_barra)'],
  ['producto', 'producto_precio_venta_check', 'c', 'CHECK (precio_venta > 0)'],
  ['producto', 'producto_stock_minimo_check', 'c', 'CHECK (stock_minimo >= 0)'],
  ['inventario', 'inventario_pkey', 'p', 'PRIMARY KEY (id_inventario)'],
  ['inventario', 'inventario_id_producto_key', 'u', 'UNIQUE (id_producto)'],
  ['inventario', 'inventario_id_producto_fkey', 'f', 'FOREIGN KEY (id_producto) REFERENCES producto(id_producto)'],
  ['inventario', 'inventario_stock_actual_check', 'c', 'CHECK (stock_actual >= 0)'],
  ['inventario', 'inventario_stock_minimo_check', 'c', 'CHECK (stock_minimo >= 0)'],
  ['movimiento_inventario', 'movimiento_inventario_pkey', 'p', 'PRIMARY KEY (id_movimiento)'],
  ['movimiento_inventario', 'movimiento_inventario_id_producto_fkey', 'f', 'FOREIGN KEY (id_producto) REFERENCES producto(id_producto)'],
  ['movimiento_inventario', 'movimiento_inventario_id_usuario_fkey', 'f', 'FOREIGN KEY (id_usuario) REFERENCES usuario(id_usuario)'],
  ['movimiento_inventario', 'movimiento_inventario_tipo_movimiento_check', 'c', "CHECK (tipo_movimiento IN ('INGRESO','SALIDA_VENTA','AJUSTE'))"],
  ['movimiento_inventario', 'movimiento_inventario_cantidad_check', 'c', 'CHECK (cantidad > 0)'],
  ['alerta_stock', 'alerta_stock_pkey', 'p', 'PRIMARY KEY (id_alerta)'],
  ['alerta_stock', 'alerta_stock_id_producto_fkey', 'f', 'FOREIGN KEY (id_producto) REFERENCES producto(id_producto)'],
  ['alerta_stock', 'alerta_stock_tipo_alerta_check', 'c', "CHECK (tipo_alerta IN ('STOCK_MINIMO','AGOTADO','PROXIMO_VENCER'))"],
  ['alerta_stock', 'alerta_stock_estado_check', 'c', "CHECK (estado IN ('PENDIENTE','ATENDIDA'))"],
  ['proveedor', 'proveedor_pkey', 'p', 'PRIMARY KEY (id_proveedor)'],
  ['proveedor', 'proveedor_ruc_key', 'u', 'UNIQUE (ruc)'],
  ['orden_compra', 'orden_compra_pkey', 'p', 'PRIMARY KEY (id_orden)'],
  ['orden_compra', 'orden_compra_id_proveedor_fkey', 'f', 'FOREIGN KEY (id_proveedor) REFERENCES proveedor(id_proveedor)'],
  ['orden_compra', 'orden_compra_id_usuario_fkey', 'f', 'FOREIGN KEY (id_usuario) REFERENCES usuario(id_usuario)'],
  ['orden_compra', 'orden_compra_estado_check', 'c', "CHECK (estado IN ('PENDIENTE','APROBADA','ENVIADA','RECIBIDA','ANULADA'))"],
  ['orden_compra', 'orden_compra_total_check', 'c', 'CHECK (total >= 0)'],
  ['detalle_orden_compra', 'detalle_orden_compra_pkey', 'p', 'PRIMARY KEY (id_detalle)'],
  ['detalle_orden_compra', 'detalle_orden_compra_id_orden_fkey', 'f', 'FOREIGN KEY (id_orden) REFERENCES orden_compra(id_orden) ON DELETE CASCADE'],
  ['detalle_orden_compra', 'detalle_orden_compra_id_producto_fkey', 'f', 'FOREIGN KEY (id_producto) REFERENCES producto(id_producto)'],
  ['detalle_orden_compra', 'detalle_orden_compra_cantidad_check', 'c', 'CHECK (cantidad > 0)'],
  ['detalle_orden_compra', 'detalle_orden_compra_cantidad_recibida_check', 'c', 'CHECK (cantidad_recibida >= 0)'],
  ['detalle_orden_compra', 'detalle_orden_compra_precio_compra_check', 'c', 'CHECK (precio_compra > 0)'],
  ['detalle_orden_compra', 'detalle_orden_compra_subtotal_check', 'c', 'CHECK (subtotal > 0)'],
  ['lote', 'lote_pkey', 'p', 'PRIMARY KEY (id_lote)'],
  ['lote', 'lote_id_producto_fkey', 'f', 'FOREIGN KEY (id_producto) REFERENCES producto(id_producto)'],
  ['lote', 'lote_id_orden_fkey', 'f', 'FOREIGN KEY (id_orden) REFERENCES orden_compra(id_orden)'],
  ['lote', 'lote_producto_numero_lote_key', 'u', 'UNIQUE (id_producto, numero_lote)'],
  ['lote', 'lote_cantidad_check', 'c', 'CHECK (cantidad > 0)'],
  ['caja', 'caja_pkey', 'p', 'PRIMARY KEY (id_caja)'],
  ['caja', 'caja_codigo_key', 'u', 'UNIQUE (codigo)'],
  ['cierre_caja', 'cierre_caja_pkey', 'p', 'PRIMARY KEY (id_cierre)'],
  ['cierre_caja', 'cierre_caja_id_caja_fkey', 'f', 'FOREIGN KEY (id_caja) REFERENCES caja(id_caja)'],
  ['cierre_caja', 'cierre_caja_id_usuario_fkey', 'f', 'FOREIGN KEY (id_usuario) REFERENCES usuario(id_usuario)'],
  ['cierre_caja', 'cierre_caja_monto_inicial_check', 'c', 'CHECK (monto_inicial >= 0)'],
  ['cierre_caja', 'cierre_caja_estado_check', 'c', "CHECK (estado IN ('ABIERTA','CERRADA'))"],
  ['venta', 'venta_pkey', 'p', 'PRIMARY KEY (id_venta)'],
  ['venta', 'venta_id_cliente_fkey', 'f', 'FOREIGN KEY (id_cliente) REFERENCES cliente(id_cliente)'],
  ['venta', 'venta_id_usuario_fkey', 'f', 'FOREIGN KEY (id_usuario) REFERENCES usuario(id_usuario)'],
  ['venta', 'venta_id_caja_fkey', 'f', 'FOREIGN KEY (id_caja) REFERENCES caja(id_caja)'],
  ['venta', 'venta_total_check', 'c', 'CHECK (total >= 0)'],
  ['venta', 'venta_estado_check', 'c', "CHECK (estado IN ('EN_PROCESO','PAGADA','ANULADA'))"],
  ['detalle_venta', 'detalle_venta_pkey', 'p', 'PRIMARY KEY (id_detalle)'],
  ['detalle_venta', 'detalle_venta_id_venta_fkey', 'f', 'FOREIGN KEY (id_venta) REFERENCES venta(id_venta) ON DELETE CASCADE'],
  ['detalle_venta', 'detalle_venta_id_producto_fkey', 'f', 'FOREIGN KEY (id_producto) REFERENCES producto(id_producto)'],
  ['detalle_venta', 'detalle_venta_cantidad_check', 'c', 'CHECK (cantidad > 0)'],
  ['detalle_venta', 'detalle_venta_precio_unitario_check', 'c', 'CHECK (precio_unitario > 0)'],
  ['detalle_venta', 'detalle_venta_subtotal_check', 'c', 'CHECK (subtotal > 0)'],
  ['detalle_venta', 'detalle_venta_id_venta_id_producto_key', 'u', 'UNIQUE (id_venta, id_producto)'],
  ['pago', 'pago_pkey', 'p', 'PRIMARY KEY (id_pago)'],
  ['pago', 'pago_id_venta_fkey', 'f', 'FOREIGN KEY (id_venta) REFERENCES venta(id_venta) ON DELETE CASCADE'],
  ['pago', 'pago_monto_check', 'c', 'CHECK (monto > 0)'],
  ['pago', 'pago_metodo_pago_check', 'c', "CHECK (metodo_pago IN ('EFECTIVO','TARJETA','YAPE','PLIN'))"],
  ['pago', 'pago_estado_check', 'c', "CHECK (estado IN ('PENDIENTE','APROBADO','RECHAZADO'))"],
  ['comprobante', 'comprobante_pkey', 'p', 'PRIMARY KEY (id_comprobante)'],
  ['comprobante', 'comprobante_id_venta_fkey', 'f', 'FOREIGN KEY (id_venta) REFERENCES venta(id_venta)'],
  ['comprobante', 'comprobante_tipo_check', 'c', "CHECK (tipo IN ('BOLETA','FACTURA'))"],
  ['comprobante', 'comprobante_estado_check', 'c', "CHECK (estado IN ('GENERADO','ENVIADO','ACEPTADO','RECHAZADO'))"],
  ['comprobante', 'comprobante_tipo_serie_numero_key', 'u', 'UNIQUE (tipo, serie, numero)'],
  ['reporte', 'reporte_pkey', 'p', 'PRIMARY KEY (id_reporte)'],
  ['reporte', 'reporte_id_usuario_fkey', 'f', 'FOREIGN KEY (id_usuario) REFERENCES usuario(id_usuario)'],
  ['auditoria', 'auditoria_pkey', 'p', 'PRIMARY KEY (id_auditoria)'],
  ['auditoria', 'auditoria_id_usuario_fkey', 'f', 'FOREIGN KEY (id_usuario) REFERENCES usuario(id_usuario)'],
  ['configuracion', 'configuracion_pkey', 'p', 'PRIMARY KEY (clave)'],
  ['respaldo', 'respaldo_pkey', 'p', 'PRIMARY KEY (id_respaldo)'],
  ['respaldo', 'respaldo_id_usuario_fkey', 'f', 'FOREIGN KEY (id_usuario) REFERENCES usuario(id_usuario)'],
];

function readExpectedTarget() {
  const databaseUrl = process.env.DATABASE_URL;
  const expectedHost = process.env.SUPABASE_DIAG_EXPECTED_HOST?.trim().toLowerCase();
  const expectedPort = process.env.SUPABASE_DIAG_EXPECTED_PORT?.trim();
  const expectedDatabase = process.env.SUPABASE_DIAG_EXPECTED_DATABASE?.trim();
  const approval = process.env.SUPABASE_DIAG_APPROVAL;

  if (!databaseUrl || !expectedHost || !expectedPort || !expectedDatabase
    || approval !== 'CONFIRMED_READ_ONLY') {
    throw new Error('Falta DATABASE_URL, la aprobación de solo lectura o algún dato de destino esperado.');
  }

  let url;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new Error('DATABASE_URL no tiene un formato PostgreSQL válido.');
  }

  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('DATABASE_URL debe usar el protocolo PostgreSQL.');
  }

  const actualHost = url.hostname.toLowerCase();
  const actualPort = url.port || '5432';
  const actualDatabase = decodeURIComponent(url.pathname.replace(/^\//, ''));

  if (actualHost !== expectedHost || actualPort !== expectedPort || actualDatabase !== expectedDatabase) {
    throw new Error('DATABASE_URL no coincide con el host, puerto y base aprobados.');
  }

  return { databaseUrl, actualHost, actualPort, actualDatabase };
}

const queries = {
  serverIdentity: `
    SELECT current_database() AS database_name,
           current_user AS connection_role,
           inet_server_addr()::text AS server_address,
           inet_server_port() AS server_port,
           current_setting('server_version') AS server_version,
           r.rolsuper AS is_superuser,
           r.rolbypassrls AS bypasses_rls
    FROM pg_catalog.pg_roles r
    WHERE r.rolname = current_user
  `,
  relations: `
    SELECT n.nspname AS schema_name, c.relname AS relation_name,
           c.relkind AS relation_kind, pg_catalog.pg_get_userbyid(c.relowner) AS owner,
           c.relrowsecurity AS rls_enabled,
           c.relforcerowsecurity AS force_rls
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
    ORDER BY c.relkind, c.relname
  `,
  columns: `
    SELECT n.nspname AS schema_name, c.relname AS table_name,
           a.attnum AS ordinal_position, a.attname AS column_name,
           pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
           t.typname AS udt_name,
           CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END AS is_nullable,
           (ad.adbin IS NOT NULL) AS has_default,
           CASE WHEN ad.adbin IS NULL THEN NULL
                WHEN pg_catalog.pg_get_expr(ad.adbin, ad.adrelid) LIKE 'nextval(%' THEN 'SEQUENCE'
                WHEN pg_catalog.pg_get_expr(ad.adbin, ad.adrelid) IN ('now()', 'CURRENT_TIMESTAMP', 'CURRENT_DATE') THEN 'TIME_FUNCTION'
                WHEN pg_catalog.pg_get_expr(ad.adbin, ad.adrelid) IN ('true', 'false') THEN 'BOOLEAN_LITERAL'
                WHEN pg_catalog.pg_get_expr(ad.adbin, ad.adrelid) ~ '^-?[0-9]+([.][0-9]+)?(::[a-zA-Z_ ]+)?$' THEN 'NUMERIC_LITERAL'
                ELSE 'REDACTED_LITERAL_OR_EXPRESSION' END AS default_kind,
           md5(pg_catalog.pg_get_expr(ad.adbin, ad.adrelid)) AS default_md5,
           (a.attidentity <> '') AS is_identity,
           CASE a.attidentity WHEN 'a' THEN 'ALWAYS' WHEN 'd' THEN 'BY DEFAULT' ELSE NULL END AS identity_generation,
           a.attgenerated AS generated_kind
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
    LEFT JOIN pg_catalog.pg_attrdef ad ON ad.adrelid = c.oid AND ad.adnum = a.attnum
    WHERE n.nspname = 'public' AND a.attnum > 0 AND NOT a.attisdropped
      AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
    ORDER BY c.relname, a.attnum
  `,
  constraints: `
    SELECT n.nspname AS schema_name, t.relname AS table_name,
           c.conname AS constraint_name, c.contype AS constraint_type_code,
           CASE c.contype WHEN 'p' THEN 'PRIMARY KEY' WHEN 'f' THEN 'FOREIGN KEY'
                WHEN 'u' THEN 'UNIQUE' WHEN 'c' THEN 'CHECK'
                WHEN 'x' THEN 'EXCLUSION' ELSE c.contype::text END AS constraint_type,
           c.convalidated AS validated,
           pg_catalog.pg_get_constraintdef(c.oid, true) AS definition,
           md5(pg_catalog.pg_get_constraintdef(c.oid, true)) AS definition_md5
    FROM pg_catalog.pg_constraint c
    JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
    ORDER BY t.relname, c.conname
  `,
  indexes: `
    SELECT schemaname, tablename, indexname,
           md5(indexdef) AS definition_md5,
           regexp_replace(indexdef, $$'([^']|'')*'$$, '''[REDACTED]''', 'g') AS definition_sanitized
    FROM pg_catalog.pg_indexes
    WHERE schemaname = 'public'
    ORDER BY tablename, indexname
  `,
  functions: `
    SELECT n.nspname AS schema_name, p.proname AS function_name,
           pg_catalog.pg_get_function_identity_arguments(p.oid) AS arguments,
           pg_catalog.pg_get_function_result(p.oid) AS result_type,
           l.lanname AS language, p.prosecdef AS security_definer,
           p.proconfig AS function_settings,
           md5(pg_catalog.pg_get_functiondef(p.oid)) AS definition_md5,
           has_function_privilege(current_user, p.oid, 'EXECUTE') AS executable_by_connection_role
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    JOIN pg_catalog.pg_language l ON l.oid = p.prolang
    WHERE n.nspname = 'public'
      AND p.prokind IN ('f', 'p')
    ORDER BY p.proname, arguments
  `,
  triggers: `
    SELECT n.nspname AS schema_name, t.relname AS table_name,
           g.tgname AS trigger_name, g.tgenabled AS enabled_state,
           regexp_replace(pg_catalog.pg_get_triggerdef(g.oid, true), $$'([^']|'')*'$$, '''[REDACTED]''', 'g') AS definition_sanitized,
           pn.nspname AS function_schema, p.proname AS function_name
    FROM pg_catalog.pg_trigger g
    JOIN pg_catalog.pg_class t ON t.oid = g.tgrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
    JOIN pg_catalog.pg_proc p ON p.oid = g.tgfoid
    JOIN pg_catalog.pg_namespace pn ON pn.oid = p.pronamespace
    WHERE NOT g.tgisinternal
      AND (n.nspname = 'public' OR (n.nspname = 'auth' AND t.relname = 'users'))
    ORDER BY n.nspname, t.relname, g.tgname
  `,
  policies: `
    SELECT schemaname, tablename, policyname, permissive,
           roles, cmd,
           (qual IS NOT NULL) AS has_qual,
           md5(qual) AS qual_md5,
           (with_check IS NOT NULL) AS has_with_check,
           md5(with_check) AS with_check_md5
    FROM pg_catalog.pg_policies
    WHERE schemaname = 'public'
    ORDER BY tablename, policyname
  `,
  effectiveTablePrivileges: `
    SELECT n.nspname AS schema_name, c.relname AS table_name,
           has_table_privilege(current_user, c.oid, 'SELECT') AS can_select,
           has_table_privilege(current_user, c.oid, 'INSERT') AS can_insert,
           has_table_privilege(current_user, c.oid, 'UPDATE') AS can_update,
           has_table_privilege(current_user, c.oid, 'DELETE') AS can_delete,
           has_table_privilege(current_user, c.oid, 'TRUNCATE') AS can_truncate,
           has_table_privilege(current_user, c.oid, 'REFERENCES') AS can_reference,
           has_table_privilege(current_user, c.oid, 'TRIGGER') AS can_create_trigger
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
    ORDER BY c.relname
  `,
  effectiveSequencePrivileges: `
    SELECT n.nspname AS schema_name, c.relname AS sequence_name,
           has_sequence_privilege(current_user, c.oid, 'USAGE') AS can_use,
           has_sequence_privilege(current_user, c.oid, 'SELECT') AS can_select,
           has_sequence_privilege(current_user, c.oid, 'UPDATE') AS can_update
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'S'
    ORDER BY c.relname
  `,
  explicitTableAcl: `
    SELECT n.nspname AS schema_name, c.relname AS table_name,
           CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE grantee.rolname END AS grantee,
           a.privilege_type, a.is_grantable
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL pg_catalog.aclexplode(
      COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))
    ) a
    LEFT JOIN pg_catalog.pg_roles grantee ON grantee.oid = a.grantee
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
    ORDER BY c.relname, grantee, a.privilege_type
  `,
  connectionSchemaPrivileges: `
    SELECT nspname AS schema_name,
           has_schema_privilege(current_user, oid, 'USAGE') AS can_use,
           has_schema_privilege(current_user, oid, 'CREATE') AS can_create
    FROM pg_catalog.pg_namespace
    WHERE nspname IN ('public', 'auth')
    ORDER BY nspname
  `,
  relevantApiRoles: `
    SELECT rolname, rolsuper, rolbypassrls, rolinherit
    FROM pg_catalog.pg_roles
    WHERE rolname IN ('anon', 'authenticated', 'service_role')
    ORDER BY rolname
  `,
  workerRole: `
    SELECT nombre, estado
    FROM public.rol
    WHERE nombre = 'CAJERO'
  `,
  apiRoleTablePrivileges: `
    SELECT r.rolname AS role_name, c.relname AS table_name,
           has_table_privilege(r.oid, c.oid, 'SELECT') AS can_select,
           has_table_privilege(r.oid, c.oid, 'INSERT') AS can_insert,
           has_table_privilege(r.oid, c.oid, 'UPDATE') AS can_update,
           has_table_privilege(r.oid, c.oid, 'DELETE') AS can_delete
    FROM pg_catalog.pg_roles r
    CROSS JOIN pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE r.rolname IN ('anon', 'authenticated', 'service_role')
      AND n.nspname = 'public'
      AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
    ORDER BY r.rolname, c.relname
  `,
  apiRoleFunctionPrivileges: `
    SELECT r.rolname AS role_name, n.nspname AS schema_name, p.proname AS function_name,
           pg_catalog.pg_get_function_identity_arguments(p.oid) AS arguments,
           has_function_privilege(r.oid, p.oid, 'EXECUTE') AS can_execute
    FROM pg_catalog.pg_roles r
    CROSS JOIN pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE r.rolname IN ('anon', 'authenticated', 'service_role')
      AND n.nspname = 'public'
      AND p.prokind IN ('f', 'p')
    ORDER BY r.rolname, p.proname, arguments
  `,
  birthdayAndIdempotencyColumns: `
    SELECT n.nspname AS schema_name, c.relname AS table_name,
           a.attnum AS ordinal_position, a.attname AS column_name,
           pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
           t.typname AS udt_name,
           CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END AS is_nullable,
           (ad.adbin IS NOT NULL) AS has_default,
           CASE WHEN ad.adbin IS NULL THEN NULL
                WHEN pg_catalog.pg_get_expr(ad.adbin, ad.adrelid) LIKE 'nextval(%' THEN 'SEQUENCE'
                WHEN pg_catalog.pg_get_expr(ad.adbin, ad.adrelid) IN ('now()', 'CURRENT_TIMESTAMP', 'CURRENT_DATE') THEN 'TIME_FUNCTION'
                WHEN pg_catalog.pg_get_expr(ad.adbin, ad.adrelid) IN ('true', 'false') THEN 'BOOLEAN_LITERAL'
                WHEN pg_catalog.pg_get_expr(ad.adbin, ad.adrelid) ~ '^-?[0-9]+([.][0-9]+)?(::[a-zA-Z_ ]+)?$' THEN 'NUMERIC_LITERAL'
                ELSE 'REDACTED_LITERAL_OR_EXPRESSION' END AS default_kind,
           md5(pg_catalog.pg_get_expr(ad.adbin, ad.adrelid)) AS default_md5
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
    LEFT JOIN pg_catalog.pg_attrdef ad ON ad.adrelid = c.oid AND ad.adnum = a.attnum
    WHERE n.nspname = 'public' AND a.attnum > 0 AND NOT a.attisdropped
      AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND (
        (c.relname = 'pago' AND a.attname = 'idempotency_key')
        OR (c.relname = 'usuario' AND a.attname = 'auth_user_id')
        OR (c.relname = 'cliente' AND a.attname IN (
          'fecha_nacimiento', 'datos_verificados',
          'verificado_en', 'consentimiento_datos_en'
        ))
        OR c.relname IN ('venta_idempotencia', 'felicitacion_cumpleanos')
      )
    ORDER BY c.relname, a.attnum
  `,
  authUserIdLink: `
    SELECT c.conname AS constraint_name,
           pg_catalog.pg_get_constraintdef(c.oid, true) AS definition,
           c.convalidated AS validated
    FROM pg_catalog.pg_constraint c
    WHERE c.conrelid = to_regclass('public.usuario')
      AND c.contype = 'f'
      AND c.conkey = ARRAY[(
        SELECT a.attnum FROM pg_catalog.pg_attribute a
        WHERE a.attrelid = to_regclass('public.usuario')
          AND a.attname = 'auth_user_id' AND NOT a.attisdropped
      )]::smallint[]
  `,
};

const expectedObjects = [
  ...EXPECTED_TABLES_001.map((name) => ({ migration: MIGRATIONS[0], object: `public.${name}`, kind: 'table' })),
  ...EXPECTED_CONSTRAINTS_001.map(([table, name, constraintType, definition]) => ({
    migration: MIGRATIONS[0], object: `public.${name}`, kind: 'constraint',
    table, constraintType, definition,
  })),
  ...[
    'idx_producto_nombre', 'idx_mov_producto_fecha', 'idx_alerta_estado',
    'uq_turno_abierto', 'idx_venta_caja_fecha', 'idx_detalle_producto',
    'idx_auditoria_fecha',
  ].map((name) => ({ migration: MIGRATIONS[0], object: `public.${name}`, kind: 'index' })),
  { migration: MIGRATIONS[1], object: 'public.nova_actualizar_alerta_stock()', kind: 'function', schema: 'public', name: 'nova_actualizar_alerta_stock', arguments: '' },
  { migration: MIGRATIONS[1], object: 'public.inventario.trg_inventario_alerta', kind: 'trigger' },
  { migration: MIGRATIONS[2], object: 'public.usuario.auth_user_id uuid', kind: 'column' },
  { migration: MIGRATIONS[2], object: 'public.usuario_auth_user_id_fkey', kind: 'constraint', table: 'usuario', constraintType: 'f', definition: 'FOREIGN KEY (auth_user_id) REFERENCES auth.users(id) ON DELETE RESTRICT' },
  { migration: MIGRATIONS[2], object: 'public.uq_usuario_auth_user_id', kind: 'index' },
  { migration: MIGRATIONS[2], object: 'public.nova_create_worker_profile()', kind: 'function', schema: 'public', name: 'nova_create_worker_profile', arguments: '' },
  { migration: MIGRATIONS[2], object: 'public.nova_link_verified_auth_user()', kind: 'function', schema: 'public', name: 'nova_link_verified_auth_user', arguments: '' },
  { migration: MIGRATIONS[2], object: 'public.rol.CAJERO (rol de las cuentas nuevas desde 014)', kind: 'role-row' },
  { migration: MIGRATIONS[2], object: 'auth.users.nova_auth_user_profile', kind: 'trigger' },
  { migration: MIGRATIONS[2], object: 'auth.users.nova_auth_user_confirm_profile', kind: 'trigger' },
  { migration: MIGRATIONS[3], object: 'public.pago.idempotency_key uuid', kind: 'column' },
  { migration: MIGRATIONS[3], object: 'public.uq_pago_idempotency_key', kind: 'index' },
  { migration: MIGRATIONS[4], object: 'public.venta_idempotencia', kind: 'table' },
  { migration: MIGRATIONS[4], object: 'public.pk_venta_idempotencia', kind: 'constraint', table: 'venta_idempotencia', constraintType: 'p', definition: 'PRIMARY KEY (id_usuario, clave)' },
  { migration: MIGRATIONS[4], object: 'public.venta_idempotencia_id_usuario_fkey', kind: 'constraint', table: 'venta_idempotencia', constraintType: 'f', definition: 'FOREIGN KEY (id_usuario) REFERENCES usuario(id_usuario) ON DELETE CASCADE' },
  { migration: MIGRATIONS[4], object: 'public.venta_idempotencia_id_venta_fkey', kind: 'constraint', table: 'venta_idempotencia', constraintType: 'f', definition: 'FOREIGN KEY (id_venta) REFERENCES venta(id_venta) ON DELETE CASCADE' },
  { migration: MIGRATIONS[4], object: 'public.venta_idempotencia_huella_check', kind: 'constraint', table: 'venta_idempotencia', constraintType: 'c', definition: 'CHECK (char_length(huella) = 64)' },
  { migration: MIGRATIONS[4], object: 'public.idx_venta_idempotencia_venta', kind: 'index' },
  { migration: MIGRATIONS[4], object: 'public.venta_idempotencia RLS enabled', kind: 'rls' },
  { migration: MIGRATIONS[5], object: 'public.cliente.fecha_nacimiento date', kind: 'column' },
  { migration: MIGRATIONS[5], object: 'public.cliente.datos_verificados boolean', kind: 'column' },
  { migration: MIGRATIONS[5], object: 'public.cliente.verificado_en timestamp with time zone', kind: 'column' },
  { migration: MIGRATIONS[5], object: 'public.cliente.consentimiento_datos_en timestamp with time zone', kind: 'column' },
  { migration: MIGRATIONS[5], object: 'public.felicitacion_cumpleanos', kind: 'table' },
  { migration: MIGRATIONS[5], object: 'public.felicitacion_cumpleanos_pkey', kind: 'constraint', table: 'felicitacion_cumpleanos', constraintType: 'p', definition: 'PRIMARY KEY (id_felicitacion)' },
  { migration: MIGRATIONS[5], object: 'public.felicitacion_cumpleanos_id_cliente_fkey', kind: 'constraint', table: 'felicitacion_cumpleanos', constraintType: 'f', definition: 'FOREIGN KEY (id_cliente) REFERENCES cliente(id_cliente) ON DELETE CASCADE' },
  { migration: MIGRATIONS[5], object: 'public.uq_felicitacion_cliente_fecha', kind: 'constraint', table: 'felicitacion_cumpleanos', constraintType: 'u', definition: 'UNIQUE (id_cliente, fecha_local)' },
];

function normalizeConstraintDefinition(definition) {
  const protectedTokens = [];
  let value = String(definition || '').trim().replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"/g, (token) => {
    const marker = `__protected_${protectedTokens.length}__`;
    protectedTokens.push(token);
    return marker;
  });
  value = value.toLowerCase().replace(/\s+/g, ' ').replace(/\s*([(),])\s*/g, '$1');
  value = value.replace(/\s*::\s*/g, '::');
  const check = value.match(/^check\((.*)\)$/);
  if (check) {
    let expression = check[1];
    while (expression.startsWith('(') && expression.endsWith(')')) {
      let depth = 0;
      let wrapsWholeExpression = true;
      for (let index = 0; index < expression.length; index += 1) {
        if (expression[index] === '(') depth += 1;
        if (expression[index] === ')') depth -= 1;
        if (depth === 0 && index < expression.length - 1) { wrapsWholeExpression = false; break; }
      }
      if (!wrapsWholeExpression) break;
      expression = expression.slice(1, -1);
    }
    value = `check(${expression})`;
  }
  value = normalizeAnyArrayComparisons(value);
  value = value.replace(/\((char_length\([^)]*\))\)::integer/g, '$1')
    .replace(/(char_length\([^)]*\))::integer/g, '$1')
    .replace(/\(([a-z_][a-z0-9_$]*)\)::(?:character varying|varchar|text|integer|int|numeric|boolean|smallint|bigint)/g, '$1')
    .replace(/::(?:character varying|varchar|text|integer|int|numeric|boolean|smallint|bigint)(?:\[\])?/g, '')
    .replace(/\((-?\d+(?:\.\d+)?)\)/g, '$1');
  value = value.replace(/__protected_(\d+)__/g, (_match, index) => protectedTokens[Number(index)]);
  return value;
}

function stripOuterParentheses(value) {
  let result = value.trim();
  while (result.startsWith('(') && result.endsWith(')')) {
    let depth = 0;
    let wrapsWholeValue = true;
    for (let index = 0; index < result.length; index += 1) {
      if (result[index] === '(') depth += 1;
      else if (result[index] === ')') depth -= 1;
      if (depth === 0 && index < result.length - 1) {
        wrapsWholeValue = false;
        break;
      }
    }
    if (!wrapsWholeValue) break;
    result = result.slice(1, -1).trim();
  }
  return result;
}

function normalizeAnyArrayComparisons(expression) {
  const anyPattern = /=\s*any\s*\(/gi;
  let result = '';
  let cursor = 0;
  let match;
  while ((match = anyPattern.exec(expression))) {
    const open = match.index + match[0].lastIndexOf('(');
    let depth = 1;
    let close = open + 1;
    for (; close < expression.length && depth > 0; close += 1) {
      if (expression[close] === '(') depth += 1;
      else if (expression[close] === ')') depth -= 1;
    }
    if (depth !== 0) continue;
    let inner = stripOuterParentheses(expression.slice(open + 1, close - 1));
    const parenthesizedArray = inner.match(/^\(\s*(array\s*\[[\s\S]*\])\s*\)([\s\S]*)$/i);
    if (parenthesizedArray) inner = `${parenthesizedArray[1]}${parenthesizedArray[2]}`;
    const array = inner.match(/^array\s*\[([\s\S]*)\](?:\s*::\s*[a-z_][a-z0-9_ ]*\[\])?$/i);
    if (!array) continue;
    result += expression.slice(cursor, match.index) + ` in (${array[1]})`;
    cursor = close;
    anyPattern.lastIndex = close;
  }
  return cursor ? result + expression.slice(cursor) : expression;
}

function sanitizeSqlLiterals(sql) {
  return String(sql || '').replace(/'(?:[^']|'')*'/g, "'[REDACTED]'");
}

function normalizeFunctionArguments(argumentsText) {
  return String(argumentsText || '').trim().replace(/\s*,\s*/g, ',').replace(/\s+/g, ' ').toLowerCase();
}

function objectInventoryStatus(item, inventory) {
  if (!inventory) return 'NO VERIFICABLE';
  const { kind, object } = item;

  if (kind === 'table') {
    const relation = inventory.relations.find((row) => row.schema_name === 'public' && row.relation_name === object);
    if (!relation) return 'NO EXISTE';
    return ['r', 'p'].includes(relation.relation_kind) ? 'EXISTE' : 'EXISTE CON DIFERENCIAS';
  }
  if (kind === 'column') {
    const [qualified, expectedType] = object.split(' ');
    const [tableName, columnName] = qualified.replace('public.', '').split('.');
    const column = inventory.columns.find((row) => row.table_name === tableName && row.column_name === columnName);
    if (!column) return 'NO EXISTE';
    return expectedType && column.data_type !== expectedType ? 'EXISTE CON DIFERENCIAS' : 'EXISTE';
  }
  if (kind === 'constraint') {
    const sameName = inventory.constraints.filter((row) => row.schema_name === 'public'
      && row.constraint_name === object.slice('public.'.length));
    const actual = sameName.find((row) => row.table_name === item.table);
    if (!actual) return sameName.length ? 'EXISTE CON DIFERENCIAS' : 'NO EXISTE';
    if (actual.constraint_type_code !== item.constraintType || !actual.validated) {
      return 'EXISTE CON DIFERENCIAS';
    }
    if (!item.definition) return 'NO VERIFICABLE';
    return normalizeConstraintDefinition(actual.definition) === normalizeConstraintDefinition(item.definition)
      ? 'EXISTE Y COINCIDE' : 'EXISTE CON DIFERENCIAS';
  }
  if (kind === 'index') {
    return inventory.indexes.some((row) => row.schemaname === 'public' && row.indexname === object.slice('public.'.length))
      ? 'EXISTE' : 'NO EXISTE';
  }
  if (kind === 'function') {
    const sameName = inventory.functions.filter((row) => row.schema_name === item.schema
      && row.function_name === item.name);
    const actual = sameName.find((row) => row.schema_name === item.schema
      && row.function_name === item.name
      && normalizeFunctionArguments(row.arguments) === normalizeFunctionArguments(item.arguments));
    if (actual) return 'EXISTE Y COINCIDE';
    return sameName.length ? 'EXISTE CON DIFERENCIAS' : 'NO EXISTE';
  }
  if (kind === 'trigger') {
    const [, tableName, triggerName] = object.split('.');
    const schemaName = tableName === 'users' ? 'auth' : 'public';
    return inventory.triggers.some((row) => row.schema_name === schemaName
      && row.table_name === tableName && row.trigger_name === triggerName)
      ? 'EXISTE' : 'NO EXISTE';
  }
  if (kind === 'role-row') {
    if (!inventory.workerRole) return 'NO VERIFICABLE';
    const role = inventory.workerRole.find((row) => row.nombre === 'CAJERO');
    if (!role) return 'NO EXISTE';
    return role.estado === 'ACTIVO' ? 'EXISTE Y COINCIDE' : 'EXISTE CON DIFERENCIAS';
  }
  if (kind === 'rls') {
    const relation = inventory.relations.find((row) => row.schema_name === 'public'
      && row.relation_name === 'venta_idempotencia');
    if (!relation) return 'NO EXISTE';
    return relation.rls_enabled ? 'EXISTE Y COINCIDE' : 'EXISTE CON DIFERENCIAS';
  }
  return 'NO VERIFICABLE';
}

async function main() {
  currentPhase = 'target_validation';
  const target = readExpectedTarget();
  currentPhase = 'client_configuration';
  const options = {
    connectionString: target.databaseUrl,
    connectionTimeoutMillis: 10000,
    statement_timeout: 8000,
    query_timeout: 10000,
    lock_timeout: 3000,
  };
  if (process.env.DATABASE_SSL?.toLowerCase() === 'true') {
    options.ssl = { rejectUnauthorized: true };
  }

  const client = new pg.Client(options);
  let transactionOpen = false;
  let queryNumber = 0;
  const report = { catalogQueries: {}, dataReads: {} };

  async function readOnlyQuery(label, sql, { category = 'catalogQueries', proveUnfilteredRows = false } = {}) {
    const savepoint = `diagnose_read_${++queryNumber}`;
    await client.query(`SAVEPOINT ${savepoint}`);
    try {
      if (proveUnfilteredRows) await client.query('SET LOCAL row_security = off');
      const result = await client.query(sql);
      if (proveUnfilteredRows) await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
      await client.query(`RELEASE SAVEPOINT ${savepoint}`);
      const displayRows = label === 'constraints'
        ? result.rows.map(({ definition, ...row }) => ({
          ...row,
          definition_normalized_sanitized: sanitizeSqlLiterals(normalizeConstraintDefinition(definition)),
        }))
        : result.rows;
      report[category][label] = { status: 'OK', rows: displayRows };
      return result.rows;
    } catch (error) {
      await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
      await client.query(`RELEASE SAVEPOINT ${savepoint}`);
      const timeout = ['57014', '55P03', 'QUERY_TIMEOUT', 'ETIMEDOUT'].includes(error.code);
      report[category][label] = {
        status: 'NO VERIFICABLE',
        reason: timeout ? 'TIMEOUT' : 'QUERY_ERROR',
        sqlState: /^[0-9A-Z]{5}$/.test(error.code || '') ? error.code : null,
      };
      return null;
    }
  }

  try {
    currentPhase = 'connect';
    await client.connect();
    currentPhase = 'begin_read_only';
    await client.query('BEGIN READ ONLY');
    transactionOpen = true;

    currentPhase = 'server_identity';
    const identity = await readOnlyQuery('serverIdentity', queries.serverIdentity);
    if (!identity?.[0]) {
      throw new Error('No fue posible verificar la identidad de PostgreSQL.');
    }
    const actual = identity[0];
    // inet_server_* describes the Postgres behind a pooler, not necessarily
    // the URL's public endpoint. The host/port guard already checked the URL.
    if (actual.database_name !== target.actualDatabase) {
      throw new Error('La identidad devuelta por PostgreSQL no coincide con el destino aprobado.');
    }

    currentPhase = 'catalog_diagnostics';
    const relations = await readOnlyQuery('relations', queries.relations);
    const columns = await readOnlyQuery('columns', queries.columns);
    const constraints = await readOnlyQuery('constraints', queries.constraints);
    const indexes = await readOnlyQuery('indexes', queries.indexes);
    const functions = await readOnlyQuery('functions', queries.functions);
    const triggers = await readOnlyQuery('triggers', queries.triggers);
    const policies = await readOnlyQuery('policies', queries.policies);
    const effectiveTablePrivileges = await readOnlyQuery('effectiveTablePrivileges', queries.effectiveTablePrivileges);
    await readOnlyQuery('effectiveSequencePrivileges', queries.effectiveSequencePrivileges);
    await readOnlyQuery('explicitTableAcl', queries.explicitTableAcl);
    await readOnlyQuery('connectionSchemaPrivileges', queries.connectionSchemaPrivileges);
    await readOnlyQuery('relevantApiRoles', queries.relevantApiRoles);
    const workerRole = await readOnlyQuery('workerRole', queries.workerRole, {
      category: 'dataReads',
      proveUnfilteredRows: true,
    });
    await readOnlyQuery('apiRoleTablePrivileges', queries.apiRoleTablePrivileges);
    await readOnlyQuery('apiRoleFunctionPrivileges', queries.apiRoleFunctionPrivileges);
    await readOnlyQuery('birthdayAndIdempotencyColumns', queries.birthdayAndIdempotencyColumns);
    await readOnlyQuery('authUserIdLink', queries.authUserIdLink);

    const ledgerRelation = await readOnlyQuery('migrationLedgerRelation', `
      SELECT c.relkind AS relation_kind,
             pg_catalog.pg_get_userbyid(c.relowner) AS owner,
             c.relrowsecurity AS rls_enabled,
             c.relforcerowsecurity AS force_rls
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = 'schema_migration'
    `);

    let ledgerColumns = null;
    let migrationHistory = null;
    if (ledgerRelation?.length) {
      // Discover actual ledger columns before inspecting any migration rows.
      ledgerColumns = await readOnlyQuery('migrationLedgerColumns', `
        SELECT a.attname AS column_name, a.attnum AS ordinal_position,
               pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
               t.typname AS udt_name,
               CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END AS is_nullable,
               (ad.adbin IS NOT NULL) AS has_default,
               CASE WHEN ad.adbin IS NULL THEN NULL
                    WHEN pg_catalog.pg_get_expr(ad.adbin, ad.adrelid) LIKE 'nextval(%' THEN 'SEQUENCE'
                    WHEN pg_catalog.pg_get_expr(ad.adbin, ad.adrelid) IN ('now()', 'CURRENT_TIMESTAMP', 'CURRENT_DATE') THEN 'TIME_FUNCTION'
                    WHEN pg_catalog.pg_get_expr(ad.adbin, ad.adrelid) IN ('true', 'false') THEN 'BOOLEAN_LITERAL'
                    WHEN pg_catalog.pg_get_expr(ad.adbin, ad.adrelid) ~ '^-?[0-9]+([.][0-9]+)?(::[a-zA-Z_ ]+)?$' THEN 'NUMERIC_LITERAL'
                    ELSE 'REDACTED_LITERAL_OR_EXPRESSION' END AS default_kind,
               md5(pg_catalog.pg_get_expr(ad.adbin, ad.adrelid)) AS default_md5
        FROM pg_catalog.pg_attribute a
        JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
        LEFT JOIN pg_catalog.pg_attrdef ad ON ad.adrelid = c.oid AND ad.adnum = a.attnum
        WHERE n.nspname = 'public' AND c.relname = 'schema_migration'
          AND a.attnum > 0 AND NOT a.attisdropped
        ORDER BY a.attnum
      `);
      if (ledgerColumns?.length) {
        const ledgerRows = await readOnlyQuery('migrationLedgerRows',
          'SELECT to_jsonb(m) AS row_data FROM public.schema_migration AS m',
          { category: 'dataReads', proveUnfilteredRows: true });
        if (ledgerRows) {
          const temporalColumns = ledgerColumns
            .filter((column) => ['date', 'timestamp without time zone', 'timestamp with time zone'].includes(column.data_type))
            .map((column) => column.column_name);
          migrationHistory = [];
          for (const { row_data: row } of ledgerRows) {
            const matched = Object.values(row).find((value) => MIGRATIONS.includes(value));
            if (matched) {
              migrationHistory.push({
                migration: matched,
                temporalValues: Object.fromEntries(temporalColumns
                  .filter((column) => row[column] != null)
                  .map((column) => [column, row[column]])),
              });
            }
          }
          report.migrationHistory = {
            status: 'OK',
            detectedMigrations: migrationHistory,
            rowsNotMatchingLocalMigrationNames: ledgerRows.length - migrationHistory.length,
          };
        } else {
          report.migrationHistory = {
            status: 'NO VERIFICABLE',
            reason: report.dataReads.migrationLedgerRows?.reason || 'No se pudo demostrar visibilidad completa del historial.',
          };
        }
      } else if (ledgerColumns?.length === 0) {
        report.migrationHistory = {
          status: 'NO VERIFICABLE',
          reason: 'El catálogo no mostró columnas legibles en schema_migration.',
        };
      } else {
        report.migrationHistory = {
          status: 'NO VERIFICABLE',
          reason: 'No se pudo inspeccionar la estructura real de schema_migration.',
        };
      }
    } else if (ledgerRelation) {
      report.catalogQueries.migrationLedgerColumns = { status: 'NO EXISTE' };
      report.migrationHistory = { status: 'NO VERIFICABLE', reason: 'public.schema_migration no existe.' };
    } else {
      report.migrationHistory = { status: 'NO VERIFICABLE', reason: 'No se verificó la relación del historial.' };
    }

    const inventory = relations && columns && constraints && indexes && functions && triggers
      ? { relations, columns, constraints, indexes, functions, triggers, workerRole }
      : null;
    const objectChecks = expectedObjects.map((item) => {
      const check = {
        migration: item.migration,
        object: item.object,
        status: objectInventoryStatus(item, inventory),
      };
      if (item.kind === 'constraint') {
        const sameName = inventory?.constraints.filter((row) => row.schema_name === 'public'
          && row.constraint_name === item.object.slice('public.'.length)) || [];
        const actual = sameName.find((row) => row.table_name === item.table) || sameName[0] || null;
        check.expectedConstraint = {
          table: item.table,
          type: item.constraintType,
          definitionNormalized: sanitizeSqlLiterals(normalizeConstraintDefinition(item.definition)),
        };
        check.actualConstraint = actual ? {
          table: actual.table_name,
          type: actual.constraint_type_code,
          definitionNormalized: sanitizeSqlLiterals(normalizeConstraintDefinition(actual.definition)),
          definitionMd5: actual.definition_md5,
        } : null;
      }
      if (item.kind === 'function') {
        check.functionIdentity = { schema: item.schema, name: item.name, arguments: item.arguments };
      }
      return check;
    });

    report.migrationObjectSummary = MIGRATIONS.map((migration) => {
      const objects = objectChecks.filter((item) => item.migration === migration);
      const statuses = objects.map((item) => item.status);
      const present = statuses.filter((status) => status === 'EXISTE' || status === 'EXISTE Y COINCIDE').length;
      const different = statuses.filter((status) => status === 'EXISTE CON DIFERENCIAS').length;
      const missing = statuses.filter((status) => status === 'NO EXISTE').length;
      const unverifiable = statuses.filter((status) => status === 'NO VERIFICABLE').length;
      return {
        migration,
        checkedObjectCount: objects.length,
        selectedObjectPresence: unverifiable ? 'PARCIALMENTE NO VERIFICABLE'
          : different ? 'OBJETOS CON DIFERENCIAS'
            : missing && present ? 'PARCIALMENTE PRESENTE'
              : missing ? 'OBJETOS ESPERADOS NO ENCONTRADOS' : 'OBJETOS ESPERADOS PRESENTES',
        note: 'La presencia por nombre/tipo no certifica equivalencia; revisar definiciones, columnas y restricciones del inventario.',
        counts: { present, different, missing, unverifiable },
      };
    });
    report.expectedObjectInventory = objectChecks;
    report.executionLimits = {
      connectionTimeoutMs: options.connectionTimeoutMillis,
      statementTimeoutMs: options.statement_timeout,
      clientQueryTimeoutMs: options.query_timeout,
      lockTimeoutMs: options.lock_timeout,
    };

    const ledgerLookupSucceeded = report.migrationHistory?.status === 'OK';
    if (ledgerLookupSucceeded) {
      const registered = new Set(migrationHistory.map((row) => row.migration));
      report.migrationRegistrationSummary = MIGRATIONS.map((migration) => ({
        migration,
        history: registered.has(migration) ? 'REGISTRADA' : 'NO REGISTRADA',
      }));
    } else {
      report.migrationRegistrationSummary = MIGRATIONS.map((migration) => ({
        migration,
        history: 'NO VERIFICABLE',
      }));
    }

    report.accessSummary = effectiveTablePrivileges
      ? {
        connectionRole: identity?.[0]?.connection_role || 'NO VERIFICABLE',
        tablesVisible: effectiveTablePrivileges.length,
        tablesWithoutSelect: effectiveTablePrivileges.filter((row) => !row.can_select).map((row) => row.table_name),
        tablesWithoutInsert: effectiveTablePrivileges.filter((row) => !row.can_insert).map((row) => row.table_name),
        tablesWithoutUpdate: effectiveTablePrivileges.filter((row) => !row.can_update).map((row) => row.table_name),
        tablesWithoutDelete: effectiveTablePrivileges.filter((row) => !row.can_delete).map((row) => row.table_name),
      }
      : { status: 'NO VERIFICABLE' };

    console.log(JSON.stringify({
      target: {
        host: target.actualHost,
        port: target.actualPort,
        database: target.actualDatabase,
      },
      report,
    }, null, 2));
  } catch (error) {
    failurePhase = currentPhase;
    throw error;
  } finally {
    if (transactionOpen) {
      currentPhase = 'rollback';
      await client.query('ROLLBACK').catch(() => {});
    }
    currentPhase = 'cleanup';
    await client.end().catch(() => {});
  }
}

main().catch((error) => {
  // Emit only a phase and a validated technical code; never expose original error details.
  const phase = failurePhase || currentPhase;
  const code = safeTechnicalCode(error);
  const classification = classifyFailure(phase, code);
  const codeSummary = code ? `, código=${code}` : '';
  console.error(`Diagnóstico no completado (fase=${phase}, clasificación=${classification}${codeSummary}).`);
  process.exitCode = 1;
});
