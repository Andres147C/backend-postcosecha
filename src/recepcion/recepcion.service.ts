import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  CALIDADES,
  DatosRecepcion,
  ErrorRecepcion,
  FiltrosCosechas,
  FiltrosRecepciones,
  TAMANOS,
} from '../common/contrato';
import { Recepcion } from './entities/recepcion.entity';

const error = (statusCode: number, message: string) =>
  new RpcException({ statusCode, message } satisfies ErrorRecepcion);

/**
 * Cosecha registrada en gestión agronómica: un registro (por planta) de una
 * tarea de tipo «Cosecha». Solo se LEEN esas tablas; no se modifican.
 */
const SQL_COSECHAS = `
  SELECT r.id                                   AS registro_id,
         ta.id                                  AS tarea_id,
         ta.lote_id,
         l.codigo_lote,
         l.nombre_lote,
         p.id                                   AS planta_id,
         p.codigo_planta,
         COALESCE(r.fecha_1, ta.fecha_finalizacion::date, ta.fecha_fin)::text AS fecha_cosecha,
         r.entero_1                             AS frutos,
         r.decimal_1::float                     AS peso_cosechado,
         r.entero_2                             AS frutos_descartados,
         r.texto_1                              AS madurez,
         r.texto_2                              AS calidad_cosecha,
         r.estado::text                         AS estado_registro,
         NULLIF(TRIM(CONCAT(u.nombres, ' ', u.apellidos)), '') AS cosechado_por,
         rc.id                                  AS recepcion_id
    FROM registros r
    JOIN tareas ta      ON ta.id = r.tarea_id
    JOIN tipos_tarea tt ON tt.id = ta.tipo_tarea_id
    JOIN lotes l        ON l.id = ta.lote_id
    LEFT JOIN plantas p ON p.id = COALESCE(r.planta_id, ta.planta_id)
    LEFT JOIN usuarios u ON u.id = COALESCE(r.usuario_id, ta.usuario_id)
    LEFT JOIN recepciones rc ON rc.registro_id = r.id
   WHERE LOWER(TRIM(tt.nombre_tarea)) = 'cosecha'
     AND ta.estado = 'FINALIZADA'
     AND r.estado <> 'ANULADO'`;

/** Kilos con coma decimal, como se muestran en el sistema (51,6 kg). */
const kg = (n: number) => `${n.toLocaleString('es-EC', { maximumFractionDigits: 2 })} kg`;

/** Fecha de hoy en Ecuador (la del servidor de base puede estar en otra zona). */
const HOY = `(now() AT TIME ZONE 'America/Guayaquil')::date`;

