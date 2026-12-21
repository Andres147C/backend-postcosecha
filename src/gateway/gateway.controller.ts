import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import type { Request } from 'express';
import { Actor, CLIENTE_RECEPCION, PATRONES } from '../common/contrato';
import { PermisosGuard, RequierePermisos } from './auth/permisos.guard';
import { SesionGuard, UsuarioSesion } from './auth/sesion.guard';
import {
  CrearRecepcionDto,
  ConfirmarEntregaDto,
  CrearSolicitudDto,
  EntregaDto,
  FiltrosCosechasDto,
  FiltrosRecepcionesDto,
  FiltrosSolicitudesDto,
  RechazoDto,
  ReportarEntregaDto,
} from './dto';
import { enviar } from './enviar';

export type ConUsuario = Request & { user: UsuarioSesion };

/** Quién hace la operación, a partir de la sesión validada con backend-login. */
export const actor = (req: ConUsuario): Actor => ({
  usuario_id: req.user.sub,
  puede_atender: req.user.permisos.includes('POST_DESPACHO'),
});

/**
 * API Gateway: única entrada HTTP del módulo. Valida la sesión con el servicio
 * de autenticación compartido (backend-login), los permisos y los datos, y
 * reenvía cada operación al microservicio de recepción por TCP.
 */
@Controller()
export class GatewayController {
  constructor(@Inject(CLIENTE_RECEPCION) private readonly recepcion: ClientProxy) {}

  /** Perfil del usuario con sus permisos (lo usa frontend-postcosecha al cargar). */
  @UseGuards(SesionGuard)
  @Get('auth/me')
  perfil(@Req() req: ConUsuario) {
    return req.user;
  }

  @UseGuards(SesionGuard, PermisosGuard)
  @RequierePermisos('POST_COSECHA')
  @Get('postcosecha/catalogos')
  catalogos() {
    return this.enviar(PATRONES.catalogos, {});
  }

  /** HU02: cosechas finalizadas del módulo de gestión agronómica. */
  @UseGuards(SesionGuard, PermisosGuard)
  @RequierePermisos('POST_COSECHA')
  @Get('postcosecha/cosechas')
  cosechas(@Query() filtros: FiltrosCosechasDto) {
    return this.enviar(PATRONES.cosechas, filtros);
  }

  /** HU01: registrar la recepción de una cosecha. */
  @UseGuards(SesionGuard, PermisosGuard)
  @RequierePermisos('POST_COSECHA')
  @Post('postcosecha/recepciones')
  crear(@Body() datos: CrearRecepcionDto, @Req() req: ConUsuario) {
    return this.enviar(PATRONES.crearRecepcion, { ...datos, registrado_por: req.user.sub });
  }

  /** HU01: historial de recepciones por lote, planta y fecha. */
  @UseGuards(SesionGuard, PermisosGuard)
  @RequierePermisos('POST_COSECHA')
  @Get('postcosecha/recepciones')
  recepciones(@Query() filtros: FiltrosRecepcionesDto) {
    return this.enviar(PATRONES.recepciones, filtros);
  }

  // ------------------------------------------------ solicitudes de fruta

  /** Fruta disponible en postcosecha (la ven quienes reciben, piden o atienden). */
  @UseGuards(SesionGuard, PermisosGuard)
  @RequierePermisos('POST_COSECHA', 'POST_COMPRAS', 'POST_DESPACHO')
  @Get('postcosecha/stock')
  stock() {
    return this.enviar(PATRONES.stock, {});
  }

  /** Alimentos pide guanábana para una práctica. */
  @UseGuards(SesionGuard, PermisosGuard)
  @RequierePermisos('POST_COMPRAS')
  @Post('postcosecha/solicitudes')
  crearSolicitud(@Body() datos: CrearSolicitudDto, @Req() req: ConUsuario) {
    return this.enviar(PATRONES.crearSolicitud, { actor: actor(req), datos });
  }

