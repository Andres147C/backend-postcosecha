import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { PATRONES_COMERCIALIZACION } from '../common/contrato';
import type { CambioEstadoPedido, DatosCliente, DatosFinalizarVenta, DatosPedido, DatosVenta } from '../common/contrato';
import { ClientesService } from './clientes.service';
import { PedidosService } from './pedidos.service';
import { VentasService } from './ventas.service';

/**
 * Microservicio de comercialización: no tiene HTTP. Atiende los mensajes TCP
 * de la API Gateway (que ya validó la sesión, los permisos y los datos).
 */
@Controller()
export class ComercializacionController {
  constructor(
    private readonly clientes: ClientesService,
    private readonly pedidos: PedidosService,
    private readonly ventasService: VentasService,
  ) {}

  @MessagePattern(PATRONES_COMERCIALIZACION.ventas)
  ventas(@Payload() filtros: { estado?: string; desde?: string; hasta?: string }) {
    return this.ventasService.ventas(filtros ?? {});
  }

  @MessagePattern(PATRONES_COMERCIALIZACION.venta)
  venta(@Payload() m: { id: number }) {
    return this.ventasService.venta(m.id);
  }

  @MessagePattern(PATRONES_COMERCIALIZACION.crearVenta)
  crearVenta(@Payload() datos: DatosVenta) {
    return this.ventasService.crear(datos);
  }

  @MessagePattern(PATRONES_COMERCIALIZACION.editarVenta)
  editarVenta(@Payload() m: { id: number; datos: DatosVenta }) {
    return this.ventasService.editar(m.id, m.datos);
  }

  @MessagePattern(PATRONES_COMERCIALIZACION.finalizarVenta)
  finalizarVenta(@Payload() datos: DatosFinalizarVenta) {
    return this.ventasService.finalizar(datos);
  }

  @MessagePattern(PATRONES_COMERCIALIZACION.anularVenta)
  anularVenta(@Payload() m: { id: number; motivo: string; usuario_id: number }) {
    return this.ventasService.anular(m);
  }

  @MessagePattern(PATRONES_COMERCIALIZACION.clientes)
  listarClientes(@Payload() m: { activos?: boolean }) {
    return this.clientes.clientes(!!m?.activos);
  }

  @MessagePattern(PATRONES_COMERCIALIZACION.guardarCliente)
  guardarCliente(@Payload() m: { id?: number; datos: DatosCliente }) {
    return this.clientes.guardar(m.id, m.datos);
  }

  @MessagePattern(PATRONES_COMERCIALIZACION.pedidos)
  listarPedidos(@Payload() filtros: { estado?: string; cliente_id?: number; desde?: string; hasta?: string }) {
    return this.pedidos.pedidos(filtros ?? {});
  }

  @MessagePattern(PATRONES_COMERCIALIZACION.pedido)
  pedido(@Payload() m: { id: number }) {
    return this.pedidos.pedido(m.id);
  }

  @MessagePattern(PATRONES_COMERCIALIZACION.crearPedido)
  crearPedido(@Payload() datos: DatosPedido) {
    return this.pedidos.crear(datos);
  }

  @MessagePattern(PATRONES_COMERCIALIZACION.cambiarEstado)
  cambiarEstado(@Payload() datos: CambioEstadoPedido) {
    return this.pedidos.cambiarEstado(datos);
  }
}
