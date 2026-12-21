import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Max,
  MaxLength,
  Matches,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  CALIDADES,
  ESTADOS_PEDIDO,
  ESTADOS_VENTA,
  ESTADOS_SOLICITUD,
  MOTIVOS_SALIDA,
  TAMANOS,
  TIPOS_IDENTIFICACION,
  TIPOS_REPORTE,
  type Calidad,
  type EstadoPedido,
  type EstadoVenta,
  type EstadoSolicitud,
  type MotivoSalida,
  type Tamano,
  type TipoIdentificacion,
  type TipoReporte,
} from '../common/contrato';

export class CrearRecepcionDto {
  @Type(() => Number)
  @IsInt({ message: 'Elige la cosecha de origen' })
  registro_id: number;

  @IsDateString({ strict: true }, { message: 'La fecha de recepción no es válida' })
  fecha_recepcion: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'El peso recibido debe ser un número con hasta 2 decimales' })
  @IsPositive({ message: 'El peso recibido debe ser mayor que 0' })
  @Max(99999999, { message: 'El peso recibido es demasiado grande' })
  peso_recibido: number;

  @IsIn(TAMANOS, { message: 'Elige un tamaño válido' })
  tamano: Tamano;

  @IsIn(CALIDADES, { message: 'Elige una calidad válida' })
  calidad: Calidad;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Las pérdidas deben ser un número con hasta 2 decimales' })
  @Min(0, { message: 'Las pérdidas no pueden ser negativas' })
  perdidas: number;

  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'La observación admite hasta 500 caracteres' })
  observacion?: string;
}

export class FiltrosCosechasDto {
  @IsOptional() @Type(() => Number) @IsInt() lote_id?: number;
  @IsOptional() @IsDateString({ strict: true }) desde?: string;
  @IsOptional() @IsDateString({ strict: true }) hasta?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  pendientes?: boolean;
}

export class CrearSolicitudDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'La cantidad debe ser un número con hasta 2 decimales' })
  @IsPositive({ message: 'La cantidad debe ser mayor que 0' })
  @Max(100000, { message: 'La cantidad es demasiado grande' })
  cantidad_kg: number;

  @IsDateString({ strict: true }, { message: 'La fecha requerida no es válida' })
  fecha_requerida: string;

  @IsString()
  @MinLength(5, { message: 'Explica brevemente para qué necesitas la fruta' })
  @MaxLength(150, { message: 'El motivo admite hasta 150 caracteres' })
  motivo: string;

  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'La observación admite hasta 500 caracteres' })
  observacion?: string;
}

export class EntregaDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'La cantidad debe ser un número con hasta 2 decimales' })
  @IsPositive({ message: 'La cantidad entregada debe ser mayor que 0' })
  cantidad_kg: number;

  @IsDateString({ strict: true }, { message: 'La fecha de entrega no es válida' })
  fecha_entrega: string;

  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'La observación admite hasta 500 caracteres' })
  observacion?: string;
}

export class ConfirmarEntregaDto {
  @IsOptional()
  @IsString()
  @MaxLength(300, { message: 'El comentario admite hasta 300 caracteres' })
  observacion?: string;
}

export class ReportarEntregaDto {
  @IsString()
  @MinLength(3, { message: 'Indica qué pasó con la entrega' })
  @MaxLength(300, { message: 'El motivo admite hasta 300 caracteres' })
  observacion: string;
}

export class RechazoDto {
  @IsString()
  @MinLength(3, { message: 'Indica el motivo del rechazo' })
  @MaxLength(300, { message: 'El motivo admite hasta 300 caracteres' })
  motivo: string;
}

export class FiltrosSolicitudesDto {
  @IsOptional() @IsIn(ESTADOS_SOLICITUD) estado?: EstadoSolicitud;

  /** true: todas (solo para quien atiende); si no, las del usuario. */
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  todas?: boolean;
}

// ------------------------------------------------ Sprint 3: procesamiento e inventario

export class LineaProductoDto {
  @Type(() => Number)
  @IsInt({ message: 'Elige el producto' })
  producto_id: number;

  @Type(() => Number)
  @IsInt({ message: 'La cantidad debe ser un número entero de unidades' })
  @IsPositive({ message: 'La cantidad debe ser mayor que 0' })
  @Max(100000, { message: 'La cantidad es demasiado grande' })
  cantidad: number;
}

export class CrearProcesoDto {
  @Type(() => Number)
  @IsInt({ message: 'Elige el pedido de fruta de origen' })
  solicitud_id: number;

