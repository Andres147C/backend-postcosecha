import { readFileSync } from 'fs';
import { Logger } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';

const logger = new Logger('BaseDatos');

/**
 * SSL hacia la base (DigitalOcean lo exige). DB_SSL=true lo activa; con
 * DB_SSL_CA (ruta al ca-certificate.crt que da DigitalOcean) además se
 * verifica el certificado del servidor, que es lo recomendado.
 */
export function opcionesSsl(config: ConfigService) {
  if (config.get<string>('DB_SSL') !== 'true') return false;
  const rutaCa = config.get<string>('DB_SSL_CA');
  if (rutaCa) return { ca: readFileSync(rutaCa, 'utf8'), rejectUnauthorized: true };
  logger.warn('DB_SSL=true sin DB_SSL_CA: conexión cifrada pero sin verificar el certificado del servidor');
  return { rejectUnauthorized: false };
}

/**
 * Máximo de conexiones del pool (DB_POOL_MAX). La base compartida admite
 * pocas conexiones para los 7 backends: nunca dejar el valor por defecto
 * de TypeORM (10). OJO: postcosecha abre un pool por microservicio
 * (recepción, procesamiento, comercialización y trazabilidad), así que el
 * total del módulo es 4 × DB_POOL_MAX.
 */
export function maxPool(config: ConfigService) {
  const max = Number(config.get<string>('DB_POOL_MAX') ?? 10);
  return Number.isInteger(max) && max > 0 ? max : 10;
}

/**
 * Conexión de un microservicio a la base del grupo. Las tablas las crea
 * sql/postcosecha.sql; aquí no se sincroniza nada.
 */
export const conexionBaseDatos = (entities: Function[] = []) =>
  TypeOrmModule.forRootAsync({
    imports: [ConfigModule],
    inject: [ConfigService],
    useFactory: (config: ConfigService) => ({
      type: 'postgres',
      host: config.get<string>('DB_HOST'),
      port: Number(config.get<string>('DB_PORT') ?? 5432),
      username: config.get<string>('DB_USERNAME'),
      password: config.get<string>('DB_PASSWORD'),
      database: config.get<string>('DB_NAME'),
      ssl: opcionesSsl(config),
      extra: {
        max: maxPool(config),
        // Suelta las conexiones que no se usan, para no acaparar la base.
        idleTimeoutMillis: 10000,
      },
      entities,
      synchronize: false,
    }),
  });
