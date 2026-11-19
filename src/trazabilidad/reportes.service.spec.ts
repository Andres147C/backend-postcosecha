import { RpcException } from '@nestjs/microservices';
import { DataSource } from 'typeorm';
import { ReportesService } from './reportes.service';
import { ManejoService } from './manejo.service';
import { TrazabilidadService } from './trazabilidad.service';

/**
 * Sprint 5, pruebas de caja blanca: validación del periodo, armado de cada
 * reporte (totales y resumen) y la proyección pública del QR. La base se
 * simula: cada consulta responde según su texto.
 */
function simular(filas: Record<string, unknown>[] = []) {
  const consultas: { sql: string; params: unknown[] }[] = [];
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    consultas.push({ sql, params });
    if (sql.includes('AS hasta')) {
      const [desde, hasta] = params as (string | null)[];
      return [{ desde: desde ?? '2026-10-20', hasta: hasta ?? '2026-11-19' }];
    }
    return filas;
  });
  return { servicio: new ReportesService({ query } as unknown as DataSource), consultas };
}

const mensaje = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'SIN ERROR';
  } catch (e) {
    const err = (e as RpcException).getError() as { statusCode: number; message: string };
    return `${err.statusCode} ${err.message}`;
  }
};

describe('ReportesService.generar() — periodo y tipo', () => {
  it('R1: tipo inexistente → 400', async () => {
    const { servicio } = simular();
    expect(await mensaje(servicio.generar({ tipo: 'nada' as never }))).toBe('400 Elige un tipo de reporte válido');
  });
  it('R2: fecha de inicio imposible (2026-13-01) → 400', async () => {
    const { servicio } = simular();
    expect(await mensaje(servicio.generar({ tipo: 'ventas', desde: '2026-13-01' }))).toBe('400 La fecha de inicio no es válida');
  });
  it('R3: 30 de febrero → 400', async () => {
    const { servicio } = simular();
    expect(await mensaje(servicio.generar({ tipo: 'ventas', hasta: '2026-02-30' }))).toBe('400 La fecha de fin no es válida');
  });
  it('R4: fecha de fin anterior a la de inicio → 400', async () => {
    const { servicio } = simular();
    expect(await mensaje(servicio.generar({ tipo: 'ventas', desde: '2026-11-10', hasta: '2026-11-01' }))).toBe(
      '400 La fecha de fin no puede ser anterior a la fecha de inicio',
    );
  });
  it('R5: periodo mayor a 3 años → 400', async () => {
    const { servicio } = simular();
    expect(await mensaje(servicio.generar({ tipo: 'ventas', desde: '2020-01-01', hasta: '2026-11-19' }))).toMatch(/^400 El periodo/);
  });
  it('R6: mismo día como inicio y fin → se acepta (valor límite)', async () => {
    const { servicio, consultas } = simular();
    const r = await servicio.generar({ tipo: 'ventas', desde: '2026-11-19', hasta: '2026-11-19' });
    expect([r.desde, r.hasta]).toEqual(['2026-11-19', '2026-11-19']);
    expect(consultas[1].params).toEqual(['2026-11-19', '2026-11-19']);
  });
  it('R7: sin fechas → últimos 30 días', async () => {
    const { servicio } = simular();
    const r = await servicio.generar({ tipo: 'produccion' });
    expect([r.desde, r.hasta]).toEqual(['2026-10-20', '2026-11-19']);
  });
});

