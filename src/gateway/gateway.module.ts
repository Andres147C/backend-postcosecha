import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ClientsModule, Transport } from '@nestjs/microservices';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import {
  CLIENTE_COMERCIALIZACION,
  CLIENTE_PROCESAMIENTO,
  CLIENTE_RECEPCION,
  CLIENTE_TRAZABILIDAD,
} from '../common/contrato';
import { PermisosGuard } from './auth/permisos.guard';
import { SesionGuard } from './auth/sesion.guard';
import { ComercializacionController } from './comercializacion.controller';
import { GatewayController } from './gateway.controller';
import { ProcesamientoController } from './procesamiento.controller';
import { PublicoController, ReportesController } from './reportes.controller';

/** API Gateway: HTTP hacia afuera, TCP hacia los microservicios (recepción, procesamiento, comercialización y trazabilidad). */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 200 }]),
    ClientsModule.registerAsync([
      {
        name: CLIENTE_RECEPCION,
        imports: [ConfigModule],
        inject: [ConfigService],
        useFactory: (config: ConfigService) => ({
          transport: Transport.TCP,
          options: {
            host: config.get<string>('RECEPCION_HOST') ?? '127.0.0.1',
            port: Number(config.get<string>('RECEPCION_PORT') ?? 3009),
          },
        }),
      },
      {
        name: CLIENTE_PROCESAMIENTO,
        imports: [ConfigModule],
        inject: [ConfigService],
        useFactory: (config: ConfigService) => ({
          transport: Transport.TCP,
          options: {
            host: config.get<string>('PROCESAMIENTO_HOST') ?? '127.0.0.1',
            port: Number(config.get<string>('PROCESAMIENTO_PORT') ?? 3010),
          },
        }),
      },
      {
        name: CLIENTE_COMERCIALIZACION,
        imports: [ConfigModule],
        inject: [ConfigService],
        useFactory: (config: ConfigService) => ({
          transport: Transport.TCP,
          options: {
            host: config.get<string>('COMERCIALIZACION_HOST') ?? '127.0.0.1',
            port: Number(config.get<string>('COMERCIALIZACION_PORT') ?? 3011),
          },
        }),
      },
      {
        name: CLIENTE_TRAZABILIDAD,
        imports: [ConfigModule],
        inject: [ConfigService],
        useFactory: (config: ConfigService) => ({
          transport: Transport.TCP,
          options: {
            host: config.get<string>('TRAZABILIDAD_HOST') ?? '127.0.0.1',
            port: Number(config.get<string>('TRAZABILIDAD_PORT') ?? 3012),
          },
        }),
      },
    ]),
  ],
  controllers: [GatewayController, ProcesamientoController, ComercializacionController, ReportesController, PublicoController],
  providers: [SesionGuard, PermisosGuard, { provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class GatewayModule {}
