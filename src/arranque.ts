import { Type } from '@nestjs/common';
import { validacionGlobal } from './gateway/validacion';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { GatewayModule } from './gateway/gateway.module';
import { HttpExceptionFilter } from './gateway/http-exception.filter';
import { ErroresRpcFilter } from './common/errores-rpc.filter';
import { ComercializacionModule } from './comercializacion/comercializacion.module';
import { ProcesamientoModule } from './procesamiento/procesamiento.module';
import { RecepcionModule } from './recepcion/recepcion.module';
import { TrazabilidadModule } from './trazabilidad/trazabilidad.module';

/**
 * Normaliza un origen de CORS: quita espacios, comillas, la barra final y
 * cualquier ruta (el navegador envía el origen exacto, sin barra final).
 */
const normalizarOrigen = (valor: string) => {
  const limpio = valor.trim().replace(/^["']|["']$/g, '');
  try {
    return new URL(limpio).origin;
  } catch {
    return limpio;
  }
};

/** Levanta un microservicio TCP que solo escucha mensajes de la API Gateway. */
async function iniciarMicroservicio(modulo: Type<unknown>, nombre: string, host: string, port: number) {
  // Los mensajes TCP no llevan sesión: la API Gateway es la que valida.
  // Si el microservicio escucha fuera de la máquina, cualquiera en la red
  // podría saltarse la Gateway.
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
    // eslint-disable-next-line no-console
    console.warn(
      `⚠️  El microservicio de ${nombre} escucha en ${host}: ciérralo con el firewall o una red privada; solo la API Gateway debe llegar a él.`,
    );
  }
  const app = await NestFactory.createMicroservice<MicroserviceOptions>(modulo, {
    transport: Transport.TCP,
    // Solo en la máquina local: nadie de afuera habla directo con el microservicio.
    options: { host, port },
  });
  app.useGlobalFilters(new ErroresRpcFilter());
  await app.listen();
  // eslint-disable-next-line no-console
  console.log(`🍈 microservicio de ${nombre} escuchando por TCP en el puerto ${port}`);
}

/** Microservicio de recepción (Sprint 2): recepciones, solicitudes y entregas de fruta. */
export const iniciarRecepcion = () =>
  iniciarMicroservicio(
    RecepcionModule,
    'recepción',
    process.env.RECEPCION_HOST ?? '127.0.0.1',
    Number(process.env.RECEPCION_PORT ?? 3009),
  );

/** Microservicio de procesamiento (Sprint 3): pulpado, productos e inventario. */
export const iniciarProcesamiento = () =>
  iniciarMicroservicio(
    ProcesamientoModule,
    'procesamiento',
    process.env.PROCESAMIENTO_HOST ?? '127.0.0.1',
    Number(process.env.PROCESAMIENTO_PORT ?? 3010),
  );

/** Microservicio de comercialización (Sprint 4): clientes, pedidos y estado de las ventas. */
export const iniciarComercializacion = () =>
  iniciarMicroservicio(
    ComercializacionModule,
    'comercialización',
    process.env.COMERCIALIZACION_HOST ?? '127.0.0.1',
    Number(process.env.COMERCIALIZACION_PORT ?? 3011),
  );

/** Microservicio de trazabilidad (Sprint 4): códigos QR de los lotes de producto. */
export const iniciarTrazabilidad = () =>
  iniciarMicroservicio(
    TrazabilidadModule,
    'trazabilidad',
    process.env.TRAZABILIDAD_HOST ?? '127.0.0.1',
    Number(process.env.TRAZABILIDAD_PORT ?? 3012),
  );

/** API Gateway: HTTP para frontend-postcosecha (y apps), valida la sesión con backend-login. */
export async function iniciarGateway() {
  const app = await NestFactory.create<NestExpressApplication>(GatewayModule);

  // Solo si el backend está detrás de un proxy (ej. Nginx); si no, un cliente
  // podría falsear X-Forwarded-For y saltarse el límite de peticiones.
  if (process.env.TRUST_PROXY === 'true') app.set('trust proxy', 1);
  app.use(helmet());

  const origenes = [
    process.env.FRONTEND_POSTCOSECHA_URL ?? 'http://localhost:3007',
    process.env.FRONTEND_LOGIN_URL ?? 'http://localhost:3000',
    // Orígenes adicionales separados por coma; por ejemplo, la IP de la PC en la red
    // local para abrir desde un celular la página pública del QR.
    ...(process.env.CORS_ORIGENES_EXTRA ?? '').split(',').filter((o) => o.trim()),
  ].map(normalizarOrigen);
  app.enableCors({
    origin: origenes,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    credentials: true,
    // El frontend lee el nombre del PDF de los reportes.
    exposedHeaders: ['Content-Disposition'],
  });

  app.useGlobalFilters(new HttpExceptionFilter());
  app.useGlobalPipes(validacionGlobal());

  const port = Number(process.env.PORT ?? 3008);
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`🚪 API Gateway de postcosecha en el puerto ${port} (CORS: ${origenes.join(', ')})`);
}
