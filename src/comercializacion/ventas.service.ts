import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { DatosFinalizarVenta, DatosVenta, ErrorRecepcion, LineaProducto } from '../common/contrato';

const error = (statusCode: number, message: string) =>
  new RpcException({ statusCode, message } satisfies ErrorRecepcion);

const HOY = `(now() AT TIME ZONE 'America/Guayaquil')::date`;
const dinero = (n: number) => Math.round(n * 100) / 100;

type ProductoBloqueado = { id: number; nombre_producto: string; stock_actual: number; estado: string; precio_unitario: string | null };
type Linea = { producto_id: number; unidades_sacadas: number; precio_unitario: string };

/**
 * HU04 (ajustada): ventas de pulpa que realiza la carrera de Alimentos.
 *
 * - Al registrar la venta, los productos que se sacan del congelador salen
 *   del inventario (SALIDA por VENTA) y la venta queda EN_CURSO.
 * - Mientras está en curso se puede editar; el inventario se ajusta con la
 *   diferencia de unidades.
 * - Al finalizarla se indica lo vendido de cada producto y lo recaudado; lo
 *   que no se vendió vuelve al inventario (ENTRADA por DEVOLUCION).
 * - Si se anula, todo vuelve al inventario.
 */
@Injectable()
export class VentasService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  ventas(filtros: { id?: number; estado?: string; desde?: string; hasta?: string }) {
    const condiciones: string[] = [];
    const valores: unknown[] = [];
    const agregar = (sql: string, v: unknown) => {
      valores.push(v);
      condiciones.push(sql.replace('?', `$${valores.length}`));
    };
    if (filtros.id) agregar('v.id = ?', filtros.id);
    if (filtros.estado) agregar('v.estado = ?', filtros.estado);
    if (filtros.desde) agregar('v.fecha_venta >= ?', filtros.desde);
    if (filtros.hasta) agregar('v.fecha_venta <= ?', filtros.hasta);
    const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';

