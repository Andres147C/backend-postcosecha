import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { conexionBaseDatos } from '../common/base-datos';
import { InventarioService } from './inventario.service';
import { ProcesamientoController } from './procesamiento.controller';
import { ProcesamientoService } from './procesamiento.service';

/** Microservicio de procesamiento (Sprint 3): pulpado, rendimiento, productos e inventario. */
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), conexionBaseDatos()],
  controllers: [ProcesamientoController],
  providers: [ProcesamientoService, InventarioService],
})
export class ProcesamientoModule {}
