# Actividad B – Paquetes y dependencias

> **Nota de continuidad:** el árbol denominado “actual” más abajo es una captura histórica del corte pre-refactor `b4880dd`; el árbol propuesto sigue siendo diseño, no implementación. El alta usa actualmente composición, servicio inyectado y repositorio PostgreSQL documentado en las secciones vigentes del README S29. La corrección del PUT permanece dentro del servicio existente y no implementa una nueva arquitectura. Integración y pruebas actuales: [evidencia 12](evidencia/12-cierre-correcciones-postgres.md).

> **Corte histórico y propuesta:** el árbol y diagrama “actual” de esta actividad describen el código previo al refactor, verificado en el árbol de trabajo sobre `b4880dd`; no representan el commit de la evidencia 05 (`114df80`) ni el árbol actual basado en `52327dc`, con correcciones locales sin commit. El diagrama y árbol propuestos siguen siendo diseño, no implementación. Para el estado actual ver Actividad C y las evidencias 09–11. `evidencia/04-cambios.md` mantiene líneas históricas y quedó superada por [evidencia/07-cambios-actualizados.md](evidencia/07-cambios-actualizados.md).

## Árbol de paquetes actual

Árbol **verificado** y limitado a los flujos de productos y login. Los archivos de producto no están separados en ruta, servicio y adaptador: la ruta define esquema/roles y llama directamente al servicio (`backend/src/routes/catalog.routes.js:10-29`); este servicio importa `database.js` y ejecuta SQL (`backend/src/services/catalog.service.js:1,38-50`).

```text
backend/src/
├── config/
│   ├── database.js                 # Pool, query y transacción (backend/src/config/database.js:1-45)
│   └── env.js                      # Configuración de entorno (backend/src/config/env.js:1-27)
├── controllers/
│   └── auth.controller.js          # Controlador de login/me (backend/src/controllers/auth.controller.js:1-18)
├── interfaces/
│   └── IUserRepository.js          # Contrato de consultas de usuario (backend/src/interfaces/IUserRepository.js:1-4)
├── middlewares/
│   ├── auth.js                     # Autenticación y autorización (backend/src/middlewares/auth.js:5-21)
│   └── errorHandler.js             # Conversión de errores a respuesta HTTP (backend/src/middlewares/errorHandler.js:1-11)
├── repositories/
│   └── user.repository.js          # Consultas SQL de usuario (backend/src/repositories/user.repository.js:1-17)
├── routes/
│   ├── auth.routes.js              # Cableado del login (backend/src/routes/auth.routes.js:8-11)
│   └── catalog.routes.js           # Rutas, roles y esquemas de catálogo (backend/src/routes/catalog.routes.js:9-35)
├── services/
│   ├── audit.service.js            # INSERT de auditoría (backend/src/services/audit.service.js:1-4)
│   ├── auth.service.js             # Reglas de login con userRepository (backend/src/services/auth.service.js:6-26)
│   └── catalog.service.js          # Mapeo, SQL y caso de uso de producto (backend/src/services/catalog.service.js:5-50)
├── utils/
│   ├── AppError.js                 # Error de aplicación (backend/src/utils/AppError.js:1-7)
│   └── response.js                # Sobre JSON de éxito (backend/src/utils/response.js:1-3)
└── validators/
    ├── auth.validator.js           # Esquema de login (backend/src/validators/auth.validator.js:1-9)
    └── validate.js                 # Middleware genérico para aplicar un esquema (backend/src/validators/validate.js:1-10)
```

En el flujo actual de productos, `catalog.routes.js` importa el servicio y no un controlador de producto (`backend/src/routes/catalog.routes.js:1-7,28-29`). El esquema `productSchema` y la lista de roles están en ese mismo módulo (`backend/src/routes/catalog.routes.js:10-22`). En cambio, el login tiene un `AuthController`, un `AuthService` y un `UserRepository` (`backend/src/routes/auth.routes.js:2-10`); `IUserRepository` existe como contrato, aunque la ruta conecta la implementación concreta (`backend/src/interfaces/IUserRepository.js:1-4`; `backend/src/routes/auth.routes.js:9`).

## Diagrama Mermaid del estado actual

El esquema y los roles están en la ruta (`backend/src/routes/catalog.routes.js:10-22`); el SQL de producto/inventario y la traducción de `23505` están en el servicio (`backend/src/services/catalog.service.js:38-50`); y el acceso de bajo nivel está en `config/database.js` (`backend/src/config/database.js:27-45`). La aplicación monta el middleware global de errores después de las rutas (`backend/src/app.js:53-55`).