    return this.db.query(
      `SELECT v.id, v.fecha_venta::text AS fecha_venta, v.lugar, v.observacion, v.estado,
              v.total_esperado::float AS total_esperado, v.total_recaudado::float AS total_recaudado,
              v.motivo_anulacion, v.creado_at, v.finalizado_at,
              TRIM(CONCAT(u.nombres, ' ', u.apellidos)) AS responsable,
              (SELECT json_agg(json_build_object('producto_id', d.producto_id, 'producto', p.nombre_producto,
                       'presentacion', p.presentacion, 'unidades_sacadas', d.unidades_sacadas,
                       'unidades_vendidas', d.unidades_vendidas, 'precio_unitario', d.precio_unitario::float)
                       ORDER BY p.nombre_producto)
                 FROM detalle_ventas d JOIN productos p ON p.id = d.producto_id
                WHERE d.venta_id = v.id) AS items
         FROM ventas v
         JOIN usuarios u ON u.id = v.responsable_id
         ${where}
        ORDER BY (v.estado = 'EN_CURSO') DESC, v.fecha_venta DESC, v.id DESC
        LIMIT 300`,
      valores,
    );
  }

  async venta(id: number) {
    const [venta] = await this.ventas({ id });
    if (!venta) throw error(404, 'La venta no existe');
    return venta;
  }

  /** Registra la venta: los productos salen del congelador (inventario). */
  async crear(datos: DatosVenta) {
    const lugar = datos.lugar?.trim();
    if (!lugar) throw error(400, 'Indica el lugar o evento de la venta');
    validarLineas(datos.items);

    return this.db.transaction(async (tx) => {
      await this.validarFecha(tx, datos.fecha_venta);
      const productos = await this.bloquear(tx, datos.items.map((i) => i.producto_id));
      for (const i of datos.items) {
        const p = productos.get(i.producto_id)!;
        if (p.estado !== 'ACTIVO') throw error(400, `«${p.nombre_producto}» está inactivo`);
        if (!(Number(p.precio_unitario) > 0)) throw error(400, `Define el precio de «${p.nombre_producto}» en Inventario`);
        if (i.cantidad > p.stock_actual) {
          throw error(400, `No hay existencias suficientes de «${p.nombre_producto}» (hay ${p.stock_actual})`);
        }
      }
      const [venta] = await tx.query(
        `INSERT INTO ventas (fecha_venta, lugar, observacion, responsable_id) VALUES ($1, $2, $3, $4) RETURNING id`,
        [datos.fecha_venta, lugar, datos.observacion?.trim() || null, datos.usuario_id],
      );
      for (const i of datos.items) {
        await tx.query(
          `INSERT INTO detalle_ventas (venta_id, producto_id, unidades_sacadas, precio_unitario) VALUES ($1, $2, $3, $4)`,
          [venta.id, i.producto_id, i.cantidad, productos.get(i.producto_id)!.precio_unitario],
        );
      }
      await this.movimiento(tx, venta.id, 'SALIDA', 'VENTA', `Productos sacados para la venta #${venta.id}`, datos.usuario_id,
        datos.items.map((i) => ({ producto_id: i.producto_id, cantidad: i.cantidad, precio: Number(productos.get(i.producto_id)!.precio_unitario) })));
      return { id: venta.id };
    });
  }

  /** Edita una venta en curso; el inventario se ajusta con la diferencia de unidades. */
  async editar(id: number, datos: DatosVenta) {
    const lugar = datos.lugar?.trim();
    if (!lugar) throw error(400, 'Indica el lugar o evento de la venta');
    validarLineas(datos.items);

    return this.db.transaction(async (tx) => {
      await this.enCurso(tx, id);
      await this.validarFecha(tx, datos.fecha_venta);
      const actuales: Linea[] = await tx.query(
        `SELECT producto_id, unidades_sacadas, precio_unitario FROM detalle_ventas WHERE venta_id = $1`,
        [id],
      );
      const antes = new Map(actuales.map((l) => [l.producto_id, l]));
      const ids = [...new Set([...antes.keys(), ...datos.items.map((i) => i.producto_id)])];
      const productos = await this.bloquear(tx, ids);

      const salen: { producto_id: number; cantidad: number; precio: number }[] = [];
      const vuelven: { producto_id: number; cantidad: number; precio: number }[] = [];
      for (const i of datos.items) {
        const p = productos.get(i.producto_id)!;
        const previo = antes.get(i.producto_id);
        const precio = previo ? Number(previo.precio_unitario) : Number(p.precio_unitario);
        const diferencia = i.cantidad - (previo?.unidades_sacadas ?? 0);
        if (!previo) {
          if (p.estado !== 'ACTIVO') throw error(400, `«${p.nombre_producto}» está inactivo`);
          if (!(precio > 0)) throw error(400, `Define el precio de «${p.nombre_producto}» en Inventario`);
        }
        if (diferencia > p.stock_actual) {
          throw error(400, `No hay existencias suficientes de «${p.nombre_producto}» (hay ${p.stock_actual} en el congelador)`);
        }
        if (diferencia > 0) salen.push({ producto_id: i.producto_id, cantidad: diferencia, precio });
        if (diferencia < 0) vuelven.push({ producto_id: i.producto_id, cantidad: -diferencia, precio });
      }
      const quedan = new Set(datos.items.map((i) => i.producto_id));
      for (const l of actuales) {
        if (!quedan.has(l.producto_id)) vuelven.push({ producto_id: l.producto_id, cantidad: l.unidades_sacadas, precio: Number(l.precio_unitario) });
      }

      await tx.query(`UPDATE ventas SET fecha_venta = $2, lugar = $3, observacion = $4 WHERE id = $1`, [
        id, datos.fecha_venta, lugar, datos.observacion?.trim() || null,
      ]);
      await tx.query(`DELETE FROM detalle_ventas WHERE venta_id = $1 AND NOT (producto_id = ANY($2::int[]))`, [id, [...quedan]]);
      for (const i of datos.items) {
        const precio = antes.get(i.producto_id)?.precio_unitario ?? productos.get(i.producto_id)!.precio_unitario;
        await tx.query(
          `INSERT INTO detalle_ventas (venta_id, producto_id, unidades_sacadas, precio_unitario) VALUES ($1, $2, $3, $4)
           ON CONFLICT (venta_id, producto_id) DO UPDATE SET unidades_sacadas = EXCLUDED.unidades_sacadas`,
          [id, i.producto_id, i.cantidad, precio],
        );
      }
      if (salen.length) await this.movimiento(tx, id, 'SALIDA', 'VENTA', `Más productos sacados para la venta #${id}`, datos.usuario_id, salen);
      if (vuelven.length) await this.movimiento(tx, id, 'ENTRADA', 'DEVOLUCION', `Productos devueltos al editar la venta #${id}`, datos.usuario_id, vuelven);
      return { id };
    });
  }

  /** Finaliza la venta: unidades vendidas, lo recaudado y devolución de lo no vendido. */
  async finalizar(datos: DatosFinalizarVenta) {
    if (!(datos.total_recaudado >= 0)) throw error(400, 'Lo recaudado no puede ser negativo');
    return this.db.transaction(async (tx) => {
      await this.enCurso(tx, datos.id);
      const lineas: Linea[] = await tx.query(
        `SELECT producto_id, unidades_sacadas, precio_unitario FROM detalle_ventas WHERE venta_id = $1`,
        [datos.id],
      );
      const vendidas = new Map(datos.items.map((i) => [i.producto_id, i.vendidas]));
      // INC-04: un producto repetido no puede pasar (antes prevalecía el último valor).
      if (vendidas.size !== datos.items.length) throw error(400, 'No repitas un producto al finalizar la venta');
      if (lineas.some((l) => !vendidas.has(l.producto_id)) || vendidas.size !== lineas.length) {
        throw error(400, 'Indica las unidades vendidas de cada producto de la venta');
      }
      const nombres = await this.bloquear(tx, lineas.map((l) => l.producto_id));
      let esperado = 0;
      const vuelven: { producto_id: number; cantidad: number; precio: number }[] = [];
      for (const l of lineas) {
        const v = vendidas.get(l.producto_id)!;
        if (!Number.isInteger(v) || v < 0) throw error(400, 'Las unidades vendidas deben ser enteros de 0 en adelante');
        if (v > l.unidades_sacadas) {
          throw error(400, `De «${nombres.get(l.producto_id)!.nombre_producto}» se sacaron ${l.unidades_sacadas}; no se pueden vender ${v}`);
        }
        esperado += v * Number(l.precio_unitario);
        if (v < l.unidades_sacadas) vuelven.push({ producto_id: l.producto_id, cantidad: l.unidades_sacadas - v, precio: Number(l.precio_unitario) });
        await tx.query(`UPDATE detalle_ventas SET unidades_vendidas = $3 WHERE venta_id = $1 AND producto_id = $2`, [datos.id, l.producto_id, v]);
      }
      // INC-02: si lo recaudado se aleja más del 20 % de lo esperado, hay que justificarlo.
      const nota = datos.observacion?.trim();
      if (fueraDeRango(esperado, datos.total_recaudado) && !(nota && nota.length >= 5)) {
        throw error(
          400,
          `Lo recaudado ($${dinero(datos.total_recaudado).toFixed(2)}) difiere en más del 20 % de lo esperado ($${dinero(esperado).toFixed(2)}); explica la diferencia en la observación`,
        );
      }
      if (vuelven.length) {
        await this.movimiento(tx, datos.id, 'ENTRADA', 'DEVOLUCION', `Productos no vendidos de la venta #${datos.id}`, datos.usuario_id, vuelven);
      }
      await tx.query(
        `UPDATE ventas SET estado = 'FINALIZADA', total_esperado = $2, total_recaudado = $3, finalizado_por = $4, finalizado_at = now(),
                observacion = CASE WHEN $5::text IS NULL THEN observacion ELSE CONCAT_WS(E'\\n', observacion, $5::text) END
          WHERE id = $1`,
        [datos.id, dinero(esperado), dinero(datos.total_recaudado), datos.usuario_id, nota || null],
      );
      return { id: datos.id, total_esperado: dinero(esperado), total_recaudado: dinero(datos.total_recaudado) };
    });
  }

  /** Anula una venta en curso: todos los productos vuelven al congelador. */
  async anular(m: { id: number; motivo: string; usuario_id: number }) {
    const motivo = m.motivo?.trim();
    if (!motivo) throw error(400, 'Indica el motivo de la anulación');
    return this.db.transaction(async (tx) => {
      await this.enCurso(tx, m.id);
      const lineas: Linea[] = await tx.query(
        `SELECT producto_id, unidades_sacadas, precio_unitario FROM detalle_ventas WHERE venta_id = $1`,
        [m.id],
      );
      await this.bloquear(tx, lineas.map((l) => l.producto_id));
      await this.movimiento(tx, m.id, 'ENTRADA', 'DEVOLUCION', `Venta #${m.id} anulada`, m.usuario_id,
        lineas.map((l) => ({ producto_id: l.producto_id, cantidad: l.unidades_sacadas, precio: Number(l.precio_unitario) })));
      await tx.query(
        `UPDATE ventas SET estado = 'ANULADA', motivo_anulacion = $2, finalizado_por = $3, finalizado_at = now() WHERE id = $1`,
        [m.id, motivo, m.usuario_id],
      );
      return { id: m.id };
    });
  }

  private async enCurso(tx: EntityManager, id: number) {
    const [venta] = await tx.query(`SELECT estado FROM ventas WHERE id = $1 FOR UPDATE`, [id]);
    if (!venta) throw error(404, 'La venta no existe');
    if (venta.estado !== 'EN_CURSO') throw error(409, 'La venta ya fue finalizada o anulada; no se puede modificar');
  }

  private async validarFecha(tx: EntityManager, fecha: string) {
    const [{ hoy, minimo }] = await tx.query(
      `SELECT ${HOY}::text AS hoy, (${HOY} - INTERVAL '1 year')::date::text AS minimo`,
    );
    if (fecha > hoy) throw error(400, 'La fecha de la venta no puede ser posterior a hoy');
    // INC-03: una venta de hace más de un año es casi seguro un error de digitación.
    if (minimo && fecha < minimo) throw error(400, `La fecha de la venta no puede ser anterior a ${minimo}`);
  }

  /** Bloquea los productos (FOR UPDATE) para que dos ventas no saquen la misma existencia. */
  private async bloquear(tx: EntityManager, ids: number[]) {
    const filas: ProductoBloqueado[] = await tx.query(
      `SELECT id, nombre_producto, stock_actual, estado::text AS estado, precio_unitario FROM productos
        WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE`,
      [ids],
    );
    const mapa = new Map(filas.map((p) => [p.id, p]));
    if (ids.some((id) => !mapa.has(id))) throw error(404, 'Uno de los productos no existe');
    return mapa;
  }

  private async movimiento(
    tx: EntityManager,
    ventaId: number,
    tipo: 'ENTRADA' | 'SALIDA',
    motivo: 'VENTA' | 'DEVOLUCION',
    observacion: string,
    usuarioId: number,
    items: { producto_id: number; cantidad: number; precio: number }[],
  ) {
    const [mov] = await tx.query(
      `INSERT INTO movimientos (usuario_id, tipo_movimiento, motivo, observacion, venta_id) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [usuarioId, tipo, motivo, observacion, ventaId],
    );
    const signo = tipo === 'ENTRADA' ? 1 : -1;
    for (const i of items) {
      await tx.query(
        `INSERT INTO detalle_movimientos (movimiento_id, producto_id, cantidad, precio_unitario, subtotal) VALUES ($1, $2, $3, $4, $5)`,
        [mov.id, i.producto_id, i.cantidad, i.precio, dinero(i.precio * i.cantidad)],
      );
      await tx.query(`UPDATE productos SET stock_actual = stock_actual + $2 WHERE id = $1`, [i.producto_id, signo * i.cantidad]);
    }
  }
}

/** Margen permitido entre lo recaudado y lo esperado sin dar una explicación. */
export const MARGEN_RECAUDADO = 0.2;

/** true si lo recaudado se aleja de lo esperado más que el margen (o hay recaudado sin nada esperado). */
export function fueraDeRango(esperado: number, recaudado: number) {
  if (esperado <= 0) return recaudado > 0;
  return Math.abs(recaudado - esperado) > esperado * MARGEN_RECAUDADO;
}

/** Unidades enteras mayores que 0 y sin productos repetidos. */
function validarLineas(items: LineaProducto[]) {
  if (!items?.length) throw error(400, 'Agrega al menos un producto');
  const vistos = new Set<number>();
  for (const l of items) {
    if (!Number.isInteger(l.cantidad) || l.cantidad <= 0) throw error(400, 'Las unidades deben ser enteros mayores que 0');
    if (vistos.has(l.producto_id)) throw error(400, 'No repitas un producto en la venta');
    vistos.add(l.producto_id);
  }
}
