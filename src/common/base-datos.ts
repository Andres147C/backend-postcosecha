import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';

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
      entities,
      synchronize: false,
    }),
  });
