import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/** Planta (o lote, si la recepción no tiene planta) de donde salió la fruta, con su fecha de cosecha. */
export interface PlantaOrigen {
  lote_id: number;
  planta_id: number | null;
  codigo_lote: string;
  codigo_planta: string | null;
  fecha_cosecha: string | null;
}

export interface Labor {
  labor: string;
  fecha: string;
  detalle: string[];
}

export interface CasoSanidad {
  tipo: 'PLAGA' | 'ENFERMEDAD' | string;
  nombre: string;
  nombre_cientifico: string | null;
  severidad: string | null;
  fecha_deteccion: string;
  validado: boolean;
  tratamientos: { fecha: string; producto: string; dosis: string | null }[];
  seguimientos: { fecha: string; resultado: string | null; severidad: string | null }[];
}

export interface ManejoPlanta {
  lote: string;
  planta: string | null;
  fecha_cosecha: string | null;
  desde: string | null;
  sanidad: CasoSanidad[];
  labores: Labor[];
}

/** Meses de historial del cultivo que se muestran antes de la cosecha. */
export const MESES_HISTORIAL = 12;

/** Plantas de origen como tablas para unnest(): una fila por planta y fecha de cosecha. */
const SQL_ORIGEN_UNNEST = `
  o AS (
    SELECT * FROM unnest($1::int[], $2::int[], $3::date[]) AS o(lote_id, planta_id, fecha_cosecha)
  ),
  v AS (
    SELECT o.*, (o.fecha_cosecha - make_interval(months => ${MESES_HISTORIAL}))::date AS desde FROM o
  )`;

/**
 * Labores de gestión agronómica hechas a la planta (o a todo su lote) en los
 * 12 meses previos a la cosecha. Solo tareas finalizadas y registros no anulados.
 */
const SQL_LABORES = `
  WITH ${SQL_ORIGEN_UNNEST}
  SELECT v.lote_id, v.planta_id, tt.id AS tipo_tarea_id, tt.nombre_tarea AS labor,
         COALESCE(r.fecha_1, ta.fecha_finalizacion::date, ta.fecha_fin)::text AS fecha,
         r.entero_1, r.entero_2, r.entero_3, r.decimal_1::float AS decimal_1, r.decimal_2::float AS decimal_2,
         r.texto_1, r.texto_2, r.id AS registro_id
    FROM registros r
    JOIN tareas ta      ON ta.id = r.tarea_id
    JOIN tipos_tarea tt ON tt.id = ta.tipo_tarea_id
    JOIN v ON ta.lote_id = v.lote_id
          AND (v.planta_id IS NULL OR COALESCE(r.planta_id, ta.planta_id) IS NULL OR COALESCE(r.planta_id, ta.planta_id) = v.planta_id)
   WHERE ta.estado = 'FINALIZADA'
     AND r.estado <> 'ANULADO'
     AND LOWER(TRIM(tt.nombre_tarea)) <> 'cosecha'
     AND COALESCE(r.fecha_1, ta.fecha_finalizacion::date, ta.fecha_fin) BETWEEN v.desde AND v.fecha_cosecha
   ORDER BY fecha, tt.nombre_tarea`;

/** Campos de cada tipo de tarea (etiquetas, unidades y opciones) para describir cada labor. */
const SQL_CAMPOS = `
  SELECT tipo_tarea_id, campo, etiqueta, unidad, opciones, orden
    FROM tipos_tarea_campos WHERE tipo_tarea_id = ANY($1::int[]) ORDER BY tipo_tarea_id, orden`;

/**
 * Eventos del módulo de sanidad de la planta (o del lote) en los 12 meses
 * previos a la cosecha: detecciones, tratamientos y seguimientos. Se excluyen
 * los anulados y todo lo de una afectación cuya detección fue anulada.
 */
