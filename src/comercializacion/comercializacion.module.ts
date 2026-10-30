import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { conexionBaseDatos } from '../common/base-datos';
import { ClientesService } from './clientes.service';
import { ComercializacionController } from './comercializacion.controller';
import { PedidosService } from './pedidos.service';
import { VentasService } from './ventas.service';

/** Microservicio de comercialización (Sprint 4): ventas de pulpa (y, fuera del menú, clientes y pedidos). */
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), conexionBaseDatos()],
  controllers: [ComercializacionController],
  providers: [ClientesService, PedidosService, VentasService],
})
export class ComercializacionModule {}
