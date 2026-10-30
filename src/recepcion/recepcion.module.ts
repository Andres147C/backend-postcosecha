import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { conexionBaseDatos } from '../common/base-datos';
import { Recepcion } from './entities/recepcion.entity';
import { RecepcionController } from './recepcion.controller';
import { RecepcionService } from './recepcion.service';
import { SolicitudesController } from './solicitudes.controller';
import { SolicitudesService } from './solicitudes.service';

/**
 * Microservicio de recepción: la fruta que llega de la cosecha (recepciones),
 * la que pide Alimentos (solicitudes) y la que se entrega.
 */
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), conexionBaseDatos([Recepcion])],
  controllers: [RecepcionController, SolicitudesController],
  providers: [RecepcionService, SolicitudesService],
})
export class RecepcionModule {}
