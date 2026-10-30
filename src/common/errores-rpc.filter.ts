import { ArgumentsHost, Catch, HttpException, Logger, RpcExceptionFilter } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { Observable, throwError } from 'rxjs';
import { QueryFailedError } from 'typeorm';
import { ErrorRecepcion } from './contrato';

/** Mensaje para el usuario según la restricción de la base que se violó. */
const MENSAJES_RESTRICCION: Record<string, string> = {
  uq_recepciones_registro: 'Esta cosecha ya tiene su recepción registrada',
  chk_recepciones_peso: 'El peso recibido debe ser mayor que 0',
  chk_recepciones_perdidas: 'Las pérdidas no pueden ser mayores que el peso recibido',
  chk_recepciones_tamano: 'Elige un tamaño válido',
  chk_recepciones_calidad: 'Elige una calidad válida',
  chk_procesos_materia: 'La materia prima debe ser mayor que 0',
  chk_procesos_pulpa: 'La pulpa obtenida debe ser mayor que 0 y no mayor que la materia prima',
  chk_productos_stock: 'No hay existencias suficientes del producto',
  chk_productos_peso: 'El peso neto debe ser mayor que 0',
  chk_productos_precio: 'El precio no puede ser negativo',
  uq_productos_nombre: 'Ya existe un producto con ese nombre',
  uq_clientes_identificacion: 'Ya existe un cliente con esa cédula o RUC',
  chk_clientes_identificacion: 'La cédula debe tener 10 dígitos y el RUC 13',
  chk_detalle_pedidos_cantidad: 'La cantidad debe ser mayor que 0',
  chk_detalle_pedidos_precio: 'El precio unitario debe ser mayor que 0',
  uq_detalle_pedidos_producto: 'No repitas un producto en el pedido',
  uq_codigos_qr_lote: 'Este lote ya tiene su código QR',
  uq_detalle_ventas_producto: 'No repitas un producto en la venta',
  chk_detalle_ventas_vendidas: 'Las unidades vendidas no pueden superar las que se sacaron',
  chk_ventas_recaudado: 'Lo recaudado no puede ser negativo',
};

/**
 * Convierte cualquier error del microservicio en { statusCode, message } para
 * que la API Gateway responda con el código HTTP correcto.
 */
@Catch()
export class ErroresRpcFilter implements RpcExceptionFilter {
  private readonly logger = new Logger('Postcosecha');

  catch(exception: unknown, _host: ArgumentsHost): Observable<never> {
    return throwError(() => this.normalizar(exception));
  }

  private normalizar(exception: unknown): ErrorRecepcion {
    if (exception instanceof RpcException) {
      const e = exception.getError();
      return typeof e === 'string' ? { statusCode: 400, message: e } : (e as ErrorRecepcion);
    }
    if (exception instanceof HttpException) {
      return { statusCode: exception.getStatus(), message: exception.message };
    }
    if (exception instanceof QueryFailedError) {
      const { code, constraint } = (exception.driverError ?? {}) as { code?: string; constraint?: string };
      const mensaje = MENSAJES_RESTRICCION[constraint ?? ''];
      if (code === '23505') return { statusCode: 409, message: mensaje ?? 'Ya existe un registro con esos datos' };
      if (code === '23503' || code === '23514') {
        return { statusCode: 400, message: mensaje ?? 'Los datos no cumplen las reglas de la base de datos' };
      }
    }
    this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    return { statusCode: 500, message: 'Ocurrió un error en el servicio de postcosecha' };
  }
}
