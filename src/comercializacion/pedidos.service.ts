import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { CambioEstadoPedido, DatosPedido, ErrorRecepcion, EstadoPedido } from '../common/contrato';

const error = (statusCode: number, message: string) =>
  new RpcException({ statusCode, message } satisfies ErrorRecepcion);

const HOY = `(now() AT TIME ZONE 'America/Guayaquil')::date`;
const dinero = (n: number) => Math.round(n * 100) / 100;

/**
 * Transiciones permitidas del pedido (diagrama de estados):
 * PENDIENTE → CONFIRMADO → ENTREGADO, y PENDIENTE o CONFIRMADO → CANCELADO.
 */
export const TRANSICIONES: Record<EstadoPedido, EstadoPedido[]> = {
  PENDIENTE: ['CONFIRMADO', 'CANCELADO'],
  CONFIRMADO: ['ENTREGADO', 'CANCELADO'],
  ENTREGADO: [],
  CANCELADO: [],
};

type ProductoBloqueado = { id: number; nombre_producto: string; stock_actual: number; estado: string };

/**
 * HU04: pedidos de los clientes y estado de la venta. Al confirmar un pedido
 * se descuentan los productos del inventario (SALIDA por VENTA); si se
 * cancela uno ya confirmado, los productos vuelven (ENTRADA por DEVOLUCION).
 */
@Injectable()
export class PedidosService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  pedidos(filtros: { estado?: string; cliente_id?: number; desde?: string; hasta?: string }) {
    const condiciones: string[] = [];
    const valores: unknown[] = [];
    const agregar = (sql: string, v: unknown) => {
      valores.push(v);
      condiciones.push(sql.replace('?', `$${valores.length}`));
    };
    if (filtros.estado) agregar('p.estado = ?', filtros.estado);
    if (filtros.cliente_id) agregar('p.cliente_id = ?', filtros.cliente_id);
    if (filtros.desde) agregar('p.fecha_pedido >= ?', filtros.desde);
    if (filtros.hasta) agregar('p.fecha_pedido <= ?', filtros.hasta);
    const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';

