import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { PATRONES } from '../common/contrato';
import type { DatosConfirmacion, DatosEntrega, DatosSolicitud, OperacionSolicitud } from '../common/contrato';
import { SolicitudesService } from './solicitudes.service';

/** Mensajes TCP de las solicitudes de fruta (los envía la API Gateway). */
@Controller()
export class SolicitudesController {
  constructor(private readonly servicio: SolicitudesService) {}

  @MessagePattern(PATRONES.stock)
  stock() {
    return this.servicio.stock();
  }

  @MessagePattern(PATRONES.crearSolicitud)
  crear(@Payload() m: OperacionSolicitud<DatosSolicitud>) {
    return this.servicio.crear(m.actor, m.datos!);
  }

  @MessagePattern(PATRONES.solicitudes)
  listar(@Payload() m: OperacionSolicitud) {
    return this.servicio.listar(m.actor, m.filtros ?? {});
  }

  @MessagePattern(PATRONES.solicitud)
  detalle(@Payload() m: OperacionSolicitud) {
    return this.servicio.detalle(m.actor, m.id!);
  }

  @MessagePattern(PATRONES.cancelarSolicitud)
  cancelar(@Payload() m: OperacionSolicitud) {
    return this.servicio.cancelar(m.actor, m.id!);
  }

  @MessagePattern(PATRONES.aprobarSolicitud)
  aprobar(@Payload() m: OperacionSolicitud) {
    return this.servicio.aprobar(m.actor, m.id!);
  }

  @MessagePattern(PATRONES.rechazarSolicitud)
  rechazar(@Payload() m: OperacionSolicitud<{ motivo: string }>) {
    return this.servicio.rechazar(m.actor, m.id!, m.datos?.motivo ?? '');
  }

  @MessagePattern(PATRONES.entregarSolicitud)
  entregar(@Payload() m: OperacionSolicitud<DatosEntrega>) {
    return this.servicio.entregar(m.actor, m.id!, m.datos!);
  }

  @MessagePattern(PATRONES.cerrarSolicitud)
  cerrar(@Payload() m: OperacionSolicitud) {
    return this.servicio.cerrar(m.actor, m.id!);
  }

  /** Alimentos confirma que la entrega (m.id) le llegó. */
  @MessagePattern(PATRONES.confirmarEntrega)
  confirmarEntrega(@Payload() m: OperacionSolicitud<DatosConfirmacion>) {
    return this.servicio.confirmarEntrega(m.actor, m.id!, m.datos ?? {});
  }

  /** Alimentos avisa que la entrega (m.id) no le llegó. */
  @MessagePattern(PATRONES.reportarEntrega)
  reportarEntrega(@Payload() m: OperacionSolicitud<DatosConfirmacion>) {
    return this.servicio.reportarEntrega(m.actor, m.id!, m.datos ?? {});
  }
}
