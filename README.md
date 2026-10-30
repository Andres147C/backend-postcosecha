# backend-postcosecha

API del módulo de **postcosecha** (cultivo de guanábana) del proyecto de titulación de
Cárdenas Rocero Freddy Andrés. NestJS 11 + TypeORM. Usa la **misma base** que el resto del
sistema (`guanabana_prueba` / `guanabana3`).

## Arquitectura

```
frontend-postcosecha ──HTTP──▶ API Gateway (:3008) ──TCP──▶ Microservicio de recepción        (:3009) ──┐
                                     │          ├──TCP──▶ Microservicio de procesamiento    (:3010) ──┤
                                     │          ├──TCP──▶ Microservicio de comercialización (:3011) ──┼─▶ PostgreSQL
                                     │          └──TCP──▶ Microservicio de trazabilidad     (:3012) ──┘
                                     └──HTTP──▶ backend-login (GET /auth/me)
```

- **API Gateway** (`src/gateway`): única entrada HTTP. Valida la sesión con el servicio de
  autenticación compartido (**backend-login**): le reenvía el token a `GET /auth/me` y usa el
  perfil y los permisos que devuelve. No necesita el `JWT_SECRET`, solo `AUTH_URL`. Valida los
  datos (class-validator) y reenvía cada operación al microservicio.
- **Microservicio de recepción** (`src/recepcion`, Sprint 2): recepción de la fruta y
  solicitudes de Alimentos. No tiene HTTP; atiende los mensajes TCP de la API Gateway.
- **Microservicio de procesamiento** (`src/procesamiento`, Sprint 3): pulpado, productos e
  inventario. También solo TCP.
- **Microservicio de comercialización** (`src/comercializacion`, Sprint 4): clientes, pedidos y
  estado de las ventas.
- **Microservicio de trazabilidad** (`src/trazabilidad`, Sprint 4): código QR de cada lote de
  producto y la información de su origen.
- `src/common/contrato.ts`: los mensajes y los datos que intercambian.

En desarrollo `yarn start:dev` levanta todos en un solo proceso (siguen comunicándose por
TCP). En producción se pueden levantar por separado con `yarn start:recepcion`,
`yarn start:procesamiento`, `yarn start:comercializacion`, `yarn start:trazabilidad` y
`yarn start:gateway`.

## Integración con gestión agronómica (HU02)

Las cosechas las registra el estudiante en el módulo de **gestión agronómica** (García): una
tarea de tipo **Cosecha** con un registro por planta (frutos, peso, madurez, calidad y fecha).
Este módulo **solo lee** esas tablas (`tareas`, `registros`, `tipos_tarea`, `lotes`, `plantas`)
y lista las cosechas cuya tarea está **FINALIZADA** y cuyo registro no fue **ANULADO**. No las
modifica.

## Instalación

```bash
yarn install
cp .env.example .env      # completa DB_PASSWORD y DB_NAME
```

Ejecuta **una vez** en la base el script del módulo (solo crea la tabla `recepciones`; se puede
ejecutar varias veces):

```bash
psql -U postgres -d guanabana_prueba -f sql/postcosecha.sql
```

```bash
yarn start:dev     # API Gateway en http://localhost:3008 y microservicio en el puerto 3009
```

backend-login debe estar corriendo (por defecto en `http://localhost:3001`).

## Tabla del módulo

| Tabla | Para qué |
|-------|----------|
| `recepciones` | Fruta recibida en postcosecha: una por cosecha (`registro_id` único), con fecha, peso recibido, tamaño, calidad, pérdidas y quién la registró |
| `solicitudes_fruta` | Pedidos de guanábana de **Alimentos** (cantidad, fecha requerida, motivo) y su estado |
| `entregas_fruta` | Entregas de cada pedido (puede haber varias: entrega parcial) |
| `entrega_recepciones` | De qué recepciones (lote y planta) salió cada entrega: base de la trazabilidad |
| Vista `v_stock_recepciones` | Fruta disponible de cada recepción: útil (recibido − pérdidas) menos lo entregado |
| `procesos_pulpa` | **Sprint 3.** Pulpado de la fruta entregada a un pedido: materia prima, pulpa y `rendimiento` (columna calculada por la base) |
| Vista `v_fruta_por_procesar` | Kg entregados a cada pedido menos los ya procesados |
| `productos` | Presentaciones de pulpa (nombre, presentación, peso neto, precio) y sus existencias (`stock_actual`) |
| `movimientos` / `detalle_movimientos` | Entradas y salidas del inventario, con su `motivo` y el proceso de origen |
| `ventas` / `detalle_ventas` | **Sprint 4.** Ventas de pulpa de Alimentos: unidades sacadas del congelador, vendidas, lo esperado y lo recaudado |
| `clientes` | Personas (cédula) o empresas (RUC). Fuera del menú desde el ajuste del Sprint 4 |
| `pedidos` / `detalle_pedidos` | Pedidos de los clientes: productos, cantidades, precios, total y estado |
| `pedido_estados` | Historial de los cambios de estado de cada pedido (quién y cuándo) |
| `codigos_qr` | Código único de cada lote de producto (proceso + producto) |

