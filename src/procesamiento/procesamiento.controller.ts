import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { PATRONES_PROCESAMIENTO } from '../common/contrato';
import type { DatosMovimiento, DatosProceso, DatosProducto } from '../common/contrato';
import { InventarioService } from './inventario.service';
import { ProcesamientoService } from './procesamiento.service';

/**
 * Microservicio de procesamiento: no tiene HTTP. Atiende los mensajes TCP de
 * la API Gateway (que ya validó la sesión, los permisos y los datos).
 */
@Controller()
export class ProcesamientoController {
  constructor(
    private readonly procesamiento: ProcesamientoService,
    private readonly inventario: InventarioService,
  ) {}

  @MessagePattern(PATRONES_PROCESAMIENTO.origenes)
  origenes() {
    return this.procesamiento.origenes();
  }

  @MessagePattern(PATRONES_PROCESAMIENTO.crearProceso)
  crearProceso(@Payload() datos: DatosProceso) {
    return this.procesamiento.crear(datos);
  }

  @MessagePattern(PATRONES_PROCESAMIENTO.procesos)
  procesos(@Payload() filtros: { desde?: string; hasta?: string }) {
    return this.procesamiento.procesos(filtros ?? {});
  }

  @MessagePattern(PATRONES_PROCESAMIENTO.productos)
  productos(@Payload() m: { activos?: boolean }) {
    return this.inventario.productos(!!m?.activos);
  }

  @MessagePattern(PATRONES_PROCESAMIENTO.guardarProducto)
  guardarProducto(@Payload() m: { id?: number; datos: DatosProducto }) {
    return this.inventario.guardarProducto(m.id, m.datos);
  }

  @MessagePattern(PATRONES_PROCESAMIENTO.movimientos)
  movimientos(@Payload() filtros: { producto_id?: number; tipo?: string; desde?: string; hasta?: string }) {
    return this.inventario.movimientos(filtros ?? {});
  }

  @MessagePattern(PATRONES_PROCESAMIENTO.registrarMovimiento)
  registrarMovimiento(@Payload() datos: DatosMovimiento) {
    return this.inventario.registrarMovimiento(datos);
  }
}