const SQL_SANIDAD = `
  WITH ${SQL_ORIGEN_UNNEST}
  SELECT DISTINCT ON (f.id)
         v.lote_id, v.planta_id, f.id, f.tipo_evento, f.afectacion_id, f.fecha::date::text AS fecha,
         f.severidad, f.estado, f.resultado, f.dosis::float AS dosis, f.dosis_unidad,
         c.tipo, c.nombre_comun, c.nombre_cientifico, i.nombre AS insumo
    FROM fito_afectaciones f
    JOIN v ON f.lote_id = v.lote_id
          AND (v.planta_id IS NULL OR f.planta_id IS NULL OR f.planta_id = v.planta_id)
    LEFT JOIN fito_catalogo c ON c.id = f.catalogo_id
    LEFT JOIN insumos i       ON i.id = f.insumo_id
    LEFT JOIN fito_afectaciones raiz ON raiz.id = f.afectacion_id
   WHERE f.estado <> 'ANULADO'
     AND (raiz.id IS NULL OR raiz.estado <> 'ANULADO')
     AND f.fecha::date BETWEEN v.desde AND v.fecha_cosecha
   ORDER BY f.id`;

const ETIQUETA_RESULTADO: Record<string, string> = {
  MEJORO: 'Mejoró',
  SIN_CAMBIOS: 'Sin cambios',
  EMPEORO: 'Empeoró',
  CONTROLADA: 'Controlada',
  DESCARTADA: 'Descartada (no se confirmó)',
};

const numero = (n: number) => n.toLocaleString('es-EC', { maximumFractionDigits: 2 });

type FilaLabor = Record<string, unknown> & {
  lote_id: number; planta_id: number | null; tipo_tarea_id: number; labor: string; fecha: string; registro_id: number;
};

type Campo = { tipo_tarea_id: number; campo: string; etiqueta: string; unidad: string | null; opciones: { valor: string; etiqueta: string }[] | null };

/**
 * Sprint 5 (HU05, ampliada): manejo del cultivo de las plantas de origen para
 * la trazabilidad pública. Lee, sin modificar, lo registrado en los módulos de
 * gestión agronómica (tareas) y de sanidad (fito_afectaciones).
 */
@Injectable()
export class ManejoService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async deOrigen(origen: PlantaOrigen[]): Promise<ManejoPlanta[]> {
    // Una entrada por planta (la misma planta puede aparecer en varias recepciones).
    const plantas = new Map<string, PlantaOrigen>();
    for (const o of origen) {
      if (!o.fecha_cosecha) continue;
      const clave = `${o.lote_id}:${o.planta_id ?? '-'}`;
      const previa = plantas.get(clave);
      if (!previa || o.fecha_cosecha > previa.fecha_cosecha!) plantas.set(clave, o);
    }
    const lista = [...plantas.values()];
    if (!lista.length) return [];

    const params = [lista.map((p) => p.lote_id), lista.map((p) => p.planta_id), lista.map((p) => p.fecha_cosecha)];
    const [labores, eventos]: [FilaLabor[], (Evento & { lote_id: number; planta_id: number | null })[]] = await Promise.all([this.db.query(SQL_LABORES, params), this.db.query(SQL_SANIDAD, params)]);
    const tipos = [...new Set(labores.map((l) => l.tipo_tarea_id))];
    const campos: Campo[] = tipos.length ? await this.db.query(SQL_CAMPOS, [tipos]) : [];

    return lista.map((p) => {
      const esta = (x: { lote_id: number; planta_id: number | null }) => x.lote_id === p.lote_id && x.planta_id === p.planta_id;
      const desde = restarMeses(p.fecha_cosecha!, MESES_HISTORIAL);
      return {
        lote: p.codigo_lote,
        planta: p.codigo_planta,
        fecha_cosecha: p.fecha_cosecha,
        desde,
        sanidad: casos(eventos.filter(esta)),
        labores: unicas(labores.filter(esta)).map((l) => ({ labor: nombreLabor(l.labor), fecha: l.fecha, detalle: describir(l, campos) })),
      };
    });
  }
}

/** Un mismo registro de lote puede coincidir con la planta y con el lote: se deja una vez. */
function unicas<T extends { registro_id: number }>(filas: T[]) {
  const vistos = new Set<number>();
  return filas.filter((f) => (vistos.has(f.registro_id) ? false : (vistos.add(f.registro_id), true)));
}