Además usa la tabla `notificaciones` de backend-login (`backend-login/sql/notificaciones.sql`)
para avisar a la otra parte en la campanita del panel.

Reglas en la base: peso recibido > 0, pérdidas entre 0 y el peso recibido, tamaño
`PEQUENO`/`MEDIANO`/`GRANDE`, calidad `EXTRA`/`PRIMERA`/`SEGUNDA` y una sola recepción por cosecha.

Reglas del Sprint 3 en la base: materia prima > 0, pulpa > 0 y no mayor que la materia prima,
existencias nunca negativas, peso neto > 0, precio ≥ 0, nombre de producto único y cantidades
de los movimientos > 0.

## Endpoints (API Gateway)

| Método | Ruta | Permiso | Descripción |
|--------|------|---------|-------------|
| GET | `/auth/me` | sesión | Perfil y permisos del usuario |
| GET | `/postcosecha/catalogos` | `POST_COSECHA` | Lotes, plantas, tamaños y calidades |
| GET | `/postcosecha/cosechas` | `POST_COSECHA` | **HU02.** Cosechas finalizadas (`?lote_id=&desde=&hasta=&pendientes=true`) |
| POST | `/postcosecha/recepciones` | `POST_COSECHA` | **HU01.** Registra la recepción de una cosecha |
| GET | `/postcosecha/recepciones` | `POST_COSECHA` | **HU01.** Historial (`?lote_id=&planta_id=&desde=&hasta=`) |
| GET | `/postcosecha/stock` | `POST_COSECHA`, `POST_COMPRAS` o `POST_DESPACHO` | Fruta disponible, total y por lote |
| POST | `/postcosecha/solicitudes` | `POST_COMPRAS` | Alimentos pide fruta; notifica a quienes atienden |
| GET | `/postcosecha/solicitudes` | `POST_COMPRAS` o `POST_DESPACHO` | Las propias; `?todas=true` todas (solo quien atiende) |
| GET | `/postcosecha/solicitudes/:id` | `POST_COMPRAS` o `POST_DESPACHO` | Detalle con entregas y lotes de origen |
| PATCH | `/postcosecha/solicitudes/:id/cancelar` | `POST_COMPRAS` | Quien pidió la cancela (sin entregas) |
| PATCH | `/postcosecha/solicitudes/:id/aprobar` | `POST_DESPACHO` | Aprueba; notifica a quien pidió |
| PATCH | `/postcosecha/solicitudes/:id/rechazar` | `POST_DESPACHO` | Rechaza con motivo; notifica |
| POST | `/postcosecha/solicitudes/:id/entregas` | `POST_DESPACHO` | Entrega total o parcial de la fruta recibida; notifica |
| PATCH | `/postcosecha/solicitudes/:id/cerrar` | `POST_DESPACHO` | Cierra una entrega parcial |
| GET | `/postcosecha/procesamiento/origenes` | `POST_PROCESAMIENTO` | **HU03.** Pedidos con fruta entregada por procesar |
| POST | `/postcosecha/procesos` | `POST_PROCESAMIENTO` | **HU03.** Registra el pulpado (calcula el rendimiento) y envasa en productos |
| GET | `/postcosecha/procesos` | `POST_PROCESAMIENTO` o `POST_INVENTARIO` | Historial de procesos (`?desde=&hasta=`) |
| GET | `/postcosecha/productos` | `POST_PROCESAMIENTO` o `POST_INVENTARIO` | **RF05.** Productos y existencias (`?activos=true`) |
| POST | `/postcosecha/productos` | `POST_INVENTARIO` | **RF05.** Crea un producto (presentación, peso, precio) |
| PUT | `/postcosecha/productos/:id` | `POST_INVENTARIO` | **RF05.** Edita un producto (no sus existencias) |
| GET | `/postcosecha/movimientos` | `POST_INVENTARIO` | **RF05.** Entradas y salidas (`?producto_id=&tipo=&desde=&hasta=`) |
| POST | `/postcosecha/movimientos` | `POST_INVENTARIO` | **RF05.** Salida (merma, práctica, donación, ajuste) o ajuste de entrada |
| GET | `/postcosecha/ventas` | `POST_COMERCIALIZACION` | **HU04.** Ventas (`?estado=&desde=&hasta=`) |
| GET | `/postcosecha/ventas/:id` | `POST_COMERCIALIZACION` | Detalle de la venta |
| POST | `/postcosecha/ventas` | `POST_COMERCIALIZACION` | **HU04.** Nueva venta: los productos salen del inventario y queda `EN_CURSO` |
| PUT | `/postcosecha/ventas/:id` | `POST_COMERCIALIZACION` | Edita una venta en curso (ajusta el inventario con la diferencia) |
| PATCH | `/postcosecha/ventas/:id/finalizar` | `POST_COMERCIALIZACION` | **HU04.** Unidades vendidas y recaudado; lo no vendido vuelve al inventario |
| PATCH | `/postcosecha/ventas/:id/anular` | `POST_COMERCIALIZACION` | Anula una venta en curso (todo vuelve al inventario) |
| GET | `/postcosecha/clientes` | `POST_COMERCIALIZACION` | **HU04.** Clientes con sus pedidos y lo comprado (`?activos=true`) |
| POST | `/postcosecha/clientes` | `POST_COMERCIALIZACION` | **HU04.** Registra un cliente (cédula o RUC válidos) |
| PUT | `/postcosecha/clientes/:id` | `POST_COMERCIALIZACION` | **HU04.** Edita un cliente |
| GET | `/postcosecha/pedidos` | `POST_COMERCIALIZACION` | **HU04.** Pedidos (`?estado=&cliente_id=&desde=&hasta=`) |
| GET | `/postcosecha/pedidos/:id` | `POST_COMERCIALIZACION` | Detalle con productos e historial de estados |
| POST | `/postcosecha/pedidos` | `POST_COMERCIALIZACION` | **HU04.** Registra un pedido (calcula el total; queda `PENDIENTE`) |
| PATCH | `/postcosecha/pedidos/:id/estado` | `POST_COMERCIALIZACION` | **HU04.** Cambia el estado de la venta |
| GET | `/postcosecha/trazabilidad/lotes` | `POST_TRAZABILIDAD` | **HU05.** Lotes de producto con su código QR |
| POST | `/postcosecha/trazabilidad/qr` | `POST_TRAZABILIDAD` | **HU05.** Genera el código del lote (uno solo por lote) |
| GET | `/postcosecha/trazabilidad/:codigo` | `POST_TRAZABILIDAD` o `POST_COMERCIALIZACION` | Lo que muestra el QR: producto, proceso y fruta de origen |

