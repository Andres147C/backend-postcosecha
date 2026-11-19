import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { conexionBaseDatos } from '../common/base-datos';
import { TrazabilidadController } from './trazabilidad.controller';
import { ManejoService } from './manejo.service';
import { ReportesService } from './reportes.service';
import { TrazabilidadService } from './trazabilidad.service';

/** Microservicio de trazabilidad: códigos QR de los lotes de producto (Sprint 4) y reportes (Sprint 5). */
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), conexionBaseDatos()],
  controllers: [TrazabilidadController],
  providers: [TrazabilidadService, ReportesService, ManejoService],
})
export class TrazabilidadModule {}
