import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import { Response } from 'express';

/** Respuesta de error con el mismo formato que los demás backends del grupo. */
@Catch(HttpException)
export class HttpExceptionFilter implements ExceptionFilter {
  catch(exception: HttpException, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    const status = exception.getStatus();
    const cuerpo = exception.getResponse();
    const message =
      typeof cuerpo === 'string'
        ? cuerpo
        : ((cuerpo as { message?: string | string[] }).message ?? exception.message);

    response.status(status).json({
      success: false,
      statusCode: status,
      message,
      timestamp: new Date().toISOString(),
    });
  }
}
