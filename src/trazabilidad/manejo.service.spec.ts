import { DataSource } from 'typeorm';
import { casos, describir, ManejoService } from './manejo.service';

/** Manejo del cultivo en la trazabilidad pública: sanidad y labores de las plantas de origen. */
const evento = (e: Record<string, unknown>) => ({
  afectacion_id: null, severidad: null, estado: 'REGISTRADO', resultado: null, dosis: null, dosis_unidad: null,
  tipo: null, nombre_comun: null, nombre_cientifico: null, insumo: null, ...e,
}) as Parameters<typeof casos>[0][number];

describe('casos() — detección, tratamiento y seguimiento', () => {
  it('agrupa por afectación y traduce el resultado', () => {
    const r = casos([
      evento({ id: 1, tipo_evento: 'DETECCION', fecha: '2026-10-14', tipo: 'ENFERMEDAD', nombre_comun: 'Antracnosis', severidad: 'MODERADA', estado: 'VALIDADO' }),
      evento({ id: 3, tipo_evento: 'SEGUIMIENTO', afectacion_id: 1, fecha: '2026-10-22', resultado: 'MEJORO', severidad: 'LEVE' }),
      evento({ id: 2, tipo_evento: 'TRATAMIENTO', afectacion_id: 1, fecha: '2026-10-16', insumo: 'Fungicida cúprico', dosis: 2.5, dosis_unidad: 'g/L' }),
    ]);
    expect(r).toEqual([
      {
        tipo: 'ENFERMEDAD', nombre: 'Antracnosis', nombre_cientifico: null, severidad: 'MODERADA', fecha_deteccion: '2026-10-14', validado: true,
        tratamientos: [{ fecha: '2026-10-16', producto: 'Fungicida cúprico', dosis: '2,5 g/L' }],
        seguimientos: [{ fecha: '2026-10-22', resultado: 'Mejoró', severidad: 'LEVE' }],
      },
    ]);
  });

  it('un tratamiento sin su detección en el periodo no se muestra', () => {
    expect(casos([evento({ id: 2, tipo_evento: 'TRATAMIENTO', afectacion_id: 99, fecha: '2026-10-16' })])).toEqual([]);
  });

  it('sin eventos → sin casos (la página dice que no se registraron plagas ni enfermedades)', () => {
    expect(casos([])).toEqual([]);
  });
});

describe('describir() — datos de cada labor con las etiquetas del módulo agronómico', () => {
  const campos = [
    { tipo_tarea_id: 4, campo: 'fecha_1', etiqueta: 'Fecha de realización', unidad: null, opciones: null },
    { tipo_tarea_id: 4, campo: 'texto_1', etiqueta: 'Producto aplicado', unidad: null, opciones: null },
    { tipo_tarea_id: 4, campo: 'decimal_1', etiqueta: 'Cantidad aplicada', unidad: 'kg', opciones: null },
    { tipo_tarea_id: 4, campo: 'texto_2', etiqueta: 'Método de aplicación', unidad: null, opciones: [{ valor: 'FERTIRRIEGO', etiqueta: 'Fertirriego' }] },
  ];
  it('usa la etiqueta de la opción y la unidad, y omite la fecha y los vacíos', () => {
    const l = { tipo_tarea_id: 4, fecha_1: '2026-09-15', texto_1: 'NPK 15-15-15', decimal_1: 3.8, texto_2: 'FERTIRRIEGO', entero_1: null };
    expect(describir(l, campos)).toEqual(['Producto aplicado: NPK 15-15-15', 'Cantidad aplicada: 3,8 kg', 'Método de aplicación: Fertirriego']);
  });
});

describe('ManejoService.deOrigen()', () => {
  it('una planta que aparece en dos recepciones se consulta una sola vez, con su última cosecha', async () => {
    const query = jest.fn(async () => []);
    const s = new ManejoService({ query } as unknown as DataSource);
    const r = await s.deOrigen([
      { lote_id: 2, planta_id: 7, codigo_lote: 'T001-L2', codigo_planta: 'P7', fecha_cosecha: '2026-10-20' },
      { lote_id: 2, planta_id: 7, codigo_lote: 'T001-L2', codigo_planta: 'P7', fecha_cosecha: '2026-10-25' },
    ]);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ planta: 'P7', fecha_cosecha: '2026-10-25', desde: '2025-10-25', sanidad: [], labores: [] });
    expect((query.mock.calls[0] as unknown[])[1]).toEqual([[2], [7], ['2026-10-25']]);
  });

  it('sin fecha de cosecha no hay nada que consultar', async () => {
    const query = jest.fn();
    const s = new ManejoService({ query } as unknown as DataSource);
    expect(await s.deOrigen([{ lote_id: 2, planta_id: 7, codigo_lote: 'T001-L2', codigo_planta: 'P7', fecha_cosecha: null }])).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });
});
