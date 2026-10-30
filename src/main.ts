import {
  iniciarComercializacion,
  iniciarGateway,
  iniciarProcesamiento,
  iniciarRecepcion,
  iniciarTrazabilidad,
} from './arranque';

/**
 * Desarrollo: levanta todos los servicios en un solo proceso (yarn start:dev).
 * Siguen siendo independientes y se comunican por TCP; en producción se
 * pueden desplegar por separado con main-recepcion, main-procesamiento,
 * main-comercializacion, main-trazabilidad y main-gateway.
 */
async function bootstrap() {
  await iniciarRecepcion();
  await iniciarProcesamiento();
  await iniciarComercializacion();
  await iniciarTrazabilidad();
  await iniciarGateway();
}
bootstrap();
