import { randomInt } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ErrorRecepcion } from '../common/contrato';
import { ManejoService, type PlantaOrigen } from './manejo.service';

const error = (statusCode: number, message: string) =>
  new RpcException({ statusCode, message } satisfies ErrorRecepcion);

/** Sin 0/O ni 1/I/L para que el código se pueda leer y dictar sin confusión. */
const ALFABETO = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const LARGO_CODIGO = 10;
const nuevoCodigo = () => Array.from({ length: LARGO_CODIGO }, () => ALFABETO[randomInt(ALFABETO.length)]).join('');

/**
 * Origen de la fruta de un proceso: las recepciones (lote, planta, fecha de
 * cosecha, peso y clasificación) de las entregas del pedido que se procesó.
 */
const SQL_ORIGEN = `
  SELECT l.id AS lote_id, pl.id AS planta_id, l.codigo_lote, l.nombre_lote, pl.codigo_planta,
         COALESCE(r.fecha_1, ta.fecha_finalizacion::date, ta.fecha_fin)::text AS fecha_cosecha,
         rc.fecha_recepcion::text AS fecha_recepcion, rc.tamano, rc.calidad,
         SUM(er.kg)::float AS kg
    FROM procesos_pulpa pp
    JOIN entregas_fruta e        ON e.solicitud_id = pp.solicitud_id AND e.estado_recepcion = 'RECIBIDA'
    JOIN entrega_recepciones er  ON er.entrega_id = e.id
    JOIN recepciones rc          ON rc.id = er.recepcion_id
    JOIN lotes l                 ON l.id = rc.lote_id
    LEFT JOIN plantas pl         ON pl.id = rc.planta_id
    JOIN registros r             ON r.id = rc.registro_id
    JOIN tareas ta               ON ta.id = rc.tarea_id
   WHERE pp.id = $1
   GROUP BY rc.id, l.id, pl.id, l.codigo_lote, l.nombre_lote, pl.codigo_planta, r.fecha_1, ta.fecha_finalizacion, ta.fecha_fin
   ORDER BY fecha_cosecha, l.codigo_lote, pl.codigo_planta`;

/**
 * HU05: código QR de cada lote de producto. Un lote es un producto envasado en
 * un proceso; su código es único y lleva a la información de trazabilidad.
 */
