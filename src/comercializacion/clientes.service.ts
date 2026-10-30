import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { DatosCliente, ErrorRecepcion } from '../common/contrato';
import { identificacionValida } from '../common/identificacion';

const error = (statusCode: number, message: string) =>
  new RpcException({ statusCode, message } satisfies ErrorRecepcion);

/** HU04: clientes (personas o empresas) a quienes se venden los productos. */
@Injectable()
export class ClientesService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  clientes(soloActivos: boolean) {
    return this.db.query(
      `SELECT c.id, c.tipo_identificacion, c.identificacion, c.nombre, c.telefono, c.correo, c.direccion, c.estado,
              c.creado_at,
              COUNT(p.id) FILTER (WHERE p.estado <> 'CANCELADO')::int AS pedidos,
              COALESCE(SUM(p.total) FILTER (WHERE p.estado = 'ENTREGADO'), 0)::float AS comprado
         FROM clientes c
         LEFT JOIN pedidos p ON p.cliente_id = c.id
        ${soloActivos ? "WHERE c.estado = 'ACTIVO'" : ''}
        GROUP BY c.id
        ORDER BY c.estado, c.nombre`,
    );
  }

  /** Crea o edita un cliente: la cédula o el RUC deben ser válidos y no repetirse. */
  async guardar(id: number | undefined, datos: DatosCliente) {
    const identificacion = datos.identificacion?.trim() ?? '';
    if (!identificacionValida(datos.tipo_identificacion, identificacion)) {
      throw error(400, datos.tipo_identificacion === 'RUC' ? 'El RUC no es válido' : 'La cédula no es válida');
    }
    const nombre = datos.nombre?.trim();
    if (!nombre || nombre.length < 3) throw error(400, 'Indica el nombre o la razón social');

    const valores = [
      datos.tipo_identificacion,
      identificacion,
      nombre,
      datos.telefono?.trim() || null,
      datos.correo?.trim().toLowerCase() || null,
      datos.direccion?.trim() || null,
      datos.estado ?? 'ACTIVO',
    ];
    if (id) {
      const [existe] = await this.db.query(`SELECT 1 FROM clientes WHERE id = $1`, [id]);
      if (!existe) throw error(404, 'El cliente no existe');
      await this.db.query(
        `UPDATE clientes SET tipo_identificacion = $1, identificacion = $2, nombre = $3, telefono = $4, correo = $5,
                direccion = $6, estado = $7
          WHERE id = $8`,
        [...valores, id],
      );
      return { id };
    }
    const [nuevo] = await this.db.query(
      `INSERT INTO clientes (tipo_identificacion, identificacion, nombre, telefono, correo, direccion, estado, registrado_por)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [...valores, datos.registrado_por],
    );
    return { id: nuevo.id };
  }
}