  @IsDateString({ strict: true }, { message: 'La fecha del proceso no es válida' })
  fecha_proceso: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'La materia prima debe ser un número con hasta 2 decimales' })
  @IsPositive({ message: 'La materia prima debe ser mayor que 0' })
  materia_prima_kg: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'La pulpa obtenida debe ser un número con hasta 2 decimales' })
  @IsPositive({ message: 'La pulpa obtenida debe ser mayor que 0' })
  pulpa_kg: number;

  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'La observación admite hasta 500 caracteres' })
  observacion?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => LineaProductoDto)
  envasado: LineaProductoDto[] = [];
}

export class ProductoDto {
  @IsString()
  @MinLength(3, { message: 'Indica el nombre del producto' })
  @MaxLength(100, { message: 'El nombre admite hasta 100 caracteres' })
  nombre_producto: string;

  @IsString()
  @MinLength(2, { message: 'Indica la presentación (ej. funda, frasco)' })
  @MaxLength(60, { message: 'La presentación admite hasta 60 caracteres' })
  presentacion: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 }, { message: 'El peso neto debe ser un número con hasta 3 decimales' })
  @IsPositive({ message: 'El peso neto debe ser mayor que 0' })
  peso_neto_kg: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'El precio debe ser un número con hasta 2 decimales' })
  @Min(0, { message: 'El precio no puede ser negativo' })
  precio_unitario: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  descripcion?: string;

  @IsIn(['ACTIVO', 'INACTIVO'], { message: 'Estado inválido' })
  estado: 'ACTIVO' | 'INACTIVO' = 'ACTIVO';
}

export class MovimientoDto {
  @IsIn(['ENTRADA', 'SALIDA'], { message: 'Tipo de movimiento inválido' })
  tipo: 'ENTRADA' | 'SALIDA';

  @IsIn(MOTIVOS_SALIDA, { message: 'Elige un motivo válido' })
  motivo: MotivoSalida;

  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'La observación admite hasta 500 caracteres' })
  observacion?: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'Agrega al menos un producto' })
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => LineaProductoDto)
  items: LineaProductoDto[];
}

export class FiltrosFechasDto {
  @IsOptional() @IsDateString({ strict: true }) desde?: string;
  @IsOptional() @IsDateString({ strict: true }) hasta?: string;
}

export class FiltrosMovimientosDto extends FiltrosFechasDto {
  @IsOptional() @Type(() => Number) @IsInt() producto_id?: number;
  @IsOptional() @IsIn(['ENTRADA', 'SALIDA']) tipo?: 'ENTRADA' | 'SALIDA';
}

export class FiltrosProductosDto {
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  activos?: boolean;
}

export class FiltrosRecepcionesDto {
  @IsOptional() @Type(() => Number) @IsInt() lote_id?: number;
  @IsOptional() @Type(() => Number) @IsInt() planta_id?: number;
  @IsOptional() @IsDateString({ strict: true }) desde?: string;
  @IsOptional() @IsDateString({ strict: true }) hasta?: string;
}

// ------------------------------------------------ Sprint 4: comercialización y QR

const vacioANull = ({ value }: { value: unknown }) => (typeof value === 'string' && value.trim() === '' ? undefined : value);

export class ClienteDto {
  @IsIn(TIPOS_IDENTIFICACION, { message: 'Elige cédula o RUC' })
  tipo_identificacion: TipoIdentificacion;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @Matches(/^(\d{10}|\d{13})$/, { message: 'La cédula debe tener 10 dígitos y el RUC 13' })
  identificacion: string;

  @IsString()
  @MinLength(3, { message: 'Indica el nombre o la razón social' })
  @MaxLength(150, { message: 'El nombre admite hasta 150 caracteres' })
  nombre: string;

  @IsOptional()
  @Transform(vacioANull)
  @Matches(/^\+?[0-9 ]{7,15}$/, { message: 'El teléfono solo admite números (7 a 15)' })
  telefono?: string;

  @IsOptional()
  @Transform(vacioANull)
  @IsEmail({}, { message: 'El correo no es válido' })
  @MaxLength(120)
  correo?: string;

  @IsOptional()
  @IsString()
  @MaxLength(250, { message: 'La dirección admite hasta 250 caracteres' })
  direccion?: string;

  @IsIn(['ACTIVO', 'INACTIVO'], { message: 'Estado inválido' })
  estado: 'ACTIVO' | 'INACTIVO' = 'ACTIVO';
}