<!-- mermaid-checked: no \n, no em-dash/en-dash, no {} in labels, subgraphs are id["label"], arrows are --&gt;|"label"|, all subgraphs closed by end, ids unique -->
```mermaid
flowchart TD
    C_Client["Cliente"]
    subgraph C_Routes["backend/src/routes"]
        C_CatalogRoute["catalog.routes.js L10-L29<br/>roles, productSchema, POST"]
    end
    subgraph C_Services["backend/src/services"]
        C_CatalogService["catalog.service.js L38-L50<br/>SQL y traduccion 23505"]
        C_Audit["audit.service.js L1-L4<br/>INSERT de auditoria"]
    end
    C_AppError["AppError DUPLICATE_CODE"]
    C_ErrorHandler["errorHandler.js"]
    C_Database["config/database.js<br/>query y transaction"]
    C_Postgres[("PostgreSQL")]

    C_Client -->|"POST /api/productos"| C_CatalogRoute
    C_CatalogRoute -->|"body y actor"| C_CatalogService
    C_CatalogService -->|"transaccion SQL"| C_Database
    C_CatalogService -->|"audita"| C_Audit
    C_Audit -->|"INSERT auditoria"| C_Database
    C_Database -->|"consultas"| C_Postgres
    C_CatalogService -->|"23505 a 409"| C_AppError
    C_AppError -->|"error HTTP"| C_ErrorHandler
```

## Diagrama Mermaid de la propuesta

Lo siguiente es una **propuesta**, no la estructura implementada. `interfaces/IProductRepository.js` se conserva como ruta física siguiendo `IUserRepository.js`; conceptualmente es el puerto propiedad de `application/port`. `config/` representa el paquete lógico `shared/config`.

<!-- mermaid-checked: no \n, no em-dash/en-dash, no {} in labels, subgraphs are id["label"], arrows are --&gt;|"label"|, all subgraphs closed by end, ids unique -->
```mermaid
flowchart LR
    P_Client["Cliente"]
    subgraph P_Presentation["presentation"]
        P_Route["routes/catalog.routes.js"]
        P_Controller["controllers/catalog.controller.js"]
    end
    subgraph P_Validators["validators"]
        P_Validator["validators/product.validator.js"]
    end
    subgraph P_Application["application"]
        P_UseCase["services/catalog.service.js<br/>caso de uso"]
    end
    subgraph P_PortPackage["application/port"]
        P_Port["interfaces/IProductRepository.js"]
    end
    subgraph P_DomainPackage["domain"]
        P_Domain["domain/product.js<br/>reglas de producto"]
    end
    subgraph P_Infrastructure["infrastructure"]
        P_Repository["repositories/product.repository.js"]
        P_Postgres[("PostgreSQL")]
    end
    subgraph P_SharedConfig["shared/config"]
        P_Config["config/database.js y env.js"]
    end

    P_Client -->|"HTTP"| P_Route
    P_Route -->|"valida"| P_Validator
    P_Route -->|"invoca"| P_Controller
    P_Controller -->|"comando y actor"| P_UseCase
    P_UseCase -->|"consulta contrato"| P_Port
    P_UseCase -->|"aplica reglas"| P_Domain
    P_Repository -.->|"implementa"| P_Port
    P_Repository -->|"mapea a dominio"| P_Domain
    P_Repository -->|"usa conexion"| P_Config
    P_Config -->|"pool SQL"| P_Postgres
```

## Árbol de paquetes propuesto

Propuesta de paquetes lógicos con nombres y rutas físicas compatibles con la organización existente (`routes/`, `controllers/`, `services/`, `interfaces/`, `repositories/`, `validators/`, `config/`):

```text
backend/src/
├── routes/catalog.routes.js                    # presentation: endpoint y middleware
├── controllers/catalog.controller.js           # presentation: HTTP a comando
├── validators/product.validator.js             # esquema de entrada de producto
├── services/catalog.service.js                 # application: caso de uso
├── interfaces/IProductRepository.js            # application/port: contrato del adaptador
├── domain/product.js                            # reglas puras y valores por defecto
├── repositories/product.repository.js           # infrastructure: PostgreSQL y transacción
└── config/                                      # shared/config: conexión y entorno
    ├── database.js
    └── env.js
```

Todos los archivos añadidos al árbol salvo `routes/catalog.routes.js`, `services/catalog.service.js` y `config/` son **propuestas**; no se crean en esta actividad. Se elige `domain/product.js` en minúsculas tal como el árbol solicitado, en coherencia con `user.repository.js` y `auth.service.js`. `catalog.service.js` conserva su nombre del proyecto, pero cambia a recibir el puerto por constructor o fábrica, en vez de importar la base directamente. El repositorio debe realizar en una sola transacción los `INSERT` de producto, inventario y auditoría, para preservar la atomicidad actual (`backend/src/services/catalog.service.js:39-47`; `backend/src/services/audit.service.js:1-4`).

**Contrato propuesto del puerto:** `createWithInitialInventory(product, actor): Promise<Product>` recibe el producto ya normalizado y el actor de auditoría; el adaptador persiste producto, inventario y auditoría dentro de una transacción. El método concreto debe conservar la atomicidad que hoy aporta `transaction` (`backend/src/config/database.js:31-44`).

## Tabla de responsabilidades

La tabla describe la **propuesta**:

| Paquete | Responsabilidad y contrato esperado | Dependencia que debe evitarse |
|---|---|---|
| `domain` | Reglas puras del producto: normalizar valores iniciales y calcular `AGOTADO`, `STOCK_BAJO` o `DISPONIBLE`. Contrato sugerido: funciones que reciban stock/mínimo y devuelvan estado y producto normalizado. | Express, Zod, nombres de columnas PostgreSQL o `config/database.js`. |
| `application` | Ejecutar el caso de uso `createProduct(command, actor)`: coordinar dominio y puerto, sin conocer HTTP ni SQL. | `req`/`res`, `pg`, tablas, SQL o configuración concreta. |
| `presentation` | Ruta/controller: autenticar/autorizar, validar el body, construir el comando y devolver 201 con el sobre HTTP. | SQL, transacciones y adaptadores PostgreSQL. |
| `infrastructure` | Implementar `IProductRepository`; mapear producto/inventario entre el modelo de aplicación y PostgreSQL, manejar transacción, auditoría y traducir errores técnicos a errores de aplicación. | Ser invocada desde el dominio o acoplar la respuesta HTTP a SQLSTATE. |
| `shared/config` | Exponer la configuración y conexión reutilizable (`database.js`, `env.js`); en la propuesta la consume infraestructura. Hoy `database.js` expone `query` y `transaction` (`backend/src/config/database.js:27-45`). | Reglas de dominio o casos de uso que lean directamente el pool o variables de entorno. |

## Tres flechas justificadas

1. **`presentation → application`:** el controller convierte HTTP y el actor autenticado en un comando y llama al caso de uso. La aplicación no recibe objetos Express; la ruta actual hoy pasa `req.body` y `{ userId, ip }` a una función de servicio (`backend/src/routes/catalog.routes.js:28-29`).
2. **`application → application/port`:** el caso de uso conoce el contrato `IProductRepository`, no la clase PostgreSQL. Así el contrato requerido por la aplicación sigue estable si se reemplaza el adaptador; actualmente `catalog.service.js` importa `query` y `transaction` directamente (`backend/src/services/catalog.service.js:1,38-39`).
3. **`infrastructure → port` (implementación):** `product.repository.js` satisface los métodos del puerto y contiene el SQL y el mapeo de filas. Esta flecha expresa que el adaptador se ajusta al contrato interior, no que la aplicación importe el adaptador concreto.

**Qué NO debe depender de qué (propuesta):**

- `domain` no debe depender de `application`, `presentation`, PostgreSQL ni Express.
- `application` no debe depender de `repositories/product.repository.js`, `pg`, `routes/` ni `shared/config`.
- `presentation` no debe depender directamente de `repositories/` ni ejecutar SQL.
- `infrastructure` no debe determinar las respuestas HTTP ni contener reglas de presentación.
- `shared/config` no debe depender de `domain` ni de casos de uso.

## Preguntas de diseño

- **Cohesión — ¿por qué la validación no debe vivir en una clase utilitaria genérica?** Porque límites y campos son parte del contrato específico de producto; un `product.validator.js` los mantiene cohesivos y testeables. El middleware genérico `validate(schema)` solo aplica cualquier esquema (`backend/src/validators/validate.js:3-10`), mientras hoy `productSchema` está junto a las rutas (`backend/src/routes/catalog.routes.js:11-22`).
- **Acoplamiento — ¿qué cambiaría si se reemplaza PostgreSQL?** En la propuesta se sustituiría `repositories/product.repository.js` y, si corresponde, `config/database.js`; el caso de uso y el dominio permanecerían tras el puerto. En el diseño actual, el servicio importa directamente funciones de base de datos y contiene SQL (`backend/src/services/catalog.service.js:1,41-45`).
- **DIP — ¿quién declara el puerto y quién lo implementa?** La aplicación es dueña del contrato (`interfaces/IProductRepository.js`, conceptualmente `application/port`); `repositories/product.repository.js` lo implementa. La interfaz actual de usuarios no fuerza implementación en JavaScript: la ruta inyecta `UserRepository` concreto (`backend/src/routes/auth.routes.js:9`; `backend/src/interfaces/IUserRepository.js:1-4`). Para producto conviene hacer explícita y verificable la conformidad del adaptador.

## Capas frente a funcionalidad

Organizar por funcionalidad (`catalog/`, `sales/`, `inventory/`) conviene cuando un dominio tiene varios componentes que cambian juntos o cuando el equipo trabaja en módulos funcionales independientes; cada módulo agruparía rutas, caso de uso, puerto, adaptador y reglas. En NOVA MARKET hay flujos de catálogo, ventas e inventario separados y relacionados; una organización por funcionalidad podría reducir saltos entre carpetas al extenderlos. Para **este alcance**, recomiendo conservar las capas existentes y separar solamente el flujo de productos: el cambio es acotado, el login ya ofrece rutas/controlador/servicio/repositorio como precedente (`backend/src/routes/auth.routes.js:2-10`) y evitar una reorganización transversal reduce el riesgo.
