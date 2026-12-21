/**
 * Contrato entre la API Gateway y el microservicio de recepción: los
 * mensajes (patrones TCP) y los datos que viajan en ellos.
 */
export const PATRONES = {
  catalogos: 'recepcion.catalogos',
  cosechas: 'recepcion.cosechas.listar',
  crearRecepcion: 'recepcion.crear',
  recepciones: 'recepcion.listar',
  stock: 'recepcion.stock',
  crearSolicitud: 'solicitud.crear',
  solicitudes: 'solicitud.listar',
  solicitud: 'solicitud.detalle',
  cancelarSolicitud: 'solicitud.cancelar',
  aprobarSolicitud: 'solicitud.aprobar',
  rechazarSolicitud: 'solicitud.rechazar',
  entregarSolicitud: 'solicitud.entregar',
  cerrarSolicitud: 'solicitud.cerrar',
  confirmarEntrega: 'solicitud.entrega.recibida',
  reportarEntrega: 'solicitud.entrega.no_llego',
} as const;

/** Quién hace la operación (lo pone la API Gateway con la sesión validada). */
export interface Actor {
  usuario_id: number;
  /** true si tiene POST_DESPACHO (atiende las solicitudes). */
  puede_atender: boolean;
}

export const ESTADOS_SOLICITUD = [
  'PENDIENTE',
  'APROBADA',
  'PARCIAL',
  'ENTREGADA',
  'CERRADA',
  'RECHAZADA',
  'CANCELADA',
] as const;
export type EstadoSolicitud = (typeof ESTADOS_SOLICITUD)[number];

export interface DatosSolicitud {
  cantidad_kg: number;
  fecha_requerida: string;
  motivo: string;
  observacion?: string;
}

/** Lo que Alimentos dice de cada entrega: si le llegó o no. */
export const ESTADOS_RECEPCION = ['POR_CONFIRMAR', 'RECIBIDA', 'NO_LLEGO'] as const;
export type EstadoRecepcion = (typeof ESTADOS_RECEPCION)[number];

/** Al confirmar: comentario opcional. Al reportar que no llegó: el motivo (obligatorio). */
export interface DatosConfirmacion {
  observacion?: string;
}

export interface DatosEntrega {
  cantidad_kg: number;
  fecha_entrega: string;
  observacion?: string;
}

/** Mensaje con el actor y los datos de la operación sobre una solicitud. */
export interface OperacionSolicitud<T = undefined> {
  actor: Actor;
  id?: number;
  datos?: T;
  filtros?: { estado?: EstadoSolicitud; todas?: boolean };
}

/** Mensajes del microservicio de procesamiento (Sprint 3). */
export const PATRONES_PROCESAMIENTO = {
  origenes: 'procesamiento.origenes',
  crearProceso: 'procesamiento.crear',
  procesos: 'procesamiento.listar',
  productos: 'inventario.productos',
  guardarProducto: 'inventario.producto.guardar',
  movimientos: 'inventario.movimientos',
  registrarMovimiento: 'inventario.movimiento.registrar',
} as const;

/** Nombres con los que la API Gateway inyecta el cliente de cada microservicio. */
export const CLIENTE_RECEPCION = 'CLIENTE_RECEPCION';
export const CLIENTE_PROCESAMIENTO = 'CLIENTE_PROCESAMIENTO';

/** Motivos de las salidas manuales del inventario (las ventas las registra comercialización). */
export const MOTIVOS_SALIDA = ['MERMA', 'USO_PRACTICA', 'DONACION', 'AJUSTE'] as const;
export type MotivoSalida = (typeof MOTIVOS_SALIDA)[number];

export interface LineaProducto {
  producto_id: number;
  /** Unidades (enteras) del producto. */
  cantidad: number;
}

export interface DatosProceso {
  solicitud_id: number;
  fecha_proceso: string;
  materia_prima_kg: number;
  pulpa_kg: number;
  observacion?: string;
  /** Pulpa envasada en productos: entra al inventario. */
  envasado: LineaProducto[];
  responsable_id: number;
}

export interface DatosProducto {
  nombre_producto: string;
  presentacion: string;
  peso_neto_kg: number;
  precio_unitario: number;
  descripcion?: string;
  estado: 'ACTIVO' | 'INACTIVO';
}

export interface DatosMovimiento {
  tipo: 'ENTRADA' | 'SALIDA';
  motivo: MotivoSalida;
  observacion?: string;
  items: LineaProducto[];
  usuario_id: number;
}

/**
 * Mensajes del microservicio de comercialización (Sprint 4, HU04): ventas de
 * pulpa de la carrera de Alimentos. Clientes y pedidos quedaron fuera del menú.
 */
export const PATRONES_COMERCIALIZACION = {
  ventas: 'comercializacion.ventas',
  venta: 'comercializacion.venta.detalle',
  crearVenta: 'comercializacion.venta.crear',
  editarVenta: 'comercializacion.venta.editar',
  finalizarVenta: 'comercializacion.venta.finalizar',
  anularVenta: 'comercializacion.venta.anular',
  clientes: 'comercializacion.clientes',
  guardarCliente: 'comercializacion.cliente.guardar',
  pedidos: 'comercializacion.pedidos',
  pedido: 'comercializacion.pedido.detalle',
  crearPedido: 'comercializacion.pedido.crear',
  cambiarEstado: 'comercializacion.pedido.estado',
} as const;

