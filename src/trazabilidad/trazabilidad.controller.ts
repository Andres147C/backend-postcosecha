import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { PATRONES_TRAZABILIDAD } from '../common/contrato';
import { TrazabilidadService } from './trazabilidad.service';

/** Microservicio de trazabilidad: solo TCP, atiende a la API Gateway. */
@Controller()
export class TrazabilidadController {
  constructor(private readonly trazabilidad: TrazabilidadService) {}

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
}