Permisos:

- `POST_COSECHA` («Recepción de fruta») y `POST_DESPACHO` («Atender solicitudes de fruta»): rol
  **Docente**, delegables a los estudiantes encargados de Agropecuaria desde Usuarios.
- `POST_COMPRAS` («Pedir fruta»): carrera **Alimentos** (estudiantes y docentes de esa carrera).
- `POST_PROCESAMIENTO` («Procesamiento»): carrera **Alimentos** y rol **Docente**.
- `POST_INVENTARIO`, `POST_COMERCIALIZACION` («Ventas de pulpa») y `POST_TRAZABILIDAD` («Generar
  códigos QR»): carrera **Alimentos** (el congelador y las ventas son suyos). Los códigos QR
  también los tiene el rol Docente. El administrador tiene todos los permisos.

Las notificaciones de una solicitud nueva llegan a quienes tienen `POST_DESPACHO`, están activos y
no son de Alimentos ni administradores.

### Flujo de una solicitud

`PENDIENTE` → `APROBADA` → `PARCIAL` → `ENTREGADA` (o `CERRADA` si se cierra con parte entregada).
Quien atiende puede `RECHAZAR` (con motivo) y quien pidió puede `CANCELAR` mientras no haya
entregas. La fruta de cada entrega se toma de las recepciones más antiguas con fruta disponible.

