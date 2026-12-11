CREATE TABLE IF NOT EXISTS venta_idempotencia (
  id_usuario INT NOT NULL REFERENCES usuario(id_usuario),
  clave VARCHAR(128) NOT NULL,
  hash_solicitud CHAR(64) NOT NULL,
  id_venta BIGINT REFERENCES venta(id_venta),
  creado_en TIMESTAMP NOT NULL DEFAULT NOW(),
  PRIMARY KEY (id_usuario, clave)
);
