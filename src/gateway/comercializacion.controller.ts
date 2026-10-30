import { Body, Controller, Get, Inject, Param, ParseIntPipe, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import {
  CLIENTE_COMERCIALIZACION,
  CLIENTE_TRAZABILIDAD,
  PATRONES_COMERCIALIZACION,
  PATRONES_TRAZABILIDAD,
} from '../common/contrato';
import { PermisosGuard, RequierePermisos } from './auth/permisos.guard';
import { SesionGuard } from './auth/sesion.guard';
import {
  AnularVentaDto,
  ClienteDto,
  CrearPedidoDto,
  EstadoPedidoDto,
  FiltrosClientesDto,
  FiltrosPedidosDto,
  FiltrosVentasDto,
  FinalizarVentaDto,
  GenerarQrDto,
  VentaDto,
} from './dto';
import { enviar } from './enviar';
import type { ConUsuario } from './gateway.controller';

/**
 * API Gateway, Sprint 4: ventas de pulpa de Alimentos (HU04) y códigos QR
 * (HU05). Reenvía cada operación a su microservicio por TCP. Las rutas de
 * clientes y pedidos se conservan, pero ya no se usan en el menú.
 */
@UseGuards(SesionGuard, PermisosGuard)
@Controller('postcosecha')
export class ComercializacionController {
  constructor(
    @Inject(CLIENTE_COMERCIALIZACION) private readonly comercializacion: ClientProxy,
    @Inject(CLIENTE_TRAZABILIDAD) private readonly trazabilidad: ClientProxy,
  ) {}

  @RequierePermisos('POST_COMERCIALIZACION')
  @Get('ventas')
  ventas(@Query() filtros: FiltrosVentasDto) {
    return this.venta(PATRONES_COMERCIALIZACION.ventas, filtros);
  }

  @RequierePermisos('POST_COMERCIALIZACION')
  @Get('ventas/:id')
  detalleVenta(@Param('id', ParseIntPipe) id: number) {
    return this.venta(PATRONES_COMERCIALIZACION.venta, { id });
  }

  /** HU04: nueva venta; los productos que se sacan del congelador salen del inventario. */
  @RequierePermisos('POST_COMERCIALIZACION')
  @Post('ventas')
  crearVenta(@Body() datos: VentaDto, @Req() req: ConUsuario) {
    return this.venta(PATRONES_COMERCIALIZACION.crearVenta, { ...datos, usuario_id: req.user.sub });
  }

  @RequierePermisos('POST_COMERCIALIZACION')
  @Put('ventas/:id')
  editarVenta(@Param('id', ParseIntPipe) id: number, @Body() datos: VentaDto, @Req() req: ConUsuario) {
    return this.venta(PATRONES_COMERCIALIZACION.editarVenta, { id, datos: { ...datos, usuario_id: req.user.sub } });
  }

  /** HU04: finaliza la venta con lo vendido y lo recaudado; lo no vendido vuelve al inventario. */
  @RequierePermisos('POST_COMERCIALIZACION')
  @Patch('ventas/:id/finalizar')
  finalizarVenta(@Param('id', ParseIntPipe) id: number, @Body() datos: FinalizarVentaDto, @Req() req: ConUsuario) {
    return this.venta(PATRONES_COMERCIALIZACION.finalizarVenta, { id, ...datos, usuario_id: req.user.sub });
  }

  @RequierePermisos('POST_COMERCIALIZACION')
  @Patch('ventas/:id/anular')
  anularVenta(@Param('id', ParseIntPipe) id: number, @Body() datos: AnularVentaDto, @Req() req: ConUsuario) {
    return this.venta(PATRONES_COMERCIALIZACION.anularVenta, { id, motivo: datos.motivo, usuario_id: req.user.sub });
  }

  @RequierePermisos('POST_COMERCIALIZACION')
  @Get('clientes')
  clientes(@Query() filtros: FiltrosClientesDto) {
    return this.venta(PATRONES_COMERCIALIZACION.clientes, filtros);
  }

  @RequierePermisos('POST_COMERCIALIZACION')
  @Post('clientes')
  crearCliente(@Body() datos: ClienteDto, @Req() req: ConUsuario) {
    return this.venta(PATRONES_COMERCIALIZACION.guardarCliente, { datos: { ...datos, registrado_por: req.user.sub } });
  }

  @RequierePermisos('POST_COMERCIALIZACION')
  @Put('clientes/:id')
  editarCliente(@Param('id', ParseIntPipe) id: number, @Body() datos: ClienteDto, @Req() req: ConUsuario) {
    return this.venta(PATRONES_COMERCIALIZACION.guardarCliente, { id, datos: { ...datos, registrado_por: req.user.sub } });
  }

  @RequierePermisos('POST_COMERCIALIZACION')
  @Get('pedidos')
  pedidos(@Query() filtros: FiltrosPedidosDto) {
    return this.venta(PATRONES_COMERCIALIZACION.pedidos, filtros);
  }

  @RequierePermisos('POST_COMERCIALIZACION')
  @Get('pedidos/:id')
  pedido(@Param('id', ParseIntPipe) id: number) {
    return this.venta(PATRONES_COMERCIALIZACION.pedido, { id });
  }

  /** HU04: registra el pedido de un cliente (calcula el total; queda pendiente). */
  @RequierePermisos('POST_COMERCIALIZACION')
  @Post('pedidos')
  crearPedido(@Body() datos: CrearPedidoDto, @Req() req: ConUsuario) {
    return this.venta(PATRONES_COMERCIALIZACION.crearPedido, { ...datos, registrado_por: req.user.sub });
  }

  /** HU04: actualiza el estado de la venta (confirmar descuenta el inventario). */
  @RequierePermisos('POST_COMERCIALIZACION')
  @Patch('pedidos/:id/estado')
  cambiarEstado(@Param('id', ParseIntPipe) id: number, @Body() datos: EstadoPedidoDto, @Req() req: ConUsuario) {
    return this.venta(PATRONES_COMERCIALIZACION.cambiarEstado, { id, ...datos, usuario_id: req.user.sub });
  }

  /** HU05: lotes de producto (lo envasado en cada proceso) con su código QR. */
  @RequierePermisos('POST_TRAZABILIDAD')
  @Get('trazabilidad/lotes')
  lotes() {
    return this.qr(PATRONES_TRAZABILIDAD.lotes, {});
  }

  @RequierePermisos('POST_TRAZABILIDAD')
  @Post('trazabilidad/qr')
  generarQr(@Body() datos: GenerarQrDto, @Req() req: ConUsuario) {
    return this.qr(PATRONES_TRAZABILIDAD.generarQr, { ...datos, usuario_id: req.user.sub });
  }

  /** Lo que muestra el QR (la consulta pública sin sesión llega en el Sprint 5). */
  @RequierePermisos('POST_TRAZABILIDAD', 'POST_COMERCIALIZACION')
  @Get('trazabilidad/:codigo')
  consultar(@Param('codigo') codigo: string) {
    return this.qr(PATRONES_TRAZABILIDAD.consultar, { codigo });
  }

  private venta<T>(patron: string, datos: unknown) {
    return enviar<T>(this.comercializacion, 'comercialización', patron, datos);
  }

  private qr<T>(patron: string, datos: unknown) {
    return enviar<T>(this.trazabilidad, 'trazabilidad', patron, datos);
  }
}