    return this.db.query(
      `SELECT p.id, p.fecha_pedido::text AS fecha_pedido, p.estado, p.total::float AS total, p.observacion,
              p.motivo_cancelacion, p.creado_at, p.actualizado_at,
              c.id AS cliente_id, c.nombre AS cliente, c.identificacion,
              TRIM(CONCAT(u.nombres, ' ', u.apellidos)) AS registrado_por,
              (SELECT json_agg(json_build_object('producto_id', d.producto_id, 'producto', pr.nombre_producto,
                       'cantidad', d.cantidad, 'precio_unitario', d.precio_unitario::float, 'subtotal', d.subtotal::float)
                       ORDER BY pr.nombre_producto)
                 FROM detalle_pedidos d JOIN productos pr ON pr.id = d.producto_id
                WHERE d.pedido_id = p.id) AS items
         FROM pedidos p
         JOIN clientes c ON c.id = p.cliente_id
         JOIN usuarios u ON u.id = p.registrado_por
         ${where}
        ORDER BY p.fecha_pedido DESC, p.id DESC
        LIMIT 300`,
      valores,
    );
  }

  /** Detalle del pedido con su historial de estados. */
  async pedido(id: number) {
    const [pedido] = await this.db.query(
      `SELECT p.id, p.fecha_pedido::text AS fecha_pedido, p.estado, p.total::float AS total, p.observacion,
              p.motivo_cancelacion, p.movimiento_id, p.creado_at,
              json_build_object('id', c.id, 'nombre', c.nombre, 'tipo_identificacion', c.tipo_identificacion,
                'identificacion', c.identificacion, 'telefono', c.telefono, 'correo', c.correo, 'direccion', c.direccion) AS cliente
         FROM pedidos p JOIN clientes c ON c.id = p.cliente_id
        WHERE p.id = $1`,
      [id],
    );
    if (!pedido) throw error(404, 'El pedido no existe');
    const items = await this.db.query(
      `SELECT d.producto_id, pr.nombre_producto AS producto, pr.presentacion, d.cantidad,
              d.precio_unitario::float AS precio_unitario, d.subtotal::float AS subtotal
         FROM detalle_pedidos d JOIN productos pr ON pr.id = d.producto_id
        WHERE d.pedido_id = $1 ORDER BY pr.nombre_producto`,
      [id],
    );
    const historial = await this.db.query(
      `SELECT e.estado, e.observacion, e.creado_at, TRIM(CONCAT(u.nombres, ' ', u.apellidos)) AS usuario
         FROM pedido_estados e JOIN usuarios u ON u.id = e.usuario_id
        WHERE e.pedido_id = $1 ORDER BY e.creado_at, e.id`,
      [id],
    );
    return { ...pedido, items, historial };
  }

  /** Registra el pedido de un cliente: calcula el total y lo deja PENDIENTE. */
  async crear(datos: DatosPedido) {
    if (!datos.items?.length) throw error(400, 'Agrega al menos un producto');
    const ids = datos.items.map((i) => i.producto_id);
    if (new Set(ids).size !== ids.length) throw error(400, 'No repitas un producto en el pedido');
    for (const i of datos.items) {
      if (!Number.isInteger(i.cantidad) || i.cantidad <= 0) throw error(400, 'La cantidad debe ser un entero mayor que 0');
      if (!(i.precio_unitario > 0)) throw error(400, 'El precio unitario debe ser mayor que 0');
    }

    return this.db.transaction(async (tx) => {
      const [cliente] = await tx.query(`SELECT estado FROM clientes WHERE id = $1`, [datos.cliente_id]);
      if (!cliente) throw error(404, 'El cliente no existe');
      if (cliente.estado !== 'ACTIVO') throw error(400, 'El cliente está inactivo');
      const [{ hoy }] = await tx.query(`SELECT ${HOY}::text AS hoy`);
      if (datos.fecha_pedido > hoy) throw error(400, 'La fecha del pedido no puede ser posterior a hoy');

      const productos = await this.bloquear(tx, ids);
      for (const i of datos.items) {
        const p = productos.get(i.producto_id)!;
        if (p.estado !== 'ACTIVO') throw error(400, `«${p.nombre_producto}» está inactivo`);
        if (i.cantidad > p.stock_actual) {
          throw error(400, `No hay existencias suficientes de «${p.nombre_producto}» (hay ${p.stock_actual})`);
        }
      }

      // Registro de pedido: el total es la suma de cantidad × precio de cada producto.
      const total = dinero(datos.items.reduce((s, i) => s + i.cantidad * i.precio_unitario, 0));
      const [pedido] = await tx.query(
        `INSERT INTO pedidos (cliente_id, fecha_pedido, total, observacion, registrado_por)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [datos.cliente_id, datos.fecha_pedido, total, datos.observacion?.trim() || null, datos.registrado_por],
      );
      for (const i of datos.items) {
        await tx.query(
          `INSERT INTO detalle_pedidos (pedido_id, producto_id, cantidad, precio_unitario) VALUES ($1, $2, $3, $4)`,
          [pedido.id, i.producto_id, i.cantidad, i.precio_unitario],
        );
      }
      await this.historial(tx, pedido.id, 'PENDIENTE', datos.registrado_por, null);
      return { id: pedido.id, total };
    });
  }

  /** Cambia el estado siguiendo el diagrama y refleja la venta en el inventario. */
  async cambiarEstado({ id, estado, observacion, usuario_id }: CambioEstadoPedido) {
    return this.db.transaction(async (tx) => {
      const [pedido] = await tx.query(`SELECT id, estado, movimiento_id FROM pedidos WHERE id = $1 FOR UPDATE`, [id]);
      if (!pedido) throw error(404, 'El pedido no existe');
      const actual = pedido.estado as EstadoPedido;
      if (!TRANSICIONES[actual]?.includes(estado)) {
        throw error(400, `Un pedido ${actual.toLowerCase()} no puede pasar a ${estado.toLowerCase()}`);
      }
      const nota = observacion?.trim() || null;
      if (estado === 'CANCELADO' && !nota) throw error(400, 'Indica el motivo de la cancelación');

      const items: { producto_id: number; cantidad: number; precio_unitario: string }[] = await tx.query(
        `SELECT producto_id, cantidad, precio_unitario FROM detalle_pedidos WHERE pedido_id = $1`,
        [id],
      );
      let movimientoId: number | null = pedido.movimiento_id;

      if (estado === 'CONFIRMADO') {
        // Venta confirmada: se descuentan los productos (sin dejar existencias negativas).
        const productos = await this.bloquear(tx, items.map((i) => i.producto_id));
        for (const i of items) {
          const p = productos.get(i.producto_id)!;
          if (i.cantidad > p.stock_actual) {
            throw error(400, `No hay existencias suficientes de «${p.nombre_producto}» (hay ${p.stock_actual})`);
          }
        }
        movimientoId = await this.movimiento(tx, 'SALIDA', 'VENTA', `Venta del pedido #${id}`, usuario_id, items);
      } else if (estado === 'CANCELADO' && actual === 'CONFIRMADO') {
        // Los productos ya habían salido: vuelven al inventario.
        await this.bloquear(tx, items.map((i) => i.producto_id));
        await this.movimiento(tx, 'ENTRADA', 'DEVOLUCION', `Cancelación del pedido #${id}`, usuario_id, items);
      }

      await tx.query(
        `UPDATE pedidos SET estado = $2::varchar, movimiento_id = $3, actualizado_at = now(),
                motivo_cancelacion = CASE WHEN $2::varchar = 'CANCELADO' THEN $4 ELSE motivo_cancelacion END
          WHERE id = $1`,
        [id, estado, movimientoId, nota],
      );
      await this.historial(tx, id, estado, usuario_id, nota);
      return { id, estado };
    });
  }

  /** Bloquea los productos (FOR UPDATE) para que dos ventas no gasten la misma existencia. */
  private async bloquear(tx: EntityManager, ids: number[]) {
    const filas: ProductoBloqueado[] = await tx.query(
      `SELECT id, nombre_producto, stock_actual, estado::text AS estado FROM productos
        WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE`,
      [ids],
    );
    const mapa = new Map(filas.map((p) => [p.id, p]));
    if (ids.some((id) => !mapa.has(id))) throw error(404, 'Uno de los productos no existe');
    return mapa;
  }

  private async movimiento(
    tx: EntityManager,
    tipo: 'ENTRADA' | 'SALIDA',
    motivo: 'VENTA' | 'DEVOLUCION',
    observacion: string,
    usuarioId: number,
    items: { producto_id: number; cantidad: number; precio_unitario: string }[],
  ) {
    const [mov] = await tx.query(
      `INSERT INTO movimientos (usuario_id, tipo_movimiento, motivo, observacion) VALUES ($1, $2, $3, $4) RETURNING id`,
      [usuarioId, tipo, motivo, observacion],
    );
    const signo = tipo === 'ENTRADA' ? 1 : -1;
    for (const i of items) {
      const precio = Number(i.precio_unitario);
      await tx.query(
        `INSERT INTO detalle_movimientos (movimiento_id, producto_id, cantidad, precio_unitario, subtotal) VALUES ($1, $2, $3, $4, $5)`,
        [mov.id, i.producto_id, i.cantidad, precio, dinero(precio * i.cantidad)],
      );
      await tx.query(`UPDATE productos SET stock_actual = stock_actual + $2 WHERE id = $1`, [i.producto_id, signo * i.cantidad]);
    }
    return mov.id as number;
  }

  private historial(tx: EntityManager, pedidoId: number, estado: EstadoPedido, usuarioId: number, observacion: string | null) {
    return tx.query(`INSERT INTO pedido_estados (pedido_id, estado, usuario_id, observacion) VALUES ($1, $2, $3, $4)`, [
      pedidoId,
      estado,
      usuarioId,
      observacion,
    ]);
  }
}