/** Mensajes del microservicio de trazabilidad (Sprint 4, HU05). */
export const PATRONES_TRAZABILIDAD = {
  lotes: 'trazabilidad.lotes',
  generarQr: 'trazabilidad.qr.generar',
  consultar: 'trazabilidad.consultar',
  publico: 'trazabilidad.publico',
  reporte: 'reportes.generar',
} as const;

// ------------------------------------------------ Sprint 5: reportes (RF08)

export const REPORTES = {
  produccion: 'Producción por fecha',
  cosecha_lote: 'Cosecha por lote',
  perdidas: 'Pérdidas',
  almacenamiento: 'Almacenamiento',
  procesamiento: 'Procesamiento',
  ventas: 'Ventas e ingresos',
  trazabilidad: 'Trazabilidad',
} as const;
export type TipoReporte = keyof typeof REPORTES;
export const TIPOS_REPORTE = Object.keys(REPORTES) as TipoReporte[];

export interface DatosReporte {
  tipo: TipoReporte;
  desde?: string;
  hasta?: string;
}

export interface Columna {
  clave: string;
  titulo: string;
  tipo: 'texto' | 'numero' | 'kg' | 'usd' | 'pct' | 'fecha';
}

export interface Reporte {
  tipo: TipoReporte;
  titulo: string;
  desde: string;
  hasta: string;
  generado_at: string;
  columnas: Columna[];
  filas: Record<string, unknown>[];
  totales: Record<string, unknown> | null;
  resumen: { titulo: string; valor: string }[];
}

export const CLIENTE_COMERCIALIZACION = 'CLIENTE_COMERCIALIZACION';
export const CLIENTE_TRAZABILIDAD = 'CLIENTE_TRAZABILIDAD';

export const TIPOS_IDENTIFICACION = ['CEDULA', 'RUC'] as const;
export type TipoIdentificacion = (typeof TIPOS_IDENTIFICACION)[number];

export interface DatosCliente {
  tipo_identificacion: TipoIdentificacion;
  identificacion: string;
  nombre: string;
  telefono?: string;
  correo?: string;
  direccion?: string;
  estado: 'ACTIVO' | 'INACTIVO';
  registrado_por: number;
}

/** Venta de pulpa: EN_CURSO (productos fuera del congelador) → FINALIZADA, o ANULADA. */
export const ESTADOS_VENTA = ['EN_CURSO', 'FINALIZADA', 'ANULADA'] as const;
export type EstadoVenta = (typeof ESTADOS_VENTA)[number];

export interface DatosVenta {
  fecha_venta: string;
  lugar: string;
  observacion?: string;
  /** Unidades de cada producto que se sacan del congelador. */
  items: LineaProducto[];
  usuario_id: number;
}

export interface DatosFinalizarVenta {
  id: number;
  items: { producto_id: number; vendidas: number }[];
  total_recaudado: number;
  observacion?: string;
  usuario_id: number;
}

/** Ciclo de vida del pedido: PENDIENTE → CONFIRMADO → ENTREGADO; o CANCELADO. */
export const ESTADOS_PEDIDO = ['PENDIENTE', 'CONFIRMADO', 'ENTREGADO', 'CANCELADO'] as const;
export type EstadoPedido = (typeof ESTADOS_PEDIDO)[number];

export interface LineaPedido {
  producto_id: number;
  cantidad: number;
  precio_unitario: number;
}

export interface DatosPedido {
  cliente_id: number;
  fecha_pedido: string;
  observacion?: string;
  items: LineaPedido[];
  registrado_por: number;
}

export interface CambioEstadoPedido {
  id: number;
  estado: EstadoPedido;
  observacion?: string;
  usuario_id: number;
}

export const TAMANOS = ['PEQUENO', 'MEDIANO', 'GRANDE'] as const;
export const CALIDADES = ['EXTRA', 'PRIMERA', 'SEGUNDA'] as const;
export type Tamano = (typeof TAMANOS)[number];
export type Calidad = (typeof CALIDADES)[number];

export interface FiltrosCosechas {
  lote_id?: number;
  desde?: string;
  hasta?: string;
  /** true: solo las cosechas que todavía no tienen recepción. */
  pendientes?: boolean;
}

export interface FiltrosRecepciones {
  lote_id?: number;
  planta_id?: number;
  desde?: string;
  hasta?: string;
}

export interface DatosRecepcion {
  registro_id: number;
  fecha_recepcion: string;
  peso_recibido: number;
  tamano: Tamano;
  calidad: Calidad;
  perdidas: number;
  observacion?: string;
  /** Lo pone la API Gateway con el usuario de la sesión. */
  registrado_por: number;
}

/** Error que el microservicio devuelve a la API Gateway. */
export interface ErrorRecepcion {
  statusCode: number;
  message: string;
}