describe('ReportesService — totales y resumen de cada reporte', () => {
  it('producción: suma recibido, pérdidas y útil', async () => {
    const { servicio } = simular([
      { fecha: '2026-10-28', recepciones: 2, kg_recibidos: 60.5, kg_perdidas: 5.5, kg_utiles: 55 },
      { fecha: '2026-10-29', recepciones: 1, kg_recibidos: 40, kg_perdidas: 4, kg_utiles: 36 },
    ]);
    const r = await servicio.generar({ tipo: 'produccion', desde: '2026-10-01', hasta: '2026-10-31' });
    expect(r.totales).toMatchObject({ recepciones: 3, kg_recibidos: 100.5, kg_perdidas: 9.5, kg_utiles: 91 });
    expect(r.resumen[0]).toEqual({ titulo: 'Fruta recibida', valor: '100.5 kg' });
  });
  it('cosecha por lote: % de pérdidas por lote y lote con más fruta útil', async () => {
    const { servicio } = simular([
      { lote: 'L1', cosechas: 1, kg_cosechados: 50, kg_recibidos: 50, kg_perdidas: 5, kg_utiles: 45 },
      { lote: 'L2', cosechas: 2, kg_cosechados: 80, kg_recibidos: 80, kg_perdidas: 4, kg_utiles: 76 },
    ]);
    const r = await servicio.generar({ tipo: 'cosecha_lote' });
    expect(r.filas.map((f) => f.pct_perdidas)).toEqual([10, 5]);
    expect(r.resumen[1].valor).toBe('L2 (76 kg)');
  });
  it('procesamiento: rendimiento global = pulpa / materia prima', async () => {
    const { servicio } = simular([
      { materia_prima: 60, pulpa: 48, unidades: 20 },
      { materia_prima: 40, pulpa: 30, unidades: 10 },
    ]);
    const r = await servicio.generar({ tipo: 'procesamiento' });
    expect(r.totales).toMatchObject({ materia_prima: 100, pulpa: 78, rendimiento: 78, unidades: 30 });
  });
  it('ventas: ingresos y porcentaje vendido de lo sacado', async () => {
    const { servicio } = simular([
      { sacadas: 31, vendidas: 17, devueltas: 14, esperado: 52.5, recaudado: 52.5 },
      { sacadas: 35, vendidas: 26, devueltas: 9, esperado: 104.5, recaudado: 104.5 },
    ]);
    const r = await servicio.generar({ tipo: 'ventas' });
    expect(r.resumen.map((s) => s.valor)).toEqual(['$157.00', '43', '65.15 % de lo sacado']);
  });
  it('ventas sin datos: totales en 0 y sin división entre cero', async () => {
    const { servicio } = simular([]);
    const r = await servicio.generar({ tipo: 'ventas' });
    expect(r.filas).toEqual([]);
    expect(r.resumen[2].valor).toBe('0 % de lo sacado');
  });
  it('almacenamiento: valor del inventario y productos sin existencias', async () => {
    const { servicio } = simular([
      { producto: 'A', existencias: 10, precio: 2.5, valor: 25, entradas: 0, salidas: 0 },
      { producto: 'B', existencias: 0, precio: 8, valor: 0, entradas: 0, salidas: 0 },
    ]);
    const r = await servicio.generar({ tipo: 'almacenamiento' });
    expect(r.resumen.map((s) => s.valor)).toEqual(['10', '$25.00', '1']);
  });
  it('pérdidas: separa kg de la recepción y unidades del inventario', async () => {
    const { servicio } = simular([
      { unidad: 'kg', cantidad: 3.5 },
      { unidad: 'kg', cantidad: 1.5 },
      { unidad: 'unid.', cantidad: 2 },
    ]);
    const r = await servicio.generar({ tipo: 'perdidas' });
    expect(r.resumen.map((s) => s.valor)).toEqual(['5 kg', '2', '3']);
  });
  it('trazabilidad: cuenta los lotes con código QR', async () => {
    const { servicio } = simular([
      { codigo: 'GY8WCDDYWS', unidades: 4 },
      { codigo: null, unidades: 10 },
    ]);
    const r = await servicio.generar({ tipo: 'trazabilidad' });
    expect(r.resumen.map((s) => s.valor)).toEqual(['2', '1 de 2', '14']);
  });
});

describe('TrazabilidadService.publico() — consulta pública del QR', () => {
  const lote = {
    codigo: 'GY8WCDDYWS', producto: 'Pulpa 500 g', presentacion: 'Funda', peso_neto_kg: 0.5, descripcion: null,
    proceso_id: 1, fecha_proceso: '2026-10-28', rendimiento: 80, materia_prima_kg: 60, pulpa_kg: 48, unidades: 4,
  };
  const origen = [
    { codigo_lote: 'T001-L2', nombre_lote: 'Lote 2', codigo_planta: 'P7', fecha_cosecha: '2026-10-21', fecha_recepcion: '2026-10-28', tamano: 'MEDIANO', calidad: 'PRIMERA', kg: 7.3 },
    { codigo_lote: 'T001-L2', nombre_lote: 'Lote 2', codigo_planta: 'P9', fecha_cosecha: '2026-10-20', fecha_recepcion: '2026-10-28', tamano: 'GRANDE', calidad: 'PRIMERA', kg: 42.7 },
  ];
  const servicio = () =>
    new TrazabilidadService(
      { query: jest.fn(async (sql: string) => (sql.includes('FROM codigos_qr q') ? [lote] : origen)) } as unknown as DataSource,
      { deOrigen: jest.fn(async () => []) } as unknown as ManejoService,
    );

  it('código con caracteres no permitidos → 404 sin consultar la base', async () => {
    expect(await mensaje(servicio().publico('ABC-123'))).toBe('404 El código no existe');
  });
  it('código en minúsculas → se normaliza y responde', async () => {
    const r = await servicio().publico('gy8wcddyws');
    expect(r.codigo).toBe('GY8WCDDYWS');
  });
  it('no expone ids internos ni datos de usuarios; da el rango de cosecha', async () => {
    const r = await servicio().publico('GY8WCDDYWS');
    expect(r).not.toHaveProperty('proceso_id');
    expect(r).not.toHaveProperty('materia_prima_kg');
    expect([r.cosecha_desde, r.cosecha_hasta]).toEqual(['2026-10-20', '2026-10-21']);
    expect(Object.keys(r.origen[0]).sort()).toEqual(['calidad', 'fecha_cosecha', 'fecha_recepcion', 'kg', 'lote', 'nombre_lote', 'planta', 'tamano']);
  });
});
