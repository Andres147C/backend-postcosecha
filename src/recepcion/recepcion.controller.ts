import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { PATRONES } from '../common/contrato';
import type { DatosRecepcion, FiltrosCosechas, FiltrosRecepciones } from '../common/contrato';
import { RecepcionService } from './recepcion.service';

/**
 * Microservicio de recepción: no tiene HTTP. Solo atiende los mensajes TCP de
 * la API Gateway, que ya validó la sesión, los permisos y los datos.
 */
@Controller()
export class RecepcionController {
  constructor(private readonly servicio: RecepcionService) {}

  @MessagePattern(PATRONES.catalogos)
  catalogos() {
    return this.servicio.catalogos();
  }

  @MessagePattern(PATRONES.cosechas)
  cosechas(@Payload() filtros: FiltrosCosechas) {
    return this.servicio.cosechas(filtros ?? {});
  }

  @MessagePattern(PATRONES.crearRecepcion)
  crear(@Payload() datos: DatosRecepcion) {
    return this.servicio.crear(datos);
  }

  @MessagePattern(PATRONES.recepciones)
  recepciones(@Payload() filtros: FiltrosRecepciones) {
    return this.servicio.recepciones(filtros ?? {});
  }
}
