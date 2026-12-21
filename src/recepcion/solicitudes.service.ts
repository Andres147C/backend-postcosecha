import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import {
  Actor,
  DatosConfirmacion,
  DatosEntrega,
  DatosSolicitud,
  ErrorRecepcion,
  EstadoSolicitud,
  ESTADOS_SOLICITUD,
} from '../common/contrato';

const error = (statusCode: number, message: string) =>
  new RpcException({ statusCode, message } satisfies ErrorRecepcion);

/** Fecha de hoy en Ecuador (la del servidor de base puede estar en otra zona). */
const HOY = `(now() AT TIME ZONE 'America/Guayaquil')::date`;
const MODULO = 'Postcosecha';
const ENLACE_DESPACHO = '/dashboard/postcosecha/despacho';
const ENLACE_PEDIDOS = '/dashboard/postcosecha/pedidos';

const kg = (n: number) => `${Number(n).toLocaleString('es-EC', { maximumFractionDigits: 2 })} kg`;

/** Solicitud con los nombres de quién pidió y quién atendió. */
const SQL_SOLICITUDES = `
  SELECT s.id,
         s.cantidad_kg::float    AS cantidad_kg,
         s.kg_entregados::float  AS kg_entregados,
         (s.cantidad_kg - s.kg_entregados)::float AS kg_pendientes,
         s.fecha_requerida::text AS fecha_requerida,
         s.motivo,
         s.observacion,
         s.estado,
         s.motivo_rechazo,
         s.creado_at,
         s.actualizado_at,
         s.solicitante_id,
         TRIM(CONCAT(us.nombres, ' ', us.apellidos)) AS solicitante,
         c.nombre                                    AS carrera,
         NULLIF(TRIM(CONCAT(ua.nombres, ' ', ua.apellidos)), '') AS atendido_por,
         -- Lo que Alimentos ya confirmó que le llegó (solo eso se puede procesar).
         (SELECT COALESCE(SUM(e.cantidad_kg), 0)::float FROM entregas_fruta e
           WHERE e.solicitud_id = s.id AND e.estado_recepcion = 'RECIBIDA') AS kg_recibidos,
         -- Entregas que esperan que Alimentos diga si le llegaron.
         (SELECT COALESCE(json_agg(json_build_object(
                   'id', e.id, 'cantidad_kg', e.cantidad_kg::float, 'fecha_entrega', e.fecha_entrega::text,
                   'entregado_por', TRIM(CONCAT(ue.nombres, ' ', ue.apellidos)))
                   ORDER BY e.fecha_entrega, e.id), '[]')
            FROM entregas_fruta e JOIN usuarios ue ON ue.id = e.entregado_por
           WHERE e.solicitud_id = s.id AND e.estado_recepcion = 'POR_CONFIRMAR') AS por_confirmar
    FROM solicitudes_fruta s
    JOIN usuarios us      ON us.id = s.solicitante_id
    LEFT JOIN carreras c  ON c.id = s.carrera_id
    LEFT JOIN usuarios ua ON ua.id = s.atendido_por`;

/**
 * Solicitudes de fruta: Alimentos pide guanábana para sus prácticas y
 * Agropecuaria la entrega de la fruta recibida en postcosecha. Cada cambio
 * avisa a la otra parte con una notificación (campanita del panel).
 */