### Validaciones del registro (pruebas del Sprint 2)

- La cosecha debe existir, estar finalizada, no estar anulada ni tener ya su recepción.
- Fecha de recepción: no anterior a la fecha de cosecha ni posterior a hoy (hora de Ecuador).
- Peso recibido mayor que 0; pérdidas mayores o iguales que 0 y no mayores que el peso recibido.
- Tamaño y calidad de las categorías definidas.

### Procesamiento e inventario (Sprint 3)

- **HU03.** Alimentos pulpa la fruta que le entregaron: elige el pedido, la fecha, los kg de
  materia prima y de pulpa obtenida. El rendimiento = pulpa ÷ materia prima × 100 lo calcula la
  base. Validaciones: materia prima > 0 y no mayor que lo que falta procesar de ese pedido; pulpa
  > 0 y no mayor que la materia prima; fecha no posterior a hoy ni anterior a la primera entrega.
- La pulpa se puede **envasar** en productos en el mismo registro: crea un movimiento `ENTRADA`
  (motivo `PROCESO`) y suma las unidades a las existencias. Lo envasado (unidades × peso neto) no
  puede superar la pulpa obtenida.
- **RF05.** Las existencias solo cambian con movimientos. Una `SALIDA` (merma, uso en práctica,
  donación o ajuste) no puede dejar existencias negativas (se bloquea la fila con `FOR UPDATE`);
  una `ENTRADA` manual solo puede ser `AJUSTE` y el ajuste exige una observación. Las ventas
  quedan para comercialización (Sprint 4).

### Comercialización y código QR (Sprint 4)

- **HU04.** Clientes con **cédula** (10 dígitos, provincia y dígito verificador módulo 10) o
  **RUC** (13 dígitos; persona natural = cédula válida + establecimiento; sociedad o entidad
  pública = provincia y tercer dígito válidos). No se repiten.
- Un pedido se asocia a un cliente activo, con productos activos, cantidades enteras no mayores
  que las existencias y precio unitario mayor que 0. El total (Σ cantidad × precio) lo calcula el
  servidor; el subtotal de cada línea lo calcula la base.
- Estados (diagrama del pedido): `PENDIENTE` → `CONFIRMADO` → `ENTREGADO`, y `PENDIENTE` o
  `CONFIRMADO` → `CANCELADO` (con motivo). Cualquier otro cambio se rechaza.
- **Venta confirmada:** al confirmar se vuelven a revisar las existencias (bloqueando los
  productos con `FOR UPDATE`) y se registra una `SALIDA` por `VENTA` que las descuenta. Si se
  cancela un pedido confirmado, los productos vuelven con una `ENTRADA` por `DEVOLUCION`. Los
  ingresos son los pedidos `ENTREGADO`.
- **HU05.** Un **lote de producto** es un producto envasado en un proceso. Su código QR es único
  (10 caracteres sin letras ni números que se confundan) y se genera una sola vez. El QR lleva a
  `/trazabilidad/<código>` del frontend, con el lote, la planta, la fecha de cosecha, el peso y la
  clasificación (tamaño y calidad) de la fruta de origen. La página pública sin sesión se hace
  en el Sprint 5.

### Ventas de Alimentos (ajuste del Sprint 4)

La carrera de Alimentos vende directamente la pulpa que procesa (ferias, bar, casas abiertas):
no hay clientes ni pedidos. Las tablas y rutas de clientes y pedidos se conservan, pero salieron
del menú.

- **Nueva venta:** fecha (no futura), lugar o evento, observación y las unidades de cada producto
  que se sacan del congelador. Salen del inventario (`SALIDA` por `VENTA`) y la venta queda
  `EN_CURSO`; el responsable es el usuario de la sesión. El precio se toma del producto.
- **Editar** (solo en curso): el inventario se ajusta con la diferencia de unidades.
- **Finalizar:** unidades vendidas de cada producto (0 a las sacadas) y lo recaudado (el sistema
  propone vendidas × precio y se puede corregir). Lo no vendido vuelve al inventario
  (`ENTRADA` por `DEVOLUCION`). Si se vende todo, el inventario no cambia.
- **Anular** (solo en curso, con motivo): todo vuelve al inventario.
