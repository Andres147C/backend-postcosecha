import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { DatosProceso, ErrorRecepcion, LineaProducto } from '../common/contrato';

const error = (statusCode: number, message: string) =>
  new RpcException({ statusCode, message } satisfies ErrorRecepcion);

const HOY = `(now() AT TIME ZONE 'America/Guayaquil')::date`;
const kg = (n: number) => `${Number(n).toLocaleString('es-EC', { maximumFractionDigits: 2 })} kg`;

/**
 * HU03: procesamiento (pulpado) de la fruta entregada a Alimentos. El
 * rendimiento lo calcula la base (pulpa ÷ materia prima × 100) y la pulpa
 * envasada entra al inventario como una ENTRADA con el proceso de origen.
 */
@Injectable()
export class ProcesamientoService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  /** Pedidos entregados con fruta que todavía no se ha procesado (materia prima disponible). */
  origenes() {
    return this.db.query(
      `SELECT s.id AS solicitud_id, s.motivo, s.fecha_requerida::text AS fecha_requerida,
              TRIM(CONCAT(u.nombres, ' ', u.apellidos)) AS solicitante,
              v.kg_recibidos::float AS kg_recibidos, v.kg_procesados::float AS kg_procesados,
              v.kg_por_procesar::float AS kg_por_procesar,
              (SELECT MIN(e.fecha_entrega)::text FROM entregas_fruta e
                WHERE e.solicitud_id = s.id AND e.estado_recepcion = 'RECIBIDA') AS primera_entrega,
              (SELECT STRING_AGG(DISTINCT l.codigo_lote, ', ')
                 FROM entregas_fruta e
                 JOIN entrega_recepciones er ON er.entrega_id = e.id
                 JOIN recepciones rc ON rc.id = er.recepcion_id
                 JOIN lotes l ON l.id = rc.lote_id
                WHERE e.solicitud_id = s.id AND e.estado_recepcion = 'RECIBIDA') AS lotes
         FROM v_fruta_por_procesar v
         JOIN solicitudes_fruta s ON s.id = v.solicitud_id
         JOIN usuarios u ON u.id = s.solicitante_id
        WHERE v.kg_por_procesar > 0
        ORDER BY primera_entrega, s.id`,
    );
  }

  async crear(datos: DatosProceso) {
    if (!(datos.materia_prima_kg > 0)) throw error(400, 'La materia prima debe ser mayor que 0');
    if (!(datos.pulpa_kg > 0)) throw error(400, 'La pulpa obtenida debe ser mayor que 0');
    if (datos.pulpa_kg > datos.materia_prima_kg) {
      throw error(400, 'La pulpa obtenida no puede ser mayor que la materia prima ingresada');
    }
    const envasado = datos.envasado ?? [];
    validarLineas(envasado);

    return this.db.transaction(async (tx) => {
      // Bloquea el pedido: dos procesos simultáneos no usan la misma fruta.
      const [pedido] = await tx.query(
        `SELECT s.id, (SELECT MIN(e.fecha_entrega)::text FROM entregas_fruta e
                        WHERE e.solicitud_id = s.id AND e.estado_recepcion = 'RECIBIDA') AS primera_entrega
           FROM solicitudes_fruta s WHERE s.id = $1 FOR UPDATE`,
        [datos.solicitud_id],
      );
      if (!pedido) throw error(404, 'El pedido de fruta no existe');
      const [fruta] = await tx.query(
        `SELECT kg_por_procesar::float AS kg_por_procesar FROM v_fruta_por_procesar WHERE solicitud_id = $1`,
        [datos.solicitud_id],
      );
      const disponible = fruta?.kg_por_procesar ?? 0;
      if (disponible <= 0) throw error(409, 'Este pedido no tiene fruta recibida pendiente de procesar');
      if (datos.materia_prima_kg > disponible + 1e-9) {
        throw error(400, `La materia prima no puede pasar de la fruta recibida pendiente del pedido (${kg(disponible)})`);
      }

      const [{ hoy }] = await tx.query(`SELECT ${HOY}::text AS hoy`);
      if (datos.fecha_proceso > hoy) throw error(400, 'La fecha del proceso no puede ser posterior a hoy');
      if (pedido.primera_entrega && datos.fecha_proceso < pedido.primera_entrega) {
        throw error(400, 'La fecha del proceso no puede ser anterior a la entrega de la fruta');
      }

      // Envasado: productos activos con peso neto; no se envasa más pulpa de la obtenida.
      const productos = await this.productosDeLineas(tx, envasado);
      const pulpaEnvasada = envasado.reduce((s, l) => s + l.cantidad * Number(productos.get(l.producto_id)!.peso_neto_kg), 0);
      if (pulpaEnvasada > datos.pulpa_kg + 1e-6) {
        throw error(400, `Se envasan ${kg(pulpaEnvasada)} y solo se obtuvieron ${kg(datos.pulpa_kg)} de pulpa`);
      }

      const [proceso] = await tx.query(
        `INSERT INTO procesos_pulpa (solicitud_id, fecha_proceso, materia_prima_kg, pulpa_kg, responsable_id, observacion)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, rendimiento::float AS rendimiento`,
        [datos.solicitud_id, datos.fecha_proceso, datos.materia_prima_kg, datos.pulpa_kg, datos.responsable_id, datos.observacion?.trim() || null],
      );

      if (envasado.length) {
        const [mov] = await tx.query(
          `INSERT INTO movimientos (usuario_id, tipo_movimiento, motivo, proceso_id, observacion)
           VALUES ($1, 'ENTRADA', 'PROCESO', $2, $3) RETURNING id`,
          [datos.responsable_id, proceso.id, `Envasado del proceso #${proceso.id}`],
        );
        for (const l of envasado) {
          const precio = Number(productos.get(l.producto_id)!.precio_unitario ?? 0);
          await tx.query(
            `INSERT INTO detalle_movimientos (movimiento_id, producto_id, cantidad, precio_unitario, subtotal) VALUES ($1, $2, $3, $4, $5)`,
            [mov.id, l.producto_id, l.cantidad, precio, Math.round(precio * l.cantidad * 100) / 100],
          );
          await tx.query(`UPDATE productos SET stock_actual = stock_actual + $2 WHERE id = $1`, [l.producto_id, l.cantidad]);
        }
      }
      return { id: proceso.id, rendimiento: proceso.rendimiento, pulpa_envasada_kg: Math.round(pulpaEnvasada * 1000) / 1000 };
    });
  }

  /** Procesos con su rendimiento, el pedido de origen y lo que se envasó. */
  procesos(filtros: { desde?: string; hasta?: string }) {
    const condiciones: string[] = [];
    const valores: unknown[] = [];
    if (filtros.desde) {
      valores.push(filtros.desde);
      condiciones.push(`pp.fecha_proceso >= $${valores.length}`);
    }
    if (filtros.hasta) {
      valores.push(filtros.hasta);
      condiciones.push(`pp.fecha_proceso <= $${valores.length}`);
    }
    const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';
    return this.db.query(
      `SELECT pp.id, pp.fecha_proceso::text AS fecha_proceso,
              pp.materia_prima_kg::float AS materia_prima_kg, pp.pulpa_kg::float AS pulpa_kg,
              (pp.materia_prima_kg - pp.pulpa_kg)::float AS residuo_kg,
              pp.rendimiento::float AS rendimiento, pp.observacion,
              pp.solicitud_id, s.motivo,
              TRIM(CONCAT(u.nombres, ' ', u.apellidos)) AS responsable,
              COALESCE((
                SELECT json_agg(json_build_object('producto', p.nombre_producto, 'cantidad', d.cantidad::int) ORDER BY p.nombre_producto)
                  FROM movimientos m
                  JOIN detalle_movimientos d ON d.movimiento_id = m.id
                  JOIN productos p ON p.id = d.producto_id
                 WHERE m.proceso_id = pp.id), '[]') AS envasado
         FROM procesos_pulpa pp
         JOIN solicitudes_fruta s ON s.id = pp.solicitud_id
         JOIN usuarios u ON u.id = pp.responsable_id
         ${where}
        ORDER BY pp.fecha_proceso DESC, pp.id DESC`,
      valores,
    );
  }

  /** Productos de las líneas, bloqueados, activos y con peso neto. */
  private async productosDeLineas(tx: EntityManager, lineas: LineaProducto[]) {
    const mapa = new Map<number, { id: number; nombre_producto: string; peso_neto_kg: string; precio_unitario: string; estado: string }>();
    if (!lineas.length) return mapa;
    const filas = await tx.query(
      `SELECT id, nombre_producto, peso_neto_kg, precio_unitario, estado::text AS estado
         FROM productos WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE`,
      [lineas.map((l) => l.producto_id)],
    );
    for (const f of filas) mapa.set(f.id, f);
    for (const l of lineas) {
      const p = mapa.get(l.producto_id);
      if (!p) throw error(404, 'Uno de los productos no existe');
      if (p.estado !== 'ACTIVO') throw error(400, `El producto «${p.nombre_producto}» está inactivo`);
      if (!p.peso_neto_kg) throw error(400, `Indica el peso neto del producto «${p.nombre_producto}» en Inventario`);
    }
    return mapa;
  }
}

/** Unidades enteras mayores que 0 y sin productos repetidos. */
export function validarLineas(lineas: LineaProducto[]) {
  const vistos = new Set<number>();
  for (const l of lineas) {
    if (!Number.isInteger(l.cantidad) || l.cantidad <= 0) throw error(400, 'Las cantidades deben ser enteros mayores que 0');
    if (vistos.has(l.producto_id)) throw error(400, 'No repitas un producto en la lista');
    vistos.add(l.producto_id);
  }
}
