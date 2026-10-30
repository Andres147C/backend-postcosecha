import { Body, Controller, Get, Inject, Param, ParseIntPipe, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { CLIENTE_PROCESAMIENTO, PATRONES_PROCESAMIENTO } from '../common/contrato';
import { PermisosGuard, RequierePermisos } from './auth/permisos.guard';
import { SesionGuard } from './auth/sesion.guard';
import {
  CrearProcesoDto,
  FiltrosFechasDto,
  FiltrosMovimientosDto,
  FiltrosProductosDto,
  MovimientoDto,
  ProductoDto,
} from './dto';
import { enviar } from './enviar';
import type { ConUsuario } from './gateway.controller';

/**
 * API Gateway, Sprint 3: procesamiento (HU03) e inventario (RF05). Reenvía
 * cada operación al microservicio de procesamiento por TCP.
 */
@UseGuards(SesionGuard, PermisosGuard)
@Controller('postcosecha')
export class ProcesamientoController {
  constructor(@Inject(CLIENTE_PROCESAMIENTO) private readonly cliente: ClientProxy) {}

  /** Pedidos entregados con fruta pendiente de procesar (materia prima disponible). */
  @RequierePermisos('POST_PROCESAMIENTO')
  @Get('procesamiento/origenes')
  origenes() {
    return this.enviar(PATRONES_PROCESAMIENTO.origenes, {});
  }

  /** HU03: registra el proceso; el rendimiento se calcula solo y lo envasado entra al inventario. */
  @RequierePermisos('POST_PROCESAMIENTO')
  @Post('procesos')
  crearProceso(@Body() datos: CrearProcesoDto, @Req() req: ConUsuario) {
    return this.enviar(PATRONES_PROCESAMIENTO.crearProceso, { ...datos, responsable_id: req.user.sub });
  }

  @RequierePermisos('POST_PROCESAMIENTO', 'POST_INVENTARIO')
  @Get('procesos')
  procesos(@Query() filtros: FiltrosFechasDto) {
    return this.enviar(PATRONES_PROCESAMIENTO.procesos, filtros);
  }

  /** Productos con sus existencias (para envasar y para el inventario). */
  @RequierePermisos('POST_PROCESAMIENTO', 'POST_INVENTARIO')
  @Get('productos')
  productos(@Query() filtros: FiltrosProductosDto) {
    return this.enviar(PATRONES_PROCESAMIENTO.productos, filtros);
  }

  @RequierePermisos('POST_INVENTARIO')
  @Post('productos')
  crearProducto(@Body() datos: ProductoDto) {
    return this.enviar(PATRONES_PROCESAMIENTO.guardarProducto, { datos });
  }

  @RequierePermisos('POST_INVENTARIO')
  @Put('productos/:id')
  editarProducto(@Param('id', ParseIntPipe) id: number, @Body() datos: ProductoDto) {
    return this.enviar(PATRONES_PROCESAMIENTO.guardarProducto, { id, datos });
  }

  @RequierePermisos('POST_INVENTARIO')
  @Get('movimientos')
  movimientos(@Query() filtros: FiltrosMovimientosDto) {
    return this.enviar(PATRONES_PROCESAMIENTO.movimientos, filtros);
  }

  /** Salida manual (merma, uso en práctica, donación, ajuste) o entrada por ajuste. */
  @RequierePermisos('POST_INVENTARIO')
  @Post('movimientos')
  registrarMovimiento(@Body() datos: MovimientoDto, @Req() req: ConUsuario) {
    return this.enviar(PATRONES_PROCESAMIENTO.registrarMovimiento, { ...datos, usuario_id: req.user.sub });
  }

  private enviar<T>(patron: string, datos: unknown) {
    return enviar<T>(this.cliente, 'procesamiento', patron, datos);
  }
}
