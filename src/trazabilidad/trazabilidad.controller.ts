import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { PATRONES_TRAZABILIDAD, type DatosReporte } from '../common/contrato';
import { ReportesService } from './reportes.service';
import { TrazabilidadService } from './trazabilidad.service';

/** Microservicio de trazabilidad: solo TCP, atiende a la API Gateway. */
@Controller()
export class TrazabilidadController {
  constructor(
    private readonly trazabilidad: TrazabilidadService,
    private readonly reportes: ReportesService,
  ) {}

  @MessagePattern(PATRONES_TRAZABILIDAD.lotes)
  lotes() {
    return this.trazabilidad.lotes();
  }

  @MessagePattern(PATRONES_TRAZABILIDAD.generarQr)
  generar(@Payload() m: { proceso_id: number; producto_id: number; usuario_id: number }) {
    return this.trazabilidad.generar(m);
  }

  @MessagePattern(PATRONES_TRAZABILIDAD.consultar)
  consultar(@Payload() m: { codigo: string }) {
    return this.trazabilidad.consultar(m.codigo);
  }

  /** Sprint 5: lo que ve cualquier persona al escanear el QR (sin sesión). */
  @MessagePattern(PATRONES_TRAZABILIDAD.publico)
  publico(@Payload() m: { codigo: string }) {
    return this.trazabilidad.publico(m.codigo);
  }

  /** Sprint 5 (RF08): reportes de producción y trazabilidad. */
  @MessagePattern(PATRONES_TRAZABILIDAD.reporte)
  reporte(@Payload() m: DatosReporte) {
    return this.reportes.generar(m);
  }
}