  /** Las propias; con ?todas=true, todas (solo quien atiende). */
  @UseGuards(SesionGuard, PermisosGuard)
  @RequierePermisos('POST_COMPRAS', 'POST_DESPACHO')
  @Get('postcosecha/solicitudes')
  solicitudes(@Query() filtros: FiltrosSolicitudesDto, @Req() req: ConUsuario) {
    return this.enviar(PATRONES.solicitudes, { actor: actor(req), filtros });
  }

  @UseGuards(SesionGuard, PermisosGuard)
  @RequierePermisos('POST_COMPRAS', 'POST_DESPACHO')
  @Get('postcosecha/solicitudes/:id')
  solicitud(@Param('id', ParseIntPipe) id: number, @Req() req: ConUsuario) {
    return this.enviar(PATRONES.solicitud, { actor: actor(req), id });
  }

  @UseGuards(SesionGuard, PermisosGuard)
  @RequierePermisos('POST_COMPRAS')
  @Patch('postcosecha/solicitudes/:id/cancelar')
  cancelar(@Param('id', ParseIntPipe) id: number, @Req() req: ConUsuario) {
    return this.enviar(PATRONES.cancelarSolicitud, { actor: actor(req), id });
  }

  @UseGuards(SesionGuard, PermisosGuard)
  @RequierePermisos('POST_DESPACHO')
  @Patch('postcosecha/solicitudes/:id/aprobar')
  aprobar(@Param('id', ParseIntPipe) id: number, @Req() req: ConUsuario) {
    return this.enviar(PATRONES.aprobarSolicitud, { actor: actor(req), id });
  }

  @UseGuards(SesionGuard, PermisosGuard)
  @RequierePermisos('POST_DESPACHO')
  @Patch('postcosecha/solicitudes/:id/rechazar')
  rechazar(@Param('id', ParseIntPipe) id: number, @Body() datos: RechazoDto, @Req() req: ConUsuario) {
    return this.enviar(PATRONES.rechazarSolicitud, { actor: actor(req), id, datos });
  }

  /** Entrega total o parcial de la fruta recibida. */
  @UseGuards(SesionGuard, PermisosGuard)
  @RequierePermisos('POST_DESPACHO')
  @Post('postcosecha/solicitudes/:id/entregas')
  entregar(@Param('id', ParseIntPipe) id: number, @Body() datos: EntregaDto, @Req() req: ConUsuario) {
    return this.enviar(PATRONES.entregarSolicitud, { actor: actor(req), id, datos });
  }

  @UseGuards(SesionGuard, PermisosGuard)
  @RequierePermisos('POST_DESPACHO')
  @Patch('postcosecha/solicitudes/:id/cerrar')
  cerrar(@Param('id', ParseIntPipe) id: number, @Req() req: ConUsuario) {
    return this.enviar(PATRONES.cerrarSolicitud, { actor: actor(req), id });
  }

  /** Alimentos (quien pidió) confirma que la entrega le llegó. */
  @UseGuards(SesionGuard, PermisosGuard)
  @RequierePermisos('POST_COMPRAS')
  @Patch('postcosecha/entregas/:id/recibida')
  confirmarEntrega(@Param('id', ParseIntPipe) id: number, @Body() datos: ConfirmarEntregaDto, @Req() req: ConUsuario) {
    return this.enviar(PATRONES.confirmarEntrega, { actor: actor(req), id, datos });
  }

  /** Alimentos (quien pidió) avisa que la entrega no le llegó: la fruta vuelve al stock. */
  @UseGuards(SesionGuard, PermisosGuard)
  @RequierePermisos('POST_COMPRAS')
  @Patch('postcosecha/entregas/:id/no-llego')
  reportarEntrega(@Param('id', ParseIntPipe) id: number, @Body() datos: ReportarEntregaDto, @Req() req: ConUsuario) {
    return this.enviar(PATRONES.reportarEntrega, { actor: actor(req), id, datos });
  }

  private enviar<T>(patron: string, datos: unknown) {
    return enviar<T>(this.recepcion, 'recepción', patron, datos);
  }
}
