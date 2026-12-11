# Diagramas

## Dependencias

```mermaid
flowchart LR
  POS[POS React] -->|POST /ventas + Idempotency-Key| ROUTE[Ruta Express]
  ROUTE --> AUTH[Autenticación y rol CAJERO]
  ROUTE --> VALID[Validación de cuerpo y clave]
  ROUTE --> APP[Servicio de aplicación]
  APP --> PORT[ISaleRepository]
  PORT -.implementa.-> REPO[SaleRepository]
  REPO --> TX[Transacción PostgreSQL]
  TX --> DB[(venta + venta_idempotencia + auditoria)]
  APP --> PORT
  ROUTE --> ERROR[Error handler JSON existente]
```

El caso de uso separado se limita al inicio de venta. Las otras operaciones de ventas mantienen los servicios y rutas existentes.

## Secuencia normal y reintento equivalente

```mermaid
sequenceDiagram
  actor Cajero
  participant API as Ruta/validador
  participant App as Servicio de aplicación
  participant Repo as SaleRepository
  participant DB as PostgreSQL
  Cajero->>API: POST /ventas, JWT, Idempotency-Key, cashRegisterId
  API->>API: Autenticar, autorizar CAJERO y validar entrada
  API->>App: createSale(command, actor, key)
  App->>Repo: createDraft(command, actor, key, fingerprint)
  Repo->>DB: BEGIN
  Repo->>DB: Buscar clave existente
  Repo->>DB: Comprobar turno abierto
  Repo->>DB: Insertar clave, venta y auditoría; asociar venta
  Repo->>DB: COMMIT
  Repo-->>App: saleId, replayed=false
  App->>Repo: getSale(saleId, userId)
  Repo-->>App: DTO persistido
  App-->>API: DTO y replayed=false
  API-->>Cajero: 201 + DTO
  Cajero->>API: Reintento equivalente con la misma clave
  API->>App: createSale(command, actor, key)
  App->>Repo: createDraft(...)
  Repo->>DB: Conflicto de clave; leer huella y saleId existentes
  Repo-->>API: DTO de esa venta, replayed=true
  API-->>Cajero: 201 + Idempotency-Replayed: true
```

## Secuencia de fallo y conflicto

```mermaid
sequenceDiagram
  actor Cajero
  participant API as Ruta/validador
  participant App as Servicio de aplicación
  participant Repo as SaleRepository
  participant DB as PostgreSQL
  participant Error as Error handler
  Cajero->>API: POST /ventas
  API->>App: Entrada válida, actor autorizado y clave
  App->>Repo: createDraft(...)
  Repo->>DB: BEGIN; leer clave y validar turno
  Repo->>DB: Insertar clave y venta; falla auditoría
  Repo->>DB: ROLLBACK
  Repo-->>App: Error técnico
  App-->>Error: Error propagado al middleware
  Error-->>Cajero: 500 INTERNAL_ERROR genérico
  Note over DB: No se confirma ni clave, ni venta, ni auditoría
  Cajero->>API: Reintento con clave guardada, pero otro cashRegisterId
  API->>App: Solicitud validada
  App->>Repo: createDraft(..., nueva huella)
  Repo->>DB: Encuentra clave ya confirmada con otra huella
  Repo-->>Error: AppError 409 IDEMPOTENCY_KEY_REUSED
  Error-->>Cajero: 409 con mensaje público sin SQL
```
