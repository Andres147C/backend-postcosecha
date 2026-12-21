-- =============================================================================
-- Postcosecha (Cárdenas Rocero Freddy Andrés): cambios a la base del grupo.
--
--   Sprint 2: recepciones, solicitudes_fruta, entregas_fruta, entrega_recepciones
--   Sprint 3: procesos_pulpa (+ columnas nuevas en productos y movimientos)
--   Sprint 4: codigos_qr, ventas, detalle_ventas
--             (clientes, pedidos, detalle_pedidos y pedido_estados: primera
--              versión de la comercialización, ya no se usan en el menú)
--   Sprint 5: no agrega tablas; los reportes y la trazabilidad pública solo
--             LEEN las tablas existentes.
--
-- Solo CREA las tablas de este módulo. Las cosechas y labores se LEEN de las
-- tablas de gestión agronómica, y la sanidad de las del módulo de sanidad; no
-- se modifican.
-- Requisito: haber ejecutado antes las migraciones del proyecto /database.
-- Todo va en una transacción y se puede ejecutar varias veces (idempotente).
-- =============================================================================
BEGIN;

-- Recepción de la fruta: una por cada cosecha registrada (registro de una
-- tarea de cosecha finalizada, por planta).
CREATE TABLE IF NOT EXISTS public.recepciones (
  id              SERIAL PRIMARY KEY,
  registro_id     INTEGER       NOT NULL REFERENCES public.registros (id),
  tarea_id        INTEGER       NOT NULL REFERENCES public.tareas (id),
  lote_id         INTEGER       NOT NULL REFERENCES public.lotes (id),
  planta_id       INTEGER                REFERENCES public.plantas (id),
  fecha_recepcion DATE          NOT NULL,
  peso_recibido   NUMERIC(10,2) NOT NULL,
  tamano          VARCHAR(10)   NOT NULL,
  calidad         VARCHAR(10)   NOT NULL,
  perdidas        NUMERIC(10,2) NOT NULL DEFAULT 0,
  observacion     TEXT,
  registrado_por  INTEGER       NOT NULL REFERENCES public.usuarios (id),
  creado_at       TIMESTAMPTZ   NOT NULL DEFAULT now(),
  CONSTRAINT uq_recepciones_registro UNIQUE (registro_id),
  CONSTRAINT chk_recepciones_peso CHECK (peso_recibido > 0),
  CONSTRAINT chk_recepciones_perdidas CHECK (perdidas >= 0 AND perdidas <= peso_recibido),
  CONSTRAINT chk_recepciones_tamano CHECK (tamano IN ('PEQUENO', 'MEDIANO', 'GRANDE')),
  CONSTRAINT chk_recepciones_calidad CHECK (calidad IN ('EXTRA', 'PRIMERA', 'SEGUNDA'))
);

COMMENT ON TABLE public.recepciones IS 'Postcosecha: fruta recibida a partir de una cosecha registrada en gestión agronómica';
COMMENT ON COLUMN public.recepciones.registro_id IS 'Cosecha de origen: registro (por planta) de una tarea de cosecha finalizada';
COMMENT ON COLUMN public.recepciones.perdidas IS 'Kg perdidos o descartados al recibir (no más que el peso recibido)';

CREATE INDEX IF NOT EXISTS idx_recepciones_lote ON public.recepciones (lote_id);
CREATE INDEX IF NOT EXISTS idx_recepciones_planta ON public.recepciones (planta_id);
CREATE INDEX IF NOT EXISTS idx_recepciones_fecha ON public.recepciones (fecha_recepcion);

-- El permiso POST_COSECHA ya existe (lo asigna el rol DOCENTE y se puede
-- delegar a estudiantes). Se aclara su descripción para el nuevo apartado.
UPDATE public.permisos
   SET nombre = 'Recepción de fruta',
       descripcion = 'Consultar las cosechas finalizadas y registrar la recepción de la fruta en postcosecha.'
 WHERE codigo = 'POST_COSECHA';

