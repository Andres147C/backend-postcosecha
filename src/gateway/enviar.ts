import { HttpException } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { ErrorRecepcion } from '../common/contrato';

/**
 * Envía un mensaje a un microservicio y traduce su error a una respuesta HTTP
 * (o a 503 si el microservicio no responde).
 */
export async function enviar<T>(cliente: ClientProxy, nombre: string, patron: string, datos: unknown): Promise<T> {
  try {
    return await firstValueFrom(cliente.send<T>(patron, datos).pipe(timeout(10000)));
  } catch (err) {
    const e = err as Partial<ErrorRecepcion>;
    if (typeof e?.statusCode === 'number' && e.message) {
      throw new HttpException(e.message, e.statusCode);
    }
    // Sin conexión (ECONNREFUSED) o sin respuesta a tiempo.
    throw new HttpException(`El servicio de ${nombre} no responde. Intenta de nuevo en un momento.`, 503);
  }
}