@Injectable()
export class TrazabilidadService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly manejo: ManejoService,
  ) {}

  /** Lotes de producto (lo envasado en cada proceso) con su código QR si ya lo tienen. */
  lotes() {
    return this.db.query(
      `SELECT pp.id AS proceso_id, pp.fecha_proceso::text AS fecha_proceso, pp.rendimiento::float AS rendimiento,
              pr.id AS producto_id, pr.nombre_producto AS producto, pr.presentacion, pr.peso_neto_kg::float AS peso_neto_kg,
              SUM(d.cantidad)::int AS unidades,
              q.codigo, q.creado_at AS qr_creado_at,
              (SELECT STRING_AGG(DISTINCT l.codigo_lote, ', ')
                 FROM entregas_fruta e
                 JOIN entrega_recepciones er ON er.entrega_id = e.id
                 JOIN recepciones rc ON rc.id = er.recepcion_id
                 JOIN lotes l ON l.id = rc.lote_id
                WHERE e.solicitud_id = pp.solicitud_id AND e.estado_recepcion = 'RECIBIDA') AS lotes
         FROM movimientos m
         JOIN procesos_pulpa pp      ON pp.id = m.proceso_id
         JOIN detalle_movimientos d  ON d.movimiento_id = m.id
         JOIN productos pr           ON pr.id = d.producto_id
         LEFT JOIN codigos_qr q      ON q.proceso_id = pp.id AND q.producto_id = pr.id
        WHERE m.motivo = 'PROCESO'
        GROUP BY pp.id, pr.id, q.codigo, q.creado_at
        ORDER BY pp.fecha_proceso DESC, pp.id DESC, pr.nombre_producto`,
    );
  }

  /** Genera el código del lote (o devuelve el que ya tiene: uno solo por lote). */
  async generar(m: { proceso_id: number; producto_id: number; usuario_id: number }) {
    const [lote] = await this.db.query(
      `SELECT 1 FROM movimientos mv JOIN detalle_movimientos d ON d.movimiento_id = mv.id
        WHERE mv.motivo = 'PROCESO' AND mv.proceso_id = $1 AND d.producto_id = $2 LIMIT 1`,
      [m.proceso_id, m.producto_id],
    );
    if (!lote) throw error(404, 'Ese producto no se envasó en ese proceso');

    for (let intento = 0; intento < 5; intento++) {
      const [fila] = await this.db.query(
        `INSERT INTO codigos_qr (codigo, proceso_id, producto_id, generado_por) VALUES ($1, $2, $3, $4)
         ON CONFLICT DO NOTHING RETURNING codigo`,
        [nuevoCodigo(), m.proceso_id, m.producto_id, m.usuario_id],
      );
      if (fila) return { codigo: fila.codigo as string, nuevo: true };
      const [existente] = await this.db.query(`SELECT codigo FROM codigos_qr WHERE proceso_id = $1 AND producto_id = $2`, [
        m.proceso_id,
        m.producto_id,
      ]);
      if (existente) return { codigo: existente.codigo as string, nuevo: false };
      // Chocó con el código de otro lote (muy improbable): se intenta con otro.
    }
    throw error(500, 'No se pudo generar un código único; intenta de nuevo');
  }

  /** Información de trazabilidad de un código: producto, proceso y fruta de origen. */
  async consultar(codigo: string) {
    const limpio = String(codigo ?? '').trim().toUpperCase();
    if (!new RegExp(`^[${ALFABETO}]{${LARGO_CODIGO}}$`).test(limpio)) throw error(404, 'El código no existe');
    const [lote] = await this.db.query(
      `SELECT q.codigo, q.creado_at AS generado_at,
              pr.nombre_producto AS producto, pr.presentacion, pr.peso_neto_kg::float AS peso_neto_kg, pr.descripcion,
              pp.id AS proceso_id, pp.fecha_proceso::text AS fecha_proceso, pp.materia_prima_kg::float AS materia_prima_kg,
              pp.pulpa_kg::float AS pulpa_kg, pp.rendimiento::float AS rendimiento,
              (SELECT SUM(d.cantidad)::int FROM movimientos mv JOIN detalle_movimientos d ON d.movimiento_id = mv.id
                WHERE mv.motivo = 'PROCESO' AND mv.proceso_id = pp.id AND d.producto_id = pr.id) AS unidades
         FROM codigos_qr q
         JOIN productos pr      ON pr.id = q.producto_id
         JOIN procesos_pulpa pp ON pp.id = q.proceso_id
        WHERE q.codigo = $1`,
      [limpio],
    );
    if (!lote) throw error(404, 'El código no existe');
    const origen = await this.db.query(SQL_ORIGEN, [lote.proceso_id]);
    return { ...lote, origen };
  }

  /**
   * Sprint 5 (HU05): consulta pública del QR, sin iniciar sesión. Solo
   * devuelve datos del producto y de la fruta; nada de usuarios ni ids internos.
   */
  async publico(codigo: string) {
    const t = await this.consultar(codigo);
    const fechas = t.origen.map((o: { fecha_cosecha: string | null }) => o.fecha_cosecha).filter(Boolean).sort();
    // Manejo del cultivo (sanidad y labores) de las plantas de origen antes de la cosecha.
    const manejo = await this.manejo.deOrigen(t.origen as PlantaOrigen[]);
    return {
      codigo: t.codigo,
      producto: t.producto,
      presentacion: t.presentacion,
      peso_neto_kg: t.peso_neto_kg,
      descripcion: t.descripcion,
      fecha_elaboracion: t.fecha_proceso,
      rendimiento: t.rendimiento,
      cosecha_desde: fechas[0] ?? null,
      cosecha_hasta: fechas[fechas.length - 1] ?? null,
      origen: t.origen.map((o: Record<string, unknown>) => ({
        lote: o.codigo_lote,
        nombre_lote: o.nombre_lote,
        planta: o.codigo_planta,
        fecha_cosecha: o.fecha_cosecha,
        fecha_recepcion: o.fecha_recepcion,
        tamano: o.tamano,
        calidad: o.calidad,
        kg: o.kg,
      })),
      manejo,
    };
  }
}