/** «Producto aplicado: NPK 15-15-15», «Método de aplicación: Foliar», «Cantidad aplicada: 3,8 kg». */
export function describir(l: Record<string, unknown> & { tipo_tarea_id: number }, campos: Campo[]) {
  return campos
    .filter((c) => c.tipo_tarea_id === l.tipo_tarea_id && !c.campo.startsWith('fecha'))
    .map((c) => {
      const v = l[c.campo];
      if (v === null || v === undefined || v === '') return null;
      const opcion = c.opciones?.find((o) => o.valor === v)?.etiqueta;
      const texto = opcion ?? (typeof v === 'number' ? numero(v) : String(v));
      // «u» (unidades) no aporta nada al cliente: «Plantas tratadas: 8».
      const unidad = c.unidad && c.unidad !== 'u' && !opcion ? ` ${c.unidad}` : '';
      return `${c.etiqueta}: ${texto}${unidad}`;
    })
    .filter((x): x is string => x !== null);
}

/** Los tipos de tarea se guardaron sin tildes; para el cliente se muestran bien escritos. */
const TILDES: Record<string, string> = {
  fertilizacion: 'Fertilización',
  polinizacion: 'Polinización',
  floracion: 'Floración',
  fructificacion: 'Fructificación',
  'inspeccion fitosanitaria': 'Inspección fitosanitaria',
  'preparacion del suelo': 'Preparación del suelo',
  'control de malezas': 'Control de malezas',
  'control fitosanitario': 'Control fitosanitario',
  'tratamiento fitosanitario': 'Tratamiento fitosanitario',
  'embolsado de frutos': 'Embolsado de frutos',
};
export const nombreLabor = (n: string) => TILDES[n.trim().toLowerCase()] ?? n.trim();

type Evento = {
  id: number; tipo_evento: string; afectacion_id: number | null; fecha: string; severidad: string | null; estado: string;
  resultado: string | null; dosis: number | null; dosis_unidad: string | null; tipo: string | null;
  nombre_comun: string | null; nombre_cientifico: string | null; insumo: string | null;
};

/** Agrupa los eventos por afectación: detección → tratamientos → seguimientos. */
export function casos(eventos: Evento[]): CasoSanidad[] {
  const raices = new Map<number, CasoSanidad>();
  for (const e of eventos.filter((x) => x.tipo_evento === 'DETECCION')) {
    raices.set(e.id, {
      tipo: e.tipo ?? 'AFECTACION',
      nombre: e.nombre_comun ?? 'Afectación sin identificar',
      nombre_cientifico: e.nombre_cientifico,
      severidad: e.severidad,
      fecha_deteccion: e.fecha,
      validado: e.estado === 'VALIDADO',
      tratamientos: [],
      seguimientos: [],
    });
  }
  for (const e of eventos) {
    const caso = e.afectacion_id ? raices.get(e.afectacion_id) : undefined;
    if (!caso) continue; // un tratamiento sin su detección en el periodo no se puede explicar al cliente
    if (e.tipo_evento === 'TRATAMIENTO') {
      caso.tratamientos.push({
        fecha: e.fecha,
        producto: e.insumo ?? e.nombre_comun ?? 'Producto no indicado',
        dosis: e.dosis != null ? `${numero(e.dosis)} ${e.dosis_unidad ?? ''}`.trim() : null,
      });
    } else if (e.tipo_evento === 'SEGUIMIENTO') {
      caso.seguimientos.push({ fecha: e.fecha, resultado: e.resultado ? (ETIQUETA_RESULTADO[e.resultado] ?? e.resultado) : null, severidad: e.severidad });
    }
  }
  const ordenar = <T extends { fecha: string }>(xs: T[]) => xs.sort((a, b) => a.fecha.localeCompare(b.fecha));
  return [...raices.values()]
    .map((c) => ({ ...c, tratamientos: ordenar(c.tratamientos), seguimientos: ordenar(c.seguimientos) }))
    .sort((a, b) => a.fecha_deteccion.localeCompare(b.fecha_deteccion));
}

function restarMeses(fecha: string, meses: number) {
  const d = new Date(`${fecha}T00:00:00Z`);
  const dia = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - meses);
  const ultimo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(dia, ultimo));
  return d.toISOString().slice(0, 10);
}