export class FiltrosClientesDto {
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  activos?: boolean;
}

export class LineaPedidoDto {
  @Type(() => Number)
  @IsInt({ message: 'Elige el producto' })
  producto_id: number;

  @Type(() => Number)
  @IsInt({ message: 'La cantidad debe ser un número entero de unidades' })
  @IsPositive({ message: 'La cantidad debe ser mayor que 0' })
  @Max(100000, { message: 'La cantidad es demasiado grande' })
  cantidad: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'El precio debe ser un número con hasta 2 decimales' })
  @IsPositive({ message: 'El precio unitario debe ser mayor que 0' })
  @Max(99999999)
  precio_unitario: number;
}

export class CrearPedidoDto {
  @Type(() => Number)
  @IsInt({ message: 'Elige el cliente' })
  cliente_id: number;

  @IsDateString({ strict: true }, { message: 'La fecha del pedido no es válida' })
  fecha_pedido: string;

  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'La observación admite hasta 500 caracteres' })
  observacion?: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'Agrega al menos un producto' })
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => LineaPedidoDto)
  items: LineaPedidoDto[];
}

export class EstadoPedidoDto {
  @IsIn(ESTADOS_PEDIDO, { message: 'Estado inválido' })
  estado: EstadoPedido;

  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'La observación admite hasta 500 caracteres' })
  observacion?: string;
}

export class FiltrosPedidosDto extends FiltrosFechasDto {
  @IsOptional() @IsIn(ESTADOS_PEDIDO) estado?: EstadoPedido;
  @IsOptional() @Type(() => Number) @IsInt() cliente_id?: number;
}

export class GenerarQrDto {
  @Type(() => Number)
  @IsInt({ message: 'Elige el proceso' })
  proceso_id: number;

  @Type(() => Number)
  @IsInt({ message: 'Elige el producto' })
  producto_id: number;
}

// ------------------------------------------------ Sprint 4 (ajuste): ventas de Alimentos

export class VentaDto {
  @IsDateString({ strict: true }, { message: 'La fecha de la venta no es válida' })
  fecha_venta: string;

  @IsString()
  @MinLength(3, { message: 'Indica el lugar o evento de la venta' })
  @MaxLength(120, { message: 'El lugar admite hasta 120 caracteres' })
  lugar: string;

  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'La observación admite hasta 500 caracteres' })
  observacion?: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'Agrega al menos un producto' })
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => LineaProductoDto)
  items: LineaProductoDto[];
}

export class VendidasDto {
  @Type(() => Number)
  @IsInt({ message: 'Elige el producto' })
  producto_id: number;

  @Type(() => Number)
  @IsInt({ message: 'Las unidades vendidas deben ser un número entero' })
  @Min(0, { message: 'Las unidades vendidas no pueden ser negativas' })
  vendidas: number;
}

export class FinalizarVentaDto {
  @IsArray({ message: 'Indica las unidades vendidas de cada producto de la venta' })
  @ArrayMinSize(1, { message: 'Indica las unidades vendidas de cada producto de la venta' })
  @ArrayMaxSize(20, { message: 'La venta admite hasta 20 productos' })
  @ValidateNested({ each: true })
  @Type(() => VendidasDto)
  items: VendidasDto[];

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Lo recaudado debe ser un número con hasta 2 decimales' })
  @Min(0, { message: 'Lo recaudado no puede ser negativo' })
  @Max(99999999)
  total_recaudado: number;

  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'La observación admite hasta 500 caracteres' })
  observacion?: string;
}

export class AnularVentaDto {
  @IsString()
  @MinLength(3, { message: 'Indica el motivo de la anulación' })
  @MaxLength(500)
  motivo: string;
}

export class FiltrosVentasDto extends FiltrosFechasDto {
  @IsOptional() @IsIn(ESTADOS_VENTA) estado?: EstadoVenta;
}

// ------------------------------------------------ Sprint 5: reportes

export class TipoReporteDto {
  @IsIn(TIPOS_REPORTE, { message: 'Elige un tipo de reporte válido' })
  tipo: TipoReporte;
}

export class FiltrosReporteDto {
  @IsOptional()
  @IsDateString({ strict: true }, { message: 'La fecha de inicio no es válida' })
  desde?: string;

  @IsOptional()
  @IsDateString({ strict: true }, { message: 'La fecha de fin no es válida' })
  hasta?: string;
}
