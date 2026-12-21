import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  Columna,
  DatosReporte,
  ErrorRecepcion,
  REPORTES,
  Reporte,
  TipoReporte,
} from '../common/contrato';

const error = (statusCode: number, message: string) =>
  new RpcException({ statusCode, message } satisfies ErrorRecepcion);

const HOY = `(now() AT TIME ZONE 'America/Guayaquil')::date`;
/** AAAA-MM-DD y además una fecha que existe (2026-13-01 o 2026-02-30 no pasan). */
const esFecha = (f: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return false;
  const d = new Date(`${f}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f;
};
/** Un reporte abarca como máximo 3 años: suficiente para la granja y evita consultas enormes. */
const MAX_DIAS = 366 * 3;

const n = (v: unknown) => (v == null ? 0 : Number(v));
const r2 = (v: number) => Math.round(v * 100) / 100;
const suma = (filas: Record<string, unknown>[], clave: string) => r2(filas.reduce((s, f) => s + n(f[clave]), 0));
const pct = (parte: number, total: number) => (total > 0 ? r2((parte / total) * 100) : 0);

/**
 * Sprint 5 (RF08): reportes de producción y trazabilidad. Cada reporte se
 * arma con el mismo formato (columnas, filas, totales y resumen) para que la
 * pantalla y el PDF lo muestren sin conocer cada caso.
 */
@Injectable()
export class ReportesService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async generar(datos: DatosReporte): Promise<Reporte> {
    const tipo = datos.tipo;
    if (!REPORTES[tipo]) throw error(400, 'Elige un tipo de reporte válido');
    const { desde, hasta } = await this.periodo(datos.desde, datos.hasta);
    const p = [desde, hasta];

    const base = { tipo, titulo: REPORTES[tipo], desde, hasta, generado_at: new Date().toISOString() };
    switch (tipo) {
      case 'produccion':
        return { ...base, ...(await this.produccion(p)) };
      case 'cosecha_lote':
        return { ...base, ...(await this.cosechaPorLote(p)) };
      case 'perdidas':
        return { ...base, ...(await this.perdidas(p)) };
      case 'almacenamiento':
        return { ...base, ...(await this.almacenamiento(p)) };
      case 'procesamiento':
        return { ...base, ...(await this.procesamiento(p)) };
      case 'ventas':
        return { ...base, ...(await this.ventas(p)) };
      case 'trazabilidad':
        return { ...base, ...(await this.trazabilidad(p)) };
    }
  }

  /** Periodo del reporte: por defecto los últimos 30 días; la fecha de fin no puede ser anterior a la de inicio. */
  private async periodo(desde?: string, hasta?: string) {
    if (desde && !esFecha(desde)) throw error(400, 'La fecha de inicio no es válida');
    if (hasta && !esFecha(hasta)) throw error(400, 'La fecha de fin no es válida');
    const [f] = await this.db.query(
      `SELECT COALESCE($2::date, ${HOY})::text AS hasta,
              COALESCE($1::date, COALESCE($2::date, ${HOY}) - 30)::text AS desde`,
      [desde ?? null, hasta ?? null],
    );
    if (f.hasta < f.desde) throw error(400, 'La fecha de fin no puede ser anterior a la fecha de inicio');
    const dias = (Date.parse(f.hasta) - Date.parse(f.desde)) / 86_400_000;
    if (dias > MAX_DIAS) throw error(400, 'El periodo del reporte no puede ser mayor a 3 años');
    return { desde: f.desde as string, hasta: f.hasta as string };
  }

  /** Fruta recibida en postcosecha por fecha de recepción. */
  private async produccion(p: string[]) {
    const filas = await this.db.query(
      `SELECT rc.fecha_recepcion::text AS fecha, COUNT(*)::int AS recepciones,
              SUM(rc.peso_recibido)::float AS kg_recibidos, SUM(rc.perdidas)::float AS kg_perdidas,
              SUM(rc.peso_recibido - rc.perdidas)::float AS kg_utiles
         FROM recepciones rc
        WHERE rc.fecha_recepcion BETWEEN $1 AND $2
        GROUP BY rc.fecha_recepcion ORDER BY rc.fecha_recepcion`,
      p,
    );
    const recibidos = suma(filas, 'kg_recibidos');
    const perdidas = suma(filas, 'kg_perdidas');
    return {
      columnas: [
        col('fecha', 'Fecha', 'fecha'),
        col('recepciones', 'Recepciones', 'numero'),
        col('kg_recibidos', 'Recibido', 'kg'),
        col('kg_perdidas', 'Pérdidas', 'kg'),
        col('kg_utiles', 'Útil', 'kg'),
      ],
      filas,
      totales: { fecha: 'Total', recepciones: suma(filas, 'recepciones'), kg_recibidos: recibidos, kg_perdidas: perdidas, kg_utiles: r2(recibidos - perdidas) },
      resumen: [
        { titulo: 'Fruta recibida', valor: `${recibidos} kg` },
        { titulo: 'Fruta útil', valor: `${r2(recibidos - perdidas)} kg` },
        { titulo: 'Días con recepción', valor: String(filas.length) },
      ],
    };
  }

  /** Cosecha de cada lote: lo cosechado en campo frente a lo recibido y lo perdido. */
  private async cosechaPorLote(p: string[]) {
    const filas = await this.db.query(
      `SELECT l.codigo_lote AS lote, l.nombre_lote AS nombre, COUNT(*)::int AS cosechas,
              SUM(COALESCE(r.decimal_1, 0))::float AS kg_cosechados, SUM(rc.peso_recibido)::float AS kg_recibidos,
              SUM(rc.perdidas)::float AS kg_perdidas, SUM(rc.peso_recibido - rc.perdidas)::float AS kg_utiles
         FROM recepciones rc
         JOIN lotes l ON l.id = rc.lote_id
         JOIN registros r ON r.id = rc.registro_id
        WHERE rc.fecha_recepcion BETWEEN $1 AND $2
        GROUP BY l.id, l.codigo_lote, l.nombre_lote ORDER BY l.codigo_lote`,
      p,
    );
    for (const f of filas) f.pct_perdidas = pct(n(f.kg_perdidas), n(f.kg_recibidos));
    const recibidos = suma(filas, 'kg_recibidos');
    const perdidas = suma(filas, 'kg_perdidas');
    const mejor = [...filas].sort((a, b) => n(b.kg_utiles) - n(a.kg_utiles))[0];
    return {
      columnas: [
        col('lote', 'Lote', 'texto'),
        col('nombre', 'Nombre', 'texto'),
        col('cosechas', 'Cosechas', 'numero'),
        col('kg_cosechados', 'Cosechado', 'kg'),
        col('kg_recibidos', 'Recibido', 'kg'),
        col('kg_perdidas', 'Pérdidas', 'kg'),
        col('pct_perdidas', '% pérdidas', 'pct'),
      ],
      filas,
      totales: {
        lote: 'Total', cosechas: suma(filas, 'cosechas'), kg_cosechados: suma(filas, 'kg_cosechados'),
        kg_recibidos: recibidos, kg_perdidas: perdidas, pct_perdidas: pct(perdidas, recibidos),
      },
      resumen: [
        { titulo: 'Lotes cosechados', valor: String(filas.length) },
        { titulo: 'Lote con más fruta útil', valor: mejor ? `${mejor.lote} (${r2(n(mejor.kg_utiles))} kg)` : '—' },
        { titulo: 'Pérdida promedio', valor: `${pct(perdidas, recibidos)} %` },
      ],
    };
  }

  /** Pérdidas de fruta en la recepción y bajas del inventario (merma, donación, prácticas y ajustes). */
  private async perdidas(p: string[]) {
    const filas = await this.db.query(
      `SELECT * FROM (
         SELECT rc.fecha_recepcion::text AS fecha, 'Recepción de fruta' AS etapa,
                CONCAT(l.codigo_lote, COALESCE(' · ' || pl.codigo_planta, '')) AS detalle,
                rc.perdidas::float AS cantidad, 'kg' AS unidad, rc.calidad AS motivo, rc.observacion
           FROM recepciones rc
           JOIN lotes l ON l.id = rc.lote_id
           LEFT JOIN plantas pl ON pl.id = rc.planta_id
          WHERE rc.perdidas > 0 AND rc.fecha_recepcion BETWEEN $1 AND $2
         UNION ALL
         SELECT m.fecha_movimiento::date::text, 'Inventario', pr.nombre_producto,
                d.cantidad::float, 'unid.', m.motivo, m.observacion
           FROM movimientos m
           JOIN detalle_movimientos d ON d.movimiento_id = m.id
           JOIN productos pr ON pr.id = d.producto_id
          WHERE m.tipo_movimiento = 'SALIDA' AND m.motivo IN ('MERMA', 'USO_PRACTICA', 'DONACION', 'AJUSTE')
            AND m.fecha_movimiento::date BETWEEN $1 AND $2
       ) x ORDER BY fecha, etapa`,
      p,
    );
    const kg = r2(filas.filter((f: { unidad: string }) => f.unidad === 'kg').reduce((s: number, f: { cantidad: number }) => s + n(f.cantidad), 0));
    const unidades = filas.filter((f: { unidad: string }) => f.unidad !== 'kg').reduce((s: number, f: { cantidad: number }) => s + n(f.cantidad), 0);
    return {
      columnas: [
        col('fecha', 'Fecha', 'fecha'),
        col('etapa', 'Etapa', 'texto'),
        col('detalle', 'Lote o producto', 'texto'),
        col('cantidad', 'Cantidad', 'numero'),
        col('unidad', 'Unidad', 'texto'),
        col('motivo', 'Calidad o motivo', 'texto'),
        col('observacion', 'Observación', 'texto'),
      ],
      filas,
      totales: null,
      resumen: [
        { titulo: 'Fruta perdida en la recepción', valor: `${kg} kg` },
        { titulo: 'Unidades dadas de baja', valor: String(unidades) },
        { titulo: 'Registros', valor: String(filas.length) },
      ],
    };
  }

  /** Almacenamiento (congelador): existencias actuales y movimientos del periodo por producto. */
  private async almacenamiento(p: string[]) {
    const filas = await this.db.query(
      `SELECT pr.nombre_producto AS producto, pr.presentacion, pr.estado::text AS estado,
              COALESCE(SUM(CASE WHEN m.tipo_movimiento = 'ENTRADA' THEN d.cantidad END), 0)::int AS entradas,
              COALESCE(SUM(CASE WHEN m.tipo_movimiento = 'SALIDA' THEN d.cantidad END), 0)::int AS salidas,
              pr.stock_actual AS existencias, COALESCE(pr.precio_unitario, 0)::float AS precio,
              (pr.stock_actual * COALESCE(pr.precio_unitario, 0))::float AS valor
         FROM productos pr
         LEFT JOIN detalle_movimientos d ON d.producto_id = pr.id
         LEFT JOIN movimientos m ON m.id = d.movimiento_id AND m.fecha_movimiento::date BETWEEN $1 AND $2
        GROUP BY pr.id ORDER BY pr.nombre_producto`,
      p,
    );
    const valor = suma(filas, 'valor');
    return {
      columnas: [
        col('producto', 'Producto', 'texto'),
        col('presentacion', 'Presentación', 'texto'),
        col('entradas', 'Entradas', 'numero'),
        col('salidas', 'Salidas', 'numero'),
        col('existencias', 'Existencias', 'numero'),
        col('precio', 'Precio', 'usd'),
        col('valor', 'Valor', 'usd'),
      ],
      filas,
      totales: { producto: 'Total', entradas: suma(filas, 'entradas'), salidas: suma(filas, 'salidas'), existencias: suma(filas, 'existencias'), valor },
      resumen: [
        { titulo: 'Unidades en el congelador', valor: String(suma(filas, 'existencias')) },
        { titulo: 'Valor del inventario', valor: `$${valor.toFixed(2)}` },
        { titulo: 'Productos sin existencias', valor: String(filas.filter((f: { existencias: number }) => n(f.existencias) === 0).length) },
      ],
    };
  }

  /** Procesos de pulpa: materia prima, pulpa obtenida, rendimiento y unidades envasadas. */
  private async procesamiento(p: string[]) {
    const filas = await this.db.query(
      `SELECT pp.fecha_proceso::text AS fecha, pp.id AS proceso, pp.solicitud_id AS pedido,
              pp.materia_prima_kg::float AS materia_prima, pp.pulpa_kg::float AS pulpa, pp.rendimiento::float AS rendimiento,
              COALESCE((SELECT SUM(d.cantidad) FROM movimientos m JOIN detalle_movimientos d ON d.movimiento_id = m.id
                         WHERE m.motivo = 'PROCESO' AND m.proceso_id = pp.id), 0)::int AS unidades,
              TRIM(CONCAT(u.nombres, ' ', u.apellidos)) AS responsable
         FROM procesos_pulpa pp
         LEFT JOIN usuarios u ON u.id = pp.responsable_id
        WHERE pp.fecha_proceso BETWEEN $1 AND $2
        ORDER BY pp.fecha_proceso, pp.id`,
      p,
    );
    const mp = suma(filas, 'materia_prima');
    const pulpa = suma(filas, 'pulpa');
    return {
      columnas: [
        col('fecha', 'Fecha', 'fecha'),
        col('proceso', 'Proceso', 'numero'),
        col('pedido', 'Pedido', 'numero'),
        col('materia_prima', 'Materia prima', 'kg'),
        col('pulpa', 'Pulpa', 'kg'),
        col('rendimiento', 'Rendimiento', 'pct'),
        col('unidades', 'Unidades', 'numero'),
        col('responsable', 'Responsable', 'texto'),
      ],
      filas,
      totales: { fecha: 'Total', materia_prima: mp, pulpa, rendimiento: pct(pulpa, mp), unidades: suma(filas, 'unidades') },
      resumen: [
        { titulo: 'Procesos', valor: String(filas.length) },
        { titulo: 'Pulpa obtenida', valor: `${pulpa} kg` },
        { titulo: 'Rendimiento global', valor: `${pct(pulpa, mp)} %` },
      ],
    };
  }

  /** Ventas finalizadas e ingresos: unidades sacadas, vendidas y devueltas, esperado y recaudado. */
  private async ventas(p: string[]) {
    const filas = await this.db.query(
      `SELECT v.fecha_venta::text AS fecha, v.id AS venta, v.lugar,
              SUM(d.unidades_sacadas)::int AS sacadas, SUM(COALESCE(d.unidades_vendidas, 0))::int AS vendidas,
              SUM(d.unidades_sacadas - COALESCE(d.unidades_vendidas, 0))::int AS devueltas,
              v.total_esperado::float AS esperado, v.total_recaudado::float AS recaudado,
              TRIM(CONCAT(u.nombres, ' ', u.apellidos)) AS responsable
         FROM ventas v
         JOIN detalle_ventas d ON d.venta_id = v.id
         LEFT JOIN usuarios u ON u.id = v.responsable_id
        WHERE v.estado = 'FINALIZADA' AND v.fecha_venta BETWEEN $1 AND $2
        GROUP BY v.id, u.nombres, u.apellidos ORDER BY v.fecha_venta, v.id`,
      p,
    );
    const recaudado = suma(filas, 'recaudado');
    const vendidas = suma(filas, 'vendidas');
    const sacadas = suma(filas, 'sacadas');
    return {
      columnas: [
        col('fecha', 'Fecha', 'fecha'),
        col('venta', 'Venta', 'numero'),
        col('lugar', 'Lugar o evento', 'texto'),
        col('sacadas', 'Sacadas', 'numero'),
        col('vendidas', 'Vendidas', 'numero'),
        col('devueltas', 'Devueltas', 'numero'),
        col('esperado', 'Esperado', 'usd'),
        col('recaudado', 'Recaudado', 'usd'),
      ],
      filas,
      totales: { fecha: 'Total', sacadas, vendidas, devueltas: suma(filas, 'devueltas'), esperado: suma(filas, 'esperado'), recaudado },
      resumen: [
        { titulo: 'Ingresos', valor: `$${recaudado.toFixed(2)}` },
        { titulo: 'Unidades vendidas', valor: String(vendidas) },
        { titulo: 'Se vendió', valor: `${pct(vendidas, sacadas)} % de lo sacado` },
      ],
    };
  }

  /** Trazabilidad: cada lote de producto con su código QR y la fruta de origen. */
  private async trazabilidad(p: string[]) {
    const filas = await this.db.query(
      `SELECT pp.fecha_proceso::text AS fecha, pr.nombre_producto AS producto, SUM(d.cantidad)::int AS unidades,
              q.codigo,
              (SELECT STRING_AGG(DISTINCT l.codigo_lote, ', ')
                 FROM entregas_fruta e JOIN entrega_recepciones er ON er.entrega_id = e.id
                 JOIN recepciones rc ON rc.id = er.recepcion_id JOIN lotes l ON l.id = rc.lote_id
                WHERE e.solicitud_id = pp.solicitud_id AND e.estado_recepcion = 'RECIBIDA') AS lotes,
              (SELECT MIN(COALESCE(r.fecha_1, ta.fecha_finalizacion::date, ta.fecha_fin))::text
                 FROM entregas_fruta e JOIN entrega_recepciones er ON er.entrega_id = e.id
                 JOIN recepciones rc ON rc.id = er.recepcion_id JOIN registros r ON r.id = rc.registro_id
                 JOIN tareas ta ON ta.id = rc.tarea_id
                WHERE e.solicitud_id = pp.solicitud_id AND e.estado_recepcion = 'RECIBIDA') AS cosecha,
              pp.rendimiento::float AS rendimiento
         FROM movimientos m
         JOIN procesos_pulpa pp ON pp.id = m.proceso_id
         JOIN detalle_movimientos d ON d.movimiento_id = m.id
         JOIN productos pr ON pr.id = d.producto_id
         LEFT JOIN codigos_qr q ON q.proceso_id = pp.id AND q.producto_id = pr.id
        WHERE m.motivo = 'PROCESO' AND pp.fecha_proceso BETWEEN $1 AND $2
        GROUP BY pp.id, pr.id, q.codigo ORDER BY pp.fecha_proceso, pr.nombre_producto`,
      p,
    );
    const conQr = filas.filter((f: { codigo: string | null }) => f.codigo).length;
    return {
      columnas: [
        col('fecha', 'Elaboración', 'fecha'),
        col('producto', 'Producto', 'texto'),
        col('unidades', 'Unidades', 'numero'),
        col('codigo', 'Código QR', 'texto'),
        col('lotes', 'Lotes de origen', 'texto'),
        col('cosecha', 'Cosecha', 'fecha'),
        col('rendimiento', 'Rendimiento', 'pct'),
      ],
      filas,
      totales: null,
      resumen: [
        { titulo: 'Lotes de producto', valor: String(filas.length) },
        { titulo: 'Con código QR', valor: `${conQr} de ${filas.length}` },
        { titulo: 'Unidades elaboradas', valor: String(suma(filas, 'unidades')) },
      ],
    };
  }
}

const col = (clave: string, titulo: string, tipo: Columna['tipo']): Columna => ({ clave, titulo, tipo });

