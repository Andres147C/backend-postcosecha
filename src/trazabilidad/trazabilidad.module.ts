import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { conexionBaseDatos } from '../common/base-datos';
import { TrazabilidadController } from './trazabilidad.controller';
import { TrazabilidadService } from './trazabilidad.service';

/** Microservicio de trazabilidad (Sprint 4): códigos QR de los lotes de producto. */
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), conexionBaseDatos()],
  controllers: [TrazabilidadController],
  providers: [TrazabilidadService],
})
export class TrazabilidadModule {}
