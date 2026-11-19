import { Controller, Get, Inject, Param, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { CLIENTE_TRAZABILIDAD, PATRONES_TRAZABILIDAD, REPORTES, Reporte, TipoReporte } from '../common/contrato';
import { PermisosGuard, RequierePermisos } from './auth/permisos.guard';
import { SesionGuard } from './auth/sesion.guard';
import { FiltrosReporteDto, TipoReporteDto } from './dto';
import { enviar } from './enviar';
import type { ConUsuario } from './gateway.controller';
import { reportePdf } from './reporte-pdf';

/**
 * API Gateway, Sprint 5 (RF08): reportes de producción y trazabilidad, en
 * pantalla (JSON) y en PDF. Requieren el permiso POST_REPORTES del catálogo.
 */
@UseGuards(SesionGuard, PermisosGuard)
@RequierePermisos('POST_REPORTES')
@Controller('postcosecha/reportes')
export class ReportesController {
  constructor(@Inject(CLIENTE_TRAZABILIDAD) private readonly trazabilidad: ClientProxy) {}

  /** Tipos de reporte disponibles. */
  @Get()
  tipos() {
    return (Object.keys(REPORTES) as TipoReporte[]).map((tipo) => ({ tipo, titulo: REPORTES[tipo] }));
  }

  @Get(':tipo')
  reporte(@Param() { tipo }: TipoReporteDto, @Query() filtros: FiltrosReporteDto) {
    return this.generar(tipo, filtros);
  }

  /** El mismo reporte como PDF descargable. Generar un PDF cuesta más: límite menor. */
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  @Get(':tipo/pdf')
  async pdf(@Param() { tipo }: TipoReporteDto, @Query() filtros: FiltrosReporteDto, @Req() req: ConUsuario, @Res() res: Response) {
    const r = await this.generar(tipo, filtros);
    const archivo = await reportePdf(r, `${req.user.nombres} ${req.user.apellidos}`.trim());
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="reporte-${tipo}-${r.desde}-a-${r.hasta}.pdf"`,
      'Content-Length': String(archivo.length),
    });
    res.end(archivo);
  }

  private generar(tipo: TipoReporte, filtros: FiltrosReporteDto) {
    return enviar<Reporte>(this.trazabilidad, 'trazabilidad', PATRONES_TRAZABILIDAD.reporte, { tipo, ...filtros });
  }
}

/**
 * Sprint 5 (HU05): consulta pública de la trazabilidad. Es la única ruta sin
 * sesión: la usa la página que abre el QR de la etiqueta. Límite de
 * peticiones más estricto para que no se puedan probar códigos al azar.
 */
@Controller('publico')
export class PublicoController {
  constructor(@Inject(CLIENTE_TRAZABILIDAD) private readonly trazabilidad: ClientProxy) {}

  @Throttle({ default: { ttl: 60000, limit: 30 } })
  @Get('trazabilidad/:codigo')
  consultar(@Param('codigo') codigo: string) {
    return enviar(this.trazabilidad, 'trazabilidad', PATRONES_TRAZABILIDAD.publico, { codigo: String(codigo).slice(0, 20) });
  }
}
