import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { DatosMovimiento, DatosProducto, ErrorRecepcion, MOTIVOS_SALIDA } from '../common/contrato';
import { validarLineas } from './procesamiento.service';

const error = (statusCode: number, message: string) =>
  new RpcException({ statusCode, message } satisfies ErrorRecepcion);

/**
 * RF05: productos obtenidos del procesamiento y su inventario (entradas,
 * salidas y existencias). El stock solo cambia con movimientos y nunca
 * queda negativo (lo valida el servicio y lo garantiza la base).
 */
@Injectable()
export class InventarioService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  productos(soloActivos: boolean) {
    return this.db.query(
      `SELECT id, nombre_producto, presentacion, peso_neto_kg::float AS peso_neto_kg,
              precio_unitario::float AS precio_unitario, descripcion, estado::text AS estado, stock_actual,
              (stock_actual * COALESCE(precio_unitario, 0))::float AS valor_inventario,
              (stock_actual * COALESCE(peso_neto_kg, 0))::float AS kg_en_inventario
         FROM productos
        ${soloActivos ? "WHERE estado = 'ACTIVO'" : ''}
        ORDER BY estado, nombre_producto`,
    );
  }

  /** Crea o edita un producto (el stock no se edita aquí: solo con movimientos). */
  async guardarProducto(id: number | undefined, datos: DatosProducto) {
    const nombre = datos.nombre_producto?.trim();
    if (!nombre) throw error(400, 'Indica el nombre del producto');
    if (!(datos.peso_neto_kg > 0)) throw error(400, 'El peso neto debe ser mayor que 0');
    if (datos.precio_unitario < 0) throw error(400, 'El precio no puede ser negativo');
    const valores = [nombre, datos.presentacion?.trim() || null, datos.peso_neto_kg, datos.precio_unitario, datos.descripcion?.trim() || null, datos.estado];

    if (id) {
      const [existe] = await this.db.query(`SELECT 1 FROM productos WHERE id = $1`, [id]);
      if (!existe) throw error(404, 'El producto no existe');
      await this.db.query(
        `UPDATE productos SET nombre_producto = $1, presentacion = $2, peso_neto_kg = $3, precio_unitario = $4,
                descripcion = $5, estado = $6::productos_estado_enum
          WHERE id = $7`,
        [...valores, id],
      );
      return { id };
    }
    const [nuevo] = await this.db.query(
      `INSERT INTO productos (nombre_producto, presentacion, peso_neto_kg, precio_unitario, descripcion, estado, stock_actual)
       VALUES ($1, $2, $3, $4, $5, $6::productos_estado_enum, 0) RETURNING id`,
      valores,
    );
    return { id: nuevo.id };
  }

  /** Historial de movimientos con sus productos (entradas por proceso, salidas y ajustes). */
  movimientos(filtros: { producto_id?: number; tipo?: string; desde?: string; hasta?: string }) {
    const condiciones: string[] = [];
    const valores: unknown[] = [];
    const agregar = (sql: string, v: unknown) => {
      valores.push(v);
      condiciones.push(sql.replace('?', `$${valores.length}`));
    };
    if (filtros.tipo === 'ENTRADA' || filtros.tipo === 'SALIDA') agregar('m.tipo_movimiento::text = ?', filtros.tipo);
    if (filtros.desde) agregar('m.fecha_movimiento::date >= ?', filtros.desde);
    if (filtros.hasta) agregar('m.fecha_movimiento::date <= ?', filtros.hasta);
    if (filtros.producto_id) agregar('EXISTS (SELECT 1 FROM detalle_movimientos dx WHERE dx.movimiento_id = m.id AND dx.producto_id = ?)', filtros.producto_id);
    const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';

    return this.db.query(
      `SELECT m.id, m.tipo_movimiento::text AS tipo, m.motivo, m.proceso_id, m.observacion,
              m.fecha_movimiento,
              TRIM(CONCAT(u.nombres, ' ', u.apellidos)) AS usuario,
              json_agg(json_build_object('producto_id', p.id, 'producto', p.nombre_producto, 'cantidad', d.cantidad::int,
                       'subtotal', d.subtotal::float) ORDER BY p.nombre_producto) AS items
         FROM movimientos m
         JOIN usuarios u ON u.id = m.usuario_id
         JOIN detalle_movimientos d ON d.movimiento_id = m.id
         JOIN productos p ON p.id = d.producto_id
         ${where}
        GROUP BY m.id, u.nombres, u.apellidos
        ORDER BY m.fecha_movimiento DESC, m.id DESC
        LIMIT 300`,
      valores,
    );
  }

  /**
   * Salida manual (merma, uso en práctica, donación o ajuste) o entrada por
   * ajuste. Las entradas por procesamiento las registra el proceso.
   */
  async registrarMovimiento(datos: DatosMovimiento) {
    if (!['ENTRADA', 'SALIDA'].includes(datos.tipo)) throw error(400, 'Tipo de movimiento inválido');
    if (!MOTIVOS_SALIDA.includes(datos.motivo)) throw error(400, 'Elige un motivo válido');
    if (datos.tipo === 'ENTRADA' && datos.motivo !== 'AJUSTE') {
      throw error(400, 'Las entradas manuales solo pueden ser ajustes (las demás vienen del procesamiento)');
    }
    if (!datos.items?.length) throw error(400, 'Agrega al menos un producto');
    validarLineas(datos.items);
    if (datos.motivo === 'AJUSTE' && !datos.observacion?.trim()) throw error(400, 'Explica el motivo del ajuste');

    return this.db.transaction(async (tx) => {
      const productos: { id: number; nombre_producto: string; stock_actual: number; precio_unitario: string }[] = await tx.query(
        `SELECT id, nombre_producto, stock_actual, precio_unitario FROM productos WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE`,
        [datos.items.map((i) => i.producto_id)],
      );
      const mapa = new Map(productos.map((p) => [p.id, p]));
      for (const i of datos.items) {
        const p = mapa.get(i.producto_id);
        if (!p) throw error(404, 'Uno de los productos no existe');
        // Salida de inventario: no permitir existencias negativas.
        if (datos.tipo === 'SALIDA' && i.cantidad > p.stock_actual) {
          throw error(400, `No hay existencias suficientes de «${p.nombre_producto}» (hay ${p.stock_actual})`);
        }
      }

      const [mov] = await tx.query(
        `INSERT INTO movimientos (usuario_id, tipo_movimiento, motivo, observacion) VALUES ($1, $2, $3, $4) RETURNING id`,
        [datos.usuario_id, datos.tipo, datos.motivo, datos.observacion?.trim() || null],
      );
      const signo = datos.tipo === 'ENTRADA' ? 1 : -1;
      for (const i of datos.items) {
        const precio = Number(mapa.get(i.producto_id)!.precio_unitario ?? 0);
        await tx.query(
          `INSERT INTO detalle_movimientos (movimiento_id, producto_id, cantidad, precio_unitario, subtotal) VALUES ($1, $2, $3, $4, $5)`,
          [mov.id, i.producto_id, i.cantidad, precio, Math.round(precio * i.cantidad * 100) / 100],
        );
        await tx.query(`UPDATE productos SET stock_actual = stock_actual + $2 WHERE id = $1`, [i.producto_id, signo * i.cantidad]);
      }
      return { id: mov.id };
    });
  }
}