-- -----------------------------------------------------------------------------
-- Solicitudes de fruta: Alimentos pide guanábana para sus prácticas
-- (pulpado, procesamiento) y Agropecuaria la entrega de la fruta recibida.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.solicitudes_fruta (
  id               SERIAL PRIMARY KEY,
  solicitante_id   INTEGER       NOT NULL REFERENCES public.usuarios (id),
  -- Carrera de quien pidió, al momento de pedir.
  carrera_id       INTEGER                REFERENCES public.carreras (id),
  cantidad_kg      NUMERIC(10,2) NOT NULL,
  fecha_requerida  DATE          NOT NULL,
  motivo           VARCHAR(150)  NOT NULL,
  observacion      TEXT,
  -- PENDIENTE → APROBADA → PARCIAL → ENTREGADA (o CERRADA si se cierra con parte entregada);
  -- RECHAZADA por quien atiende; CANCELADA por quien pidió.
  estado           VARCHAR(12)   NOT NULL DEFAULT 'PENDIENTE',
  kg_entregados    NUMERIC(10,2) NOT NULL DEFAULT 0,
  atendido_por     INTEGER                REFERENCES public.usuarios (id),
  motivo_rechazo   TEXT,
  creado_at        TIMESTAMPTZ   NOT NULL DEFAULT now(),
  actualizado_at   TIMESTAMPTZ   NOT NULL DEFAULT now(),
  CONSTRAINT chk_solicitudes_cantidad CHECK (cantidad_kg > 0),
  CONSTRAINT chk_solicitudes_entregado CHECK (kg_entregados >= 0 AND kg_entregados <= cantidad_kg),
  CONSTRAINT chk_solicitudes_estado CHECK (
    estado IN ('PENDIENTE', 'APROBADA', 'PARCIAL', 'ENTREGADA', 'CERRADA', 'RECHAZADA', 'CANCELADA'))
);
COMMENT ON TABLE public.solicitudes_fruta IS 'Postcosecha: pedidos de guanábana (Alimentos) que atiende Agropecuaria';

CREATE INDEX IF NOT EXISTS idx_solicitudes_estado ON public.solicitudes_fruta (estado);
CREATE INDEX IF NOT EXISTS idx_solicitudes_solicitante ON public.solicitudes_fruta (solicitante_id);

-- Cada entrega (una solicitud puede tener varias si se entrega por partes).
CREATE TABLE IF NOT EXISTS public.entregas_fruta (
  id             SERIAL PRIMARY KEY,
  solicitud_id   INTEGER       NOT NULL REFERENCES public.solicitudes_fruta (id),
  cantidad_kg    NUMERIC(10,2) NOT NULL,
  fecha_entrega  DATE          NOT NULL,
  entregado_por  INTEGER       NOT NULL REFERENCES public.usuarios (id),
  observacion    TEXT,
  creado_at      TIMESTAMPTZ   NOT NULL DEFAULT now(),
  CONSTRAINT chk_entregas_cantidad CHECK (cantidad_kg > 0)
);
CREATE INDEX IF NOT EXISTS idx_entregas_solicitud ON public.entregas_fruta (solicitud_id);