@Injectable()
export class SolicitudesService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  /** Fruta disponible (recibida y aún no entregada), en total y por lote. */
  async stock() {
    const porLote = await this.db.query(
      `SELECT l.id AS lote_id, l.codigo_lote, l.nombre_lote,
              SUM(v.kg_disponibles)::float AS kg_disponibles
         FROM v_stock_recepciones v
         JOIN lotes l ON l.id = v.lote_id
        WHERE v.kg_disponibles > 0
        GROUP BY l.id
        ORDER BY l.codigo_lote`,
    );
    const total = porLote.reduce((s: number, l: { kg_disponibles: number }) => s + l.kg_disponibles, 0);
    return { kg_disponibles: Math.round(total * 100) / 100, por_lote: porLote };
  }

  async crear(actor: Actor, datos: DatosSolicitud) {
    if (!(datos.cantidad_kg > 0)) throw error(400, 'La cantidad debe ser mayor que 0');
    const motivo = datos.motivo?.trim();
    if (!motivo) throw error(400, 'Indica para qué necesitas la fruta');

    return this.db.transaction(async (tx) => {
      const [{ hoy }] = await tx.query(`SELECT ${HOY}::text AS hoy`);
      if (datos.fecha_requerida < hoy) throw error(400, 'La fecha requerida no puede ser anterior a hoy');

      const [solicitante] = await tx.query(
        `SELECT u.carrera_id, TRIM(CONCAT(u.nombres, ' ', u.apellidos)) AS nombre, c.nombre AS carrera
           FROM usuarios u LEFT JOIN carreras c ON c.id = u.carrera_id WHERE u.id = $1`,
        [actor.usuario_id],
      );
      const [{ id }] = await tx.query(
        `INSERT INTO solicitudes_fruta (solicitante_id, carrera_id, cantidad_kg, fecha_requerida, motivo, observacion)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [actor.usuario_id, solicitante?.carrera_id ?? null, datos.cantidad_kg, datos.fecha_requerida, motivo, datos.observacion?.trim() || null],
      );

      // Aviso a quienes atienden: permiso POST_DESPACHO, activos, que no
      // sean de Alimentos ni administradores (el administrador lo ve todo).
      await tx.query(
        `INSERT INTO notificaciones (usuario_id, modulo, titulo, mensaje, enlace)
         SELECT DISTINCT u.id, $1, $2, $3, $4
           FROM v_permisos_efectivos v
           JOIN usuarios u      ON u.id = v.usuario_id AND u.activo
           JOIN roles r         ON r.id = u.rol_id AND r.nombre_rol <> 'ADMINISTRADOR'
           LEFT JOIN carreras c ON c.id = u.carrera_id
          WHERE v.codigo = 'POST_DESPACHO'
            AND COALESCE(c.codigo, '') <> 'ALIMENTOS'
            AND u.id <> $5`,
        [
          MODULO,
          `Solicitud de ${kg(datos.cantidad_kg)} de guanábana`,
          `${solicitante?.nombre ?? 'Un usuario'}${solicitante?.carrera ? ` (${solicitante.carrera})` : ''} la necesita para el ${datos.fecha_requerida}: ${motivo}`,
          ENLACE_DESPACHO,
          actor.usuario_id,
        ],
      );
      return { id };
    });
  }

  /** Quien atiende ve todas (si lo pide); quien pide ve solo las suyas. */
  async listar(actor: Actor, filtros: { estado?: EstadoSolicitud; todas?: boolean }) {
    const condiciones: string[] = [];
    const valores: unknown[] = [];
    if (!(filtros.todas && actor.puede_atender)) {
      valores.push(actor.usuario_id);
      condiciones.push(`s.solicitante_id = $${valores.length}`);
    }
    if (filtros.estado && ESTADOS_SOLICITUD.includes(filtros.estado)) {
      valores.push(filtros.estado);
      condiciones.push(`s.estado = $${valores.length}`);
    }
    const where = condiciones.length ? ` WHERE ${condiciones.join(' AND ')}` : '';
    // Primero lo que falta atender, luego lo más reciente.
    return this.db.query(
      `${SQL_SOLICITUDES}${where}
        ORDER BY CASE s.estado WHEN 'PENDIENTE' THEN 0 WHEN 'APROBADA' THEN 1 WHEN 'PARCIAL' THEN 2 ELSE 3 END,
                 s.fecha_requerida, s.id DESC`,
      valores,
    );
  }

  /** Solicitud con sus entregas y de qué lotes salió la fruta. */
  async detalle(actor: Actor, id: number) {
    const [solicitud] = await this.db.query(`${SQL_SOLICITUDES} WHERE s.id = $1`, [id]);
    if (!solicitud) throw error(404, 'La solicitud no existe');
    if (!actor.puede_atender && solicitud.solicitante_id !== actor.usuario_id) {
      throw error(403, 'No puedes ver esta solicitud');
    }
    const entregas = await this.db.query(
      `SELECT e.id, e.cantidad_kg::float AS cantidad_kg, e.fecha_entrega::text AS fecha_entrega, e.observacion,
              TRIM(CONCAT(u.nombres, ' ', u.apellidos)) AS entregado_por,
              e.estado_recepcion, e.recibido_at, e.observacion_recepcion,
              NULLIF(TRIM(CONCAT(ur.nombres, ' ', ur.apellidos)), '') AS recibido_por,
              COALESCE(json_agg(json_build_object(
                'codigo_lote', l.codigo_lote, 'codigo_planta', p.codigo_planta,
                'fecha_recepcion', rc.fecha_recepcion, 'kg', er.kg::float)
                ORDER BY rc.fecha_recepcion) FILTER (WHERE er.recepcion_id IS NOT NULL), '[]') AS origen
         FROM entregas_fruta e
         JOIN usuarios u ON u.id = e.entregado_por
         LEFT JOIN usuarios ur ON ur.id = e.recibido_por
         LEFT JOIN entrega_recepciones er ON er.entrega_id = e.id
         LEFT JOIN recepciones rc ON rc.id = er.recepcion_id
         LEFT JOIN lotes l ON l.id = rc.lote_id
         LEFT JOIN plantas p ON p.id = rc.planta_id
        WHERE e.solicitud_id = $1
        GROUP BY e.id, u.nombres, u.apellidos, ur.nombres, ur.apellidos
        ORDER BY e.fecha_entrega, e.id`,
      [id],
    );
    return { ...solicitud, entregas };
  }

  /** Quien pidió la cancela mientras no se le haya entregado nada. */
  async cancelar(actor: Actor, id: number) {
    return this.db.transaction(async (tx) => {
      const s = await this.bloquear(tx, id);
      if (s.solicitante_id !== actor.usuario_id) throw error(403, 'Solo quien hizo la solicitud puede cancelarla');
      if (!['PENDIENTE', 'APROBADA'].includes(s.estado)) {
        throw error(409, 'Solo se puede cancelar una solicitud pendiente o aprobada sin entregas');
      }
      await this.cambiarEstado(tx, id, 'CANCELADA');
      if (s.atendido_por) {
        await this.notificar(tx, s.atendido_por, 'Solicitud cancelada',
          `Se canceló la solicitud de ${kg(s.cantidad_kg)} para el ${s.fecha_requerida}.`, ENLACE_DESPACHO);
      }
      return { ok: true };
    });
  }

  async aprobar(actor: Actor, id: number) {
    return this.db.transaction(async (tx) => {
      const s = await this.bloquear(tx, id);
      if (s.estado !== 'PENDIENTE') throw error(409, 'Solo se puede aprobar una solicitud pendiente');
      await this.cambiarEstado(tx, id, 'APROBADA', actor.usuario_id);
      await this.notificar(tx, s.solicitante_id, 'Tu solicitud fue aprobada',
        `Se aprobó tu pedido de ${kg(s.cantidad_kg)} de guanábana para el ${s.fecha_requerida}. Te avisaremos cuando se entregue.`,
        ENLACE_PEDIDOS);
      return { ok: true };
    });
  }

  async rechazar(actor: Actor, id: number, motivo: string) {
    const texto = motivo?.trim();
    if (!texto) throw error(400, 'Indica el motivo del rechazo');
    return this.db.transaction(async (tx) => {
      const s = await this.bloquear(tx, id);
      if (!['PENDIENTE', 'APROBADA'].includes(s.estado)) {
        throw error(409, 'Solo se puede rechazar una solicitud pendiente o aprobada sin entregas');
      }
      await tx.query(
        `UPDATE solicitudes_fruta SET estado = 'RECHAZADA', motivo_rechazo = $2, atendido_por = $3, actualizado_at = now() WHERE id = $1`,
        [id, texto, actor.usuario_id],
      );
      await this.notificar(tx, s.solicitante_id, 'Tu solicitud fue rechazada',
        `No se pudo atender tu pedido de ${kg(s.cantidad_kg)}: ${texto}`, ENLACE_PEDIDOS);
      return { ok: true };
    });
  }

  /**
   * Entrega (total o parcial). La fruta sale de las recepciones con fruta
   * disponible, de la más antigua a la más reciente, y se guarda de cuáles salió.
   */
  async entregar(actor: Actor, id: number, datos: DatosEntrega) {
    if (!(datos.cantidad_kg > 0)) throw error(400, 'La cantidad entregada debe ser mayor que 0');

    return this.db.transaction(async (tx) => {
      // Un despacho a la vez: dos entregas simultáneas no toman la misma fruta.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtext('postcosecha.stock'))`);
      const s = await this.bloquear(tx, id);
      if (!['PENDIENTE', 'APROBADA', 'PARCIAL'].includes(s.estado)) {
        throw error(409, 'Esta solicitud ya no admite entregas');
      }
      const pendiente = Number(s.cantidad_kg) - Number(s.kg_entregados);
      if (datos.cantidad_kg > pendiente + 1e-9) {
        throw error(400, `No puedes entregar más de lo que falta (${kg(pendiente)})`);
      }

      const [{ hoy }] = await tx.query(`SELECT ${HOY}::text AS hoy`);
      if (datos.fecha_entrega > hoy) throw error(400, 'La fecha de entrega no puede ser posterior a hoy');
      if (datos.fecha_entrega < s.creado_dia) throw error(400, 'La fecha de entrega no puede ser anterior a la solicitud');

      const disponibles: { recepcion_id: number; kg_disponibles: string }[] = await tx.query(
        `SELECT recepcion_id, kg_disponibles FROM v_stock_recepciones
          WHERE kg_disponibles > 0 ORDER BY fecha_recepcion, recepcion_id`,
      );
      const total = disponibles.reduce((t, d) => t + Number(d.kg_disponibles), 0);
      if (datos.cantidad_kg > total + 1e-9) {
        throw error(400, `Solo hay ${kg(total)} de fruta disponible en postcosecha`);
      }

      const [{ id: entregaId }] = await tx.query(
        `INSERT INTO entregas_fruta (solicitud_id, cantidad_kg, fecha_entrega, entregado_por, observacion)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [id, datos.cantidad_kg, datos.fecha_entrega, actor.usuario_id, datos.observacion?.trim() || null],
      );
      let falta = Math.round(datos.cantidad_kg * 100);
      for (const d of disponibles) {
        if (falta <= 0) break;
        const tomar = Math.min(falta, Math.round(Number(d.kg_disponibles) * 100));
        if (tomar <= 0) continue;
        await tx.query(`INSERT INTO entrega_recepciones (entrega_id, recepcion_id, kg) VALUES ($1, $2, $3)`, [
          entregaId,
          d.recepcion_id,
          tomar / 100,
        ]);
        falta -= tomar;
      }

      const entregado = Number(s.kg_entregados) + datos.cantidad_kg;
      const completa = entregado + 1e-9 >= Number(s.cantidad_kg);
      await tx.query(
        `UPDATE solicitudes_fruta SET kg_entregados = $2, estado = $3, atendido_por = $4, actualizado_at = now() WHERE id = $1`,
        [id, Math.round(entregado * 100) / 100, completa ? 'ENTREGADA' : 'PARCIAL', actor.usuario_id],
      );
      await this.notificar(tx, s.solicitante_id,
        completa ? 'Tu pedido fue entregado' : 'Entrega parcial de tu pedido',
        completa
          ? `Se entregaron los ${kg(s.cantidad_kg)} de guanábana que pediste. Confirma en Mis pedidos si te llegó.`
          : `Se entregaron ${kg(datos.cantidad_kg)}; llevas ${kg(entregado)} de ${kg(s.cantidad_kg)}. Confirma en Mis pedidos si te llegó.`,
        ENLACE_PEDIDOS);
      return { id: entregaId, estado: completa ? 'ENTREGADA' : 'PARCIAL' };
    });
  }

  /** Cierra una entrega parcial cuando ya no se va a entregar el resto. */
  async cerrar(actor: Actor, id: number) {
    return this.db.transaction(async (tx) => {
      const s = await this.bloquear(tx, id);
      if (s.estado !== 'PARCIAL') throw error(409, 'Solo se puede cerrar una solicitud entregada parcialmente');
      await this.cambiarEstado(tx, id, 'CERRADA', actor.usuario_id);
      await this.notificar(tx, s.solicitante_id, 'Tu pedido se cerró',
        `Tu pedido se cerró con ${kg(s.kg_entregados)} entregados de ${kg(s.cantidad_kg)}.`, ENLACE_PEDIDOS);
      return { ok: true };
    });
  }

  /**
   * Quien pidió confirma que la entrega le llegó. Desde ese momento esa fruta
   * se puede procesar. Avisa a quien la entregó.
   */
  async confirmarEntrega(actor: Actor, entregaId: number, datos: DatosConfirmacion) {
    return this.db.transaction(async (tx) => {
      const e = await this.bloquearEntrega(tx, actor, entregaId);
      const observacion = datos.observacion?.trim() || null;
      await tx.query(
        `UPDATE entregas_fruta
            SET estado_recepcion = 'RECIBIDA', recibido_por = $2, recibido_at = now(), observacion_recepcion = $3
          WHERE id = $1`,
        [entregaId, actor.usuario_id, observacion],
      );
      await this.notificar(tx, e.entregado_por, 'Alimentos recibió la fruta',
        `${e.solicitante} confirmó que recibió los ${kg(e.cantidad_kg)} entregados el ${e.fecha_entrega}.${observacion ? ` Comentario: ${observacion}` : ''}`,
        ENLACE_DESPACHO);
      return { ok: true };
    });
  }

  /**
   * Quien pidió avisa que la entrega no le llegó: la entrega deja de contar,
   * su fruta vuelve a estar disponible en postcosecha y la solicitud se
   * reabre para que Agropecuaria la vuelva a entregar.
   */
  async reportarEntrega(actor: Actor, entregaId: number, datos: DatosConfirmacion) {
    const motivo = datos.observacion?.trim();
    if (!motivo) throw error(400, 'Indica qué pasó con la entrega');
    return this.db.transaction(async (tx) => {
      // Devuelve fruta al stock: que no se cruce con una entrega simultánea.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtext('postcosecha.stock'))`);
      const e = await this.bloquearEntrega(tx, actor, entregaId);
      await tx.query(
        `UPDATE entregas_fruta
            SET estado_recepcion = 'NO_LLEGO', recibido_por = $2, recibido_at = now(), observacion_recepcion = $3
          WHERE id = $1`,
        [entregaId, actor.usuario_id, motivo],
      );
      const entregado = Math.max(0, Math.round((Number(e.kg_entregados) - Number(e.cantidad_kg)) * 100) / 100);
      // La solicitud vuelve a quedar por atender (también si estaba cerrada).
      const estado: EstadoSolicitud = entregado > 0 ? 'PARCIAL' : 'APROBADA';
      await tx.query(
        `UPDATE solicitudes_fruta SET kg_entregados = $2, estado = $3, actualizado_at = now() WHERE id = $1`,
        [e.solicitud_id, entregado, estado],
      );
      await this.notificar(tx, e.entregado_por, 'La fruta no llegó a Alimentos',
        `${e.solicitante} indica que no recibió los ${kg(e.cantidad_kg)} entregados el ${e.fecha_entrega}: ${motivo}. La fruta volvió a estar disponible para entregarla de nuevo.`,
        ENLACE_DESPACHO);
      return { ok: true, estado };
    });
  }

  // ------------------------------------------------------------------ apoyo

  /** Entrega por confirmar de una solicitud de quien la confirma (bloquea ambas). */
  private async bloquearEntrega(tx: EntityManager, actor: Actor, entregaId: number) {
    const [e] = await tx.query(
      `SELECT e.id, e.solicitud_id, e.cantidad_kg, e.fecha_entrega::text AS fecha_entrega, e.entregado_por,
              e.estado_recepcion, s.solicitante_id, s.kg_entregados,
              TRIM(CONCAT(u.nombres, ' ', u.apellidos)) AS solicitante
         FROM entregas_fruta e
         JOIN solicitudes_fruta s ON s.id = e.solicitud_id
         JOIN usuarios u ON u.id = s.solicitante_id
        WHERE e.id = $1
          FOR UPDATE OF e, s`,
      [entregaId],
    );
    if (!e) throw error(404, 'La entrega no existe');
    if (e.solicitante_id !== actor.usuario_id) throw error(403, 'Solo quien hizo la solicitud puede confirmar sus entregas');
    if (e.estado_recepcion !== 'POR_CONFIRMAR') {
      throw error(409, e.estado_recepcion === 'RECIBIDA' ? 'Esta entrega ya se confirmó como recibida' : 'Esta entrega ya se reportó como no recibida');
    }
    return e;
  }

  private async bloquear(tx: EntityManager, id: number) {
    const [s] = await tx.query(
      `SELECT id, solicitante_id, cantidad_kg, kg_entregados, estado, atendido_por,
              fecha_requerida::text AS fecha_requerida,
              (creado_at AT TIME ZONE 'America/Guayaquil')::date::text AS creado_dia
         FROM solicitudes_fruta WHERE id = $1 FOR UPDATE`,
      [id],
    );
    if (!s) throw error(404, 'La solicitud no existe');
    return s;
  }

  private cambiarEstado(tx: EntityManager, id: number, estado: EstadoSolicitud, atendidoPor?: number) {
    return tx.query(
      `UPDATE solicitudes_fruta SET estado = $2, atendido_por = COALESCE($3, atendido_por), actualizado_at = now() WHERE id = $1`,
      [id, estado, atendidoPor ?? null],
    );
  }

  private notificar(tx: EntityManager, usuarioId: number, titulo: string, mensaje: string, enlace: string) {
    return tx.query(
      `INSERT INTO notificaciones (usuario_id, modulo, titulo, mensaje, enlace) VALUES ($1, $2, $3, $4, $5)`,
      [usuarioId, MODULO, titulo, mensaje, enlace],
    );
  }
}