@Injectable()
export class RecepcionService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  /** Lotes y plantas para los filtros, y las categorías de la recepción. */
  async catalogos() {
    const [lotes, plantas] = await Promise.all([
      this.db.query(
        `SELECT id, codigo_lote, nombre_lote FROM lotes ORDER BY codigo_lote`,
      ),
      this.db.query(
        `SELECT id, lote_id, codigo_planta FROM plantas ORDER BY lote_id, codigo_planta`,
      ),
    ]);
    return { lotes, plantas, tamanos: TAMANOS, calidades: CALIDADES };
  }

  /** HU02: cosechas finalizadas en gestión agronómica (con su recepción, si ya la tienen). */
  async cosechas(filtros: FiltrosCosechas) {
    const condiciones: string[] = [];
    const valores: unknown[] = [];
    const agregar = (sql: string, valor: unknown) => {
      valores.push(valor);
      condiciones.push(sql.replace('?', `$${valores.length}`));
    };
    if (filtros.lote_id) agregar('ta.lote_id = ?', filtros.lote_id);
    if (filtros.desde) agregar('COALESCE(r.fecha_1, ta.fecha_finalizacion::date, ta.fecha_fin) >= ?', filtros.desde);
    if (filtros.hasta) agregar('COALESCE(r.fecha_1, ta.fecha_finalizacion::date, ta.fecha_fin) <= ?', filtros.hasta);
    if (filtros.pendientes) condiciones.push('rc.id IS NULL');

    const where = condiciones.map((c) => ` AND ${c}`).join('');
    return this.db.query(
      `${SQL_COSECHAS}${where} ORDER BY fecha_cosecha DESC, l.codigo_lote, p.codigo_planta`,
      valores,
    );
  }

  /** HU01: registra la recepción de una cosecha finalizada. */
  async crear(datos: DatosRecepcion) {
    if (!TAMANOS.includes(datos.tamano)) throw error(400, 'Elige un tamaño válido');
    if (!CALIDADES.includes(datos.calidad)) throw error(400, 'Elige una calidad válida');
    if (!(datos.peso_recibido > 0)) throw error(400, 'El peso recibido debe ser mayor que 0');
    if (datos.perdidas < 0) throw error(400, 'Las pérdidas no pueden ser negativas');
    if (datos.perdidas > datos.peso_recibido) {
      throw error(400, 'Las pérdidas no pueden ser mayores que el peso recibido');
    }

    return this.db.transaction(async (tx) => {
      // Bloquea la cosecha: dos recepciones simultáneas de la misma no pasan.
      const [cosecha] = await tx.query(
        `${SQL_COSECHAS} AND r.id = $1 FOR UPDATE OF r`,
        [datos.registro_id],
      );
      if (!cosecha) {
        throw error(404, 'La cosecha no existe, no está finalizada o fue anulada');
      }
      if (cosecha.recepcion_id) {
        throw error(409, 'Esta cosecha ya tiene su recepción registrada');
      }
      // INC-01: no se puede recibir más fruta de la que se cosechó en el campo.
      const cosechado = cosecha.peso_cosechado == null ? null : Number(cosecha.peso_cosechado);
      if (cosechado != null && cosechado > 0 && datos.peso_recibido > cosechado) {
        throw error(
          400,
          `El peso recibido (${kg(datos.peso_recibido)}) no puede ser mayor que el peso cosechado en el campo (${kg(cosechado)})`,
        );
      }

      const [{ hoy }] = await tx.query(`SELECT ${HOY}::text AS hoy`);
      if (datos.fecha_recepcion > hoy) {
        throw error(400, 'La fecha de recepción no puede ser posterior a hoy');
      }
      if (cosecha.fecha_cosecha && datos.fecha_recepcion < cosecha.fecha_cosecha) {
        throw error(400, 'La fecha de recepción no puede ser anterior a la fecha de cosecha');
      }

      const recepcion = tx.create(Recepcion, {
        registroId: cosecha.registro_id,
        tareaId: cosecha.tarea_id,
        loteId: cosecha.lote_id,
        plantaId: cosecha.planta_id,
        fechaRecepcion: datos.fecha_recepcion,
        pesoRecibido: datos.peso_recibido,
        tamano: datos.tamano,
        calidad: datos.calidad,
        perdidas: datos.perdidas,
        observacion: datos.observacion?.trim() || null,
        registradoPor: datos.registrado_por,
      });
      const guardada = await tx.save(recepcion);
      return { id: guardada.id };
    });
  }

  /** HU01: historial de recepciones por lote, planta y fecha, con la cosecha de origen. */
  async recepciones(filtros: FiltrosRecepciones) {
    const condiciones: string[] = [];
    const valores: unknown[] = [];
    const agregar = (sql: string, valor: unknown) => {
      valores.push(valor);
      condiciones.push(sql.replace('?', `$${valores.length}`));
    };
    if (filtros.lote_id) agregar('rc.lote_id = ?', filtros.lote_id);
    if (filtros.planta_id) agregar('rc.planta_id = ?', filtros.planta_id);
    if (filtros.desde) agregar('rc.fecha_recepcion >= ?', filtros.desde);
    if (filtros.hasta) agregar('rc.fecha_recepcion <= ?', filtros.hasta);
    const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';

    return this.db.query(
      `SELECT rc.id,
              rc.registro_id,
              rc.tarea_id,
              rc.fecha_recepcion::text                AS fecha_recepcion,
              rc.peso_recibido::float                 AS peso_recibido,
              rc.perdidas::float                      AS perdidas,
              (rc.peso_recibido - rc.perdidas)::float AS peso_util,
              rc.tamano,
              rc.calidad,
              rc.observacion,
              rc.creado_at,
              l.id   AS lote_id, l.codigo_lote, l.nombre_lote,
              p.id   AS planta_id, p.codigo_planta,
              COALESCE(r.fecha_1, ta.fecha_finalizacion::date, ta.fecha_fin)::text AS fecha_cosecha,
              r.entero_1         AS frutos,
              r.decimal_1::float AS peso_cosechado,
              TRIM(CONCAT(u.nombres, ' ', u.apellidos)) AS registrado_por
         FROM recepciones rc
         JOIN lotes l          ON l.id = rc.lote_id
         LEFT JOIN plantas p   ON p.id = rc.planta_id
         JOIN registros r      ON r.id = rc.registro_id
         JOIN tareas ta        ON ta.id = rc.tarea_id
         LEFT JOIN usuarios u  ON u.id = rc.registrado_por
         ${where}
        ORDER BY rc.fecha_recepcion DESC, rc.id DESC`,
      valores,
    );
  }
}