-- Confirmación de Alimentos: cada entrega queda POR_CONFIRMAR hasta que quien
-- pidió confirma que la fruta llegó (RECIBIDA) o avisa que NO_LLEGO; en ese
-- caso la entrega deja de contar y la fruta vuelve a estar disponible. Solo
-- la fruta RECIBIDA se puede procesar. Las entregas anteriores a este cambio
-- se dan por recibidas (ya se procesaron).
ALTER TABLE public.entregas_fruta ADD COLUMN IF NOT EXISTS estado_recepcion VARCHAR(14) NOT NULL DEFAULT 'RECIBIDA';
ALTER TABLE public.entregas_fruta ALTER COLUMN estado_recepcion SET DEFAULT 'POR_CONFIRMAR';
ALTER TABLE public.entregas_fruta ADD COLUMN IF NOT EXISTS recibido_por INTEGER REFERENCES public.usuarios (id);
ALTER TABLE public.entregas_fruta ADD COLUMN IF NOT EXISTS recibido_at TIMESTAMPTZ;
ALTER TABLE public.entregas_fruta ADD COLUMN IF NOT EXISTS observacion_recepcion TEXT;
DO $$ BEGIN
  ALTER TABLE public.entregas_fruta ADD CONSTRAINT chk_entregas_estado_recepcion
    CHECK (estado_recepcion IN ('POR_CONFIRMAR', 'RECIBIDA', 'NO_LLEGO'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- De qué recepciones (y por tanto de qué lote y planta) salió cada entrega:
-- es la base de la trazabilidad del producto.
CREATE TABLE IF NOT EXISTS public.entrega_recepciones (
  entrega_id    INTEGER       NOT NULL REFERENCES public.entregas_fruta (id) ON DELETE CASCADE,
  recepcion_id  INTEGER       NOT NULL REFERENCES public.recepciones (id),
  kg            NUMERIC(10,2) NOT NULL,
  PRIMARY KEY (entrega_id, recepcion_id),
  CONSTRAINT chk_entrega_recepciones_kg CHECK (kg > 0)
);
CREATE INDEX IF NOT EXISTS idx_entrega_recepciones_recepcion ON public.entrega_recepciones (recepcion_id);

-- Fruta disponible de cada recepción: lo útil (recibido − pérdidas) menos lo ya
-- entregado (sin contar las entregas que Alimentos reportó que no llegaron).
CREATE OR REPLACE VIEW public.v_stock_recepciones AS
SELECT rc.id AS recepcion_id,
       rc.lote_id,
       rc.planta_id,
       rc.fecha_recepcion,
       (rc.peso_recibido - rc.perdidas)                                    AS kg_utiles,
       COALESCE(SUM(er.kg), 0)                                             AS kg_entregados,
       (rc.peso_recibido - rc.perdidas) - COALESCE(SUM(er.kg), 0)          AS kg_disponibles
  FROM public.recepciones rc
  LEFT JOIN (public.entrega_recepciones er
             JOIN public.entregas_fruta e ON e.id = er.entrega_id AND e.estado_recepcion <> 'NO_LLEGO')
         ON er.recepcion_id = rc.id
 GROUP BY rc.id;

-- Permisos: pedir fruta (POST_COMPRAS ya existe y lo tiene la carrera de
-- Alimentos) y atender las solicitudes (nuevo; rol DOCENTE, delegable a los
-- estudiantes encargados de Agropecuaria).
UPDATE public.permisos
   SET nombre = 'Pedir fruta',
       descripcion = 'Solicitar guanábana a Agropecuaria para prácticas de procesamiento y ver el estado del pedido.'
 WHERE codigo = 'POST_COMPRAS';

INSERT INTO public.permisos (codigo, modulo, nombre, descripcion) VALUES
  ('POST_DESPACHO', 'Postcosecha', 'Atender solicitudes de fruta',
   'Aprobar, rechazar y entregar la fruta que solicita Alimentos.')
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO public.rol_permisos (rol_id, permiso_id)
SELECT r.id, p.id FROM public.roles r, public.permisos p
 WHERE r.nombre_rol = 'DOCENTE' AND p.codigo = 'POST_DESPACHO'
ON CONFLICT DO NOTHING;

-- =============================================================================
-- Sprint 3: procesamiento e inventario.
-- Alimentos procesa (pulpado) la fruta que le entregaron; la pulpa se envasa
-- en productos que entran al inventario.
-- =============================================================================

-- Proceso de transformación: de qué pedido salió la fruta, cuánta entró y cuánta pulpa se obtuvo.
CREATE TABLE IF NOT EXISTS public.procesos_pulpa (
  id                SERIAL PRIMARY KEY,
  solicitud_id      INTEGER       NOT NULL REFERENCES public.solicitudes_fruta (id),
  fecha_proceso     DATE          NOT NULL,
  materia_prima_kg  NUMERIC(10,2) NOT NULL,
  pulpa_kg          NUMERIC(10,2) NOT NULL,
  -- Rendimiento = pulpa obtenida ÷ materia prima × 100 (lo calcula la base).
  rendimiento       NUMERIC(5,2)  GENERATED ALWAYS AS (ROUND(pulpa_kg / materia_prima_kg * 100, 2)) STORED,
  responsable_id    INTEGER       NOT NULL REFERENCES public.usuarios (id),
  observacion       TEXT,
  creado_at         TIMESTAMPTZ   NOT NULL DEFAULT now(),
  CONSTRAINT chk_procesos_materia CHECK (materia_prima_kg > 0),
  CONSTRAINT chk_procesos_pulpa CHECK (pulpa_kg > 0 AND pulpa_kg <= materia_prima_kg)
);
COMMENT ON TABLE public.procesos_pulpa IS 'Postcosecha: procesamiento (pulpado) de la fruta entregada a Alimentos';
CREATE INDEX IF NOT EXISTS idx_procesos_solicitud ON public.procesos_pulpa (solicitud_id);
CREATE INDEX IF NOT EXISTS idx_procesos_fecha ON public.procesos_pulpa (fecha_proceso);

-- Fruta de cada pedido que todavía no se ha procesado: solo cuenta la que
-- Alimentos confirmó que recibió.
DROP VIEW IF EXISTS public.v_fruta_por_procesar;
CREATE VIEW public.v_fruta_por_procesar AS
SELECT r.solicitud_id,
       r.kg_recibidos,
       COALESCE(p.kg, 0)                  AS kg_procesados,
       r.kg_recibidos - COALESCE(p.kg, 0) AS kg_por_procesar
  FROM (SELECT solicitud_id, SUM(cantidad_kg) AS kg_recibidos
          FROM public.entregas_fruta
         WHERE estado_recepcion = 'RECIBIDA'
         GROUP BY solicitud_id) r
  LEFT JOIN (SELECT solicitud_id, SUM(materia_prima_kg) AS kg
               FROM public.procesos_pulpa
              GROUP BY solicitud_id) p ON p.solicitud_id = r.solicitud_id;

-- Productos (tabla del esquema original): se agrega la presentación y el
-- peso neto, y el stock nunca puede quedar negativo.
ALTER TABLE public.productos ADD COLUMN IF NOT EXISTS presentacion VARCHAR(60);
ALTER TABLE public.productos ADD COLUMN IF NOT EXISTS peso_neto_kg NUMERIC(10,3);
DO $$ BEGIN
  ALTER TABLE public.productos ADD CONSTRAINT chk_productos_stock CHECK (stock_actual >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.productos ADD CONSTRAINT chk_productos_peso CHECK (peso_neto_kg IS NULL OR peso_neto_kg > 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.productos ADD CONSTRAINT chk_productos_precio CHECK (precio_unitario IS NULL OR precio_unitario >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE UNIQUE INDEX IF NOT EXISTS uq_productos_nombre ON public.productos (LOWER(TRIM(nombre_producto)));

-- Movimientos de inventario (tablas del esquema original): se agrega el motivo
-- y el proceso de origen de las entradas.
ALTER TABLE public.movimientos ADD COLUMN IF NOT EXISTS motivo VARCHAR(15);
ALTER TABLE public.movimientos ADD COLUMN IF NOT EXISTS proceso_id INTEGER REFERENCES public.procesos_pulpa (id);
DO $$ BEGIN
  ALTER TABLE public.movimientos ADD CONSTRAINT chk_movimientos_motivo CHECK (
    motivo IS NULL OR motivo IN ('PROCESO', 'VENTA', 'MERMA', 'USO_PRACTICA', 'DONACION', 'AJUSTE'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.detalle_movimientos ADD CONSTRAINT chk_detalle_movimientos_cantidad CHECK (cantidad > 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS idx_movimientos_proceso ON public.movimientos (proceso_id);

-- Permisos: registrar el procesamiento (POST_PROCESAMIENTO ya existe y lo tiene
-- el rol DOCENTE) también para la carrera de Alimentos, que es la que procesa.
UPDATE public.permisos
   SET nombre = 'Registrar procesamiento',
       descripcion = 'Registrar el pulpado de la fruta recibida, su rendimiento y los productos obtenidos.'
 WHERE codigo = 'POST_PROCESAMIENTO';
UPDATE public.permisos
   SET nombre = 'Gestionar inventario',
       descripcion = 'Productos, existencias y movimientos de entrada y salida del inventario.'
 WHERE codigo = 'POST_INVENTARIO';
INSERT INTO public.carrera_permisos (carrera_id, permiso_id)
SELECT c.id, p.id FROM public.carreras c, public.permisos p
 WHERE c.codigo = 'ALIMENTOS' AND p.codigo = 'POST_PROCESAMIENTO'
ON CONFLICT DO NOTHING;

-- =============================================================================
-- Sprint 4: comercialización (HU04) y código QR de los productos (HU05).
-- =============================================================================

-- Clientes y empresas a quienes se vende la pulpa.
CREATE TABLE IF NOT EXISTS public.clientes (
  id                  SERIAL PRIMARY KEY,
  tipo_identificacion VARCHAR(6)   NOT NULL,
  identificacion      VARCHAR(13)  NOT NULL,
  nombre              VARCHAR(150) NOT NULL,
  telefono            VARCHAR(15),
  correo              VARCHAR(120),
  direccion           VARCHAR(250),
  estado              VARCHAR(8)   NOT NULL DEFAULT 'ACTIVO',
  registrado_por      INTEGER      NOT NULL REFERENCES public.usuarios (id),
  creado_at           TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CONSTRAINT uq_clientes_identificacion UNIQUE (identificacion),
  CONSTRAINT chk_clientes_identificacion CHECK (
    (tipo_identificacion = 'CEDULA' AND identificacion ~ '^[0-9]{10}$') OR
    (tipo_identificacion = 'RUC' AND identificacion ~ '^[0-9]{13}$')),
  CONSTRAINT chk_clientes_estado CHECK (estado IN ('ACTIVO', 'INACTIVO'))
);
COMMENT ON TABLE public.clientes IS 'Postcosecha: clientes (personas o empresas) de los productos de guanábana';

-- Pedidos de los clientes. Al CONFIRMAR se descuentan los productos del
-- inventario (movimiento de SALIDA por VENTA); si se cancela un pedido
-- confirmado, vuelven al inventario (ENTRADA por DEVOLUCION).
CREATE TABLE IF NOT EXISTS public.pedidos (
  id                 SERIAL PRIMARY KEY,
  cliente_id         INTEGER       NOT NULL REFERENCES public.clientes (id),
  fecha_pedido       DATE          NOT NULL,
  estado             VARCHAR(10)   NOT NULL DEFAULT 'PENDIENTE',
  total              NUMERIC(12,2) NOT NULL DEFAULT 0,
  observacion        TEXT,
  motivo_cancelacion TEXT,
  movimiento_id      INTEGER       REFERENCES public.movimientos (id),
  registrado_por     INTEGER       NOT NULL REFERENCES public.usuarios (id),
  creado_at          TIMESTAMPTZ   NOT NULL DEFAULT now(),
  actualizado_at     TIMESTAMPTZ   NOT NULL DEFAULT now(),
  CONSTRAINT chk_pedidos_estado CHECK (estado IN ('PENDIENTE', 'CONFIRMADO', 'ENTREGADO', 'CANCELADO')),
  CONSTRAINT chk_pedidos_total CHECK (total >= 0)
);
CREATE INDEX IF NOT EXISTS idx_pedidos_cliente ON public.pedidos (cliente_id);
CREATE INDEX IF NOT EXISTS idx_pedidos_estado ON public.pedidos (estado);
CREATE INDEX IF NOT EXISTS idx_pedidos_fecha ON public.pedidos (fecha_pedido);

CREATE TABLE IF NOT EXISTS public.detalle_pedidos (
  id              SERIAL PRIMARY KEY,
  pedido_id       INTEGER       NOT NULL REFERENCES public.pedidos (id) ON DELETE CASCADE,
  producto_id     INTEGER       NOT NULL REFERENCES public.productos (id),
  cantidad        INTEGER       NOT NULL,
  precio_unitario NUMERIC(10,2) NOT NULL,
  subtotal        NUMERIC(12,2) GENERATED ALWAYS AS (cantidad * precio_unitario) STORED,
  CONSTRAINT uq_detalle_pedidos_producto UNIQUE (pedido_id, producto_id),
  CONSTRAINT chk_detalle_pedidos_cantidad CHECK (cantidad > 0),
  CONSTRAINT chk_detalle_pedidos_precio CHECK (precio_unitario > 0)
);
CREATE INDEX IF NOT EXISTS idx_detalle_pedidos_pedido ON public.detalle_pedidos (pedido_id);

-- Historial de los cambios de estado de cada pedido (quién y cuándo).
CREATE TABLE IF NOT EXISTS public.pedido_estados (
  id          SERIAL PRIMARY KEY,
  pedido_id   INTEGER     NOT NULL REFERENCES public.pedidos (id) ON DELETE CASCADE,
  estado      VARCHAR(10) NOT NULL,
  usuario_id  INTEGER     NOT NULL REFERENCES public.usuarios (id),
  observacion TEXT,
  creado_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pedido_estados_pedido ON public.pedido_estados (pedido_id);

-- Nuevo motivo de entrada: devolución al cancelar un pedido confirmado.
ALTER TABLE public.movimientos DROP CONSTRAINT IF EXISTS chk_movimientos_motivo;
ALTER TABLE public.movimientos ADD CONSTRAINT chk_movimientos_motivo CHECK (
  motivo IS NULL OR motivo IN ('PROCESO', 'VENTA', 'DEVOLUCION', 'MERMA', 'USO_PRACTICA', 'DONACION', 'AJUSTE'));

-- HU05: código QR de cada lote de producto (un producto envasado en un
-- proceso). El código es único y el QR lleva a su trazabilidad.
CREATE TABLE IF NOT EXISTS public.codigos_qr (
  id          SERIAL PRIMARY KEY,
  codigo      VARCHAR(12) NOT NULL,
  proceso_id  INTEGER     NOT NULL REFERENCES public.procesos_pulpa (id),
  producto_id INTEGER     NOT NULL REFERENCES public.productos (id),
  generado_por INTEGER    NOT NULL REFERENCES public.usuarios (id),
  creado_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_codigos_qr_codigo UNIQUE (codigo),
  CONSTRAINT uq_codigos_qr_lote UNIQUE (proceso_id, producto_id)
);
COMMENT ON TABLE public.codigos_qr IS 'Postcosecha: código QR único de cada lote de producto (proceso + producto)';

-- Permisos: comercialización (rol DOCENTE, delegable; el administrador ya los tiene todos).
UPDATE public.permisos
   SET nombre = 'Gestionar comercialización',
       descripcion = 'Registrar clientes, pedidos, precios y el estado de las ventas.'
 WHERE codigo = 'POST_COMERCIALIZACION';
UPDATE public.permisos
   SET nombre = 'Generar códigos QR',
       descripcion = 'Generar e imprimir el código QR de cada lote de producto con su trazabilidad.'
 WHERE codigo = 'POST_TRAZABILIDAD';

-- =============================================================================
-- Sprint 4 (ajuste): ventas de la carrera de Alimentos.
-- Alimentos procesa la pulpa y la vende directamente (ferias, bar, casas
-- abiertas): no hay clientes ni pedidos. Una venta saca productos del
-- congelador (salida del inventario) y, al finalizarla, se indica cuánto se
-- vendió y cuánto se recaudó; lo no vendido vuelve al inventario.
-- Las tablas clientes y pedidos se conservan, pero ya no se usan en el menú.
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.ventas (
  id                SERIAL PRIMARY KEY,
  fecha_venta       DATE          NOT NULL,
  lugar             VARCHAR(120)  NOT NULL,
  observacion       TEXT,
  estado            VARCHAR(10)   NOT NULL DEFAULT 'EN_CURSO',
  total_esperado    NUMERIC(12,2),
  total_recaudado   NUMERIC(12,2),
  motivo_anulacion  TEXT,
  responsable_id    INTEGER       NOT NULL REFERENCES public.usuarios (id),
  finalizado_por    INTEGER                REFERENCES public.usuarios (id),
  finalizado_at     TIMESTAMPTZ,
  creado_at         TIMESTAMPTZ   NOT NULL DEFAULT now(),
  CONSTRAINT chk_ventas_estado CHECK (estado IN ('EN_CURSO', 'FINALIZADA', 'ANULADA')),
  CONSTRAINT chk_ventas_recaudado CHECK (total_recaudado IS NULL OR total_recaudado >= 0)
);
COMMENT ON TABLE public.ventas IS 'Postcosecha: ventas de pulpa que realiza la carrera de Alimentos';
CREATE INDEX IF NOT EXISTS idx_ventas_fecha ON public.ventas (fecha_venta);
CREATE INDEX IF NOT EXISTS idx_ventas_estado ON public.ventas (estado);

CREATE TABLE IF NOT EXISTS public.detalle_ventas (
  id                 SERIAL PRIMARY KEY,
  venta_id           INTEGER       NOT NULL REFERENCES public.ventas (id) ON DELETE CASCADE,
  producto_id        INTEGER       NOT NULL REFERENCES public.productos (id),
  unidades_sacadas   INTEGER       NOT NULL,
  unidades_vendidas  INTEGER,
  precio_unitario    NUMERIC(10,2) NOT NULL,
  CONSTRAINT uq_detalle_ventas_producto UNIQUE (venta_id, producto_id),
  CONSTRAINT chk_detalle_ventas_sacadas CHECK (unidades_sacadas > 0),
  CONSTRAINT chk_detalle_ventas_vendidas CHECK (unidades_vendidas IS NULL OR (unidades_vendidas >= 0 AND unidades_vendidas <= unidades_sacadas)),
  CONSTRAINT chk_detalle_ventas_precio CHECK (precio_unitario > 0)
);
CREATE INDEX IF NOT EXISTS idx_detalle_ventas_venta ON public.detalle_ventas (venta_id);

-- Cada movimiento de inventario puede pertenecer a una venta (salida al sacar
-- los productos, devolución de lo que no se vendió).
ALTER TABLE public.movimientos ADD COLUMN IF NOT EXISTS venta_id INTEGER REFERENCES public.ventas (id);
CREATE INDEX IF NOT EXISTS idx_movimientos_venta ON public.movimientos (venta_id);

-- Permisos: el inventario (congelador) y las ventas son de la carrera de
-- Alimentos (estudiantes y docentes); también generan los códigos QR de su pulpa.
UPDATE public.permisos
   SET nombre = 'Ventas de pulpa',
       descripcion = 'Registrar las ventas de pulpa: productos que se sacan del congelador, unidades vendidas y lo recaudado.'
 WHERE codigo = 'POST_COMERCIALIZACION';
INSERT INTO public.carrera_permisos (carrera_id, permiso_id)
SELECT c.id, p.id FROM public.carreras c, public.permisos p
 WHERE c.codigo = 'ALIMENTOS' AND p.codigo IN ('POST_INVENTARIO', 'POST_COMERCIALIZACION', 'POST_TRAZABILIDAD')
ON CONFLICT DO NOTHING;
DELETE FROM public.rol_permisos
 WHERE rol_id = (SELECT id FROM public.roles WHERE nombre_rol = 'DOCENTE')
   AND permiso_id IN (SELECT id FROM public.permisos WHERE codigo IN ('POST_INVENTARIO', 'POST_COMERCIALIZACION'));

COMMIT;
