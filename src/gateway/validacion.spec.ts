import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { CrearRecepcionDto, FinalizarVentaDto, FiltrosReporteDto } from './dto';
import { validacionGlobal } from './validacion';

/** Corrección de INC-05 (mensajes contradictorios) e INC-06 (mensajes en inglés). */
const errores = async (tipo: new () => object, cuerpo: unknown) => {
  try {
    await validacionGlobal().transform(cuerpo, { type: 'body', metatype: tipo });
    return [];
  } catch (e) {
    return ((e as BadRequestException).getResponse() as { message: string[] }).message;
  }
};

describe('Validación global de la API Gateway', () => {
  const recepcion = { registro_id: 1, fecha_recepcion: '2026-11-19', peso_recibido: 10, tamano: 'MEDIANO', calidad: 'PRIMERA', perdidas: 0 };

  it('INC-05: un peso no numérico da un solo mensaje, no dos contradictorios', async () => {
    const m = await errores(CrearRecepcionDto, { ...recepcion, peso_recibido: 'abc' });
    expect(m).toEqual(['El peso recibido debe ser un número con hasta 2 decimales']);
  });

  it('INC-06: finalizar una venta con la lista vacía responde en español', async () => {
    const m = await errores(FinalizarVentaDto, { items: [], total_recaudado: 0 });
    expect(m).toEqual(['Indica las unidades vendidas de cada producto de la venta']);
  });

  it('INC-06: reglas sin mensaje propio se traducen (campo anidado)', async () => {
    const m = await errores(FinalizarVentaDto, { items: [{ producto_id: 'x', vendidas: 1 }], total_recaudado: 1 });
    expect(m).toEqual(['Elige el producto']);
    const m2 = await errores(FinalizarVentaDto, { items: [{ producto_id: 1, vendidas: 1 }], total_recaudado: 1, observacion: 5 });
    expect(m2).toEqual(['«observacion» debe ser un texto']);
  });

  it('reportes: fecha con formato incorrecto → mensaje en español', async () => {
    const m = await errores(FiltrosReporteDto, { desde: '19/11/2026' });
    expect(m).toEqual(['La fecha de inicio no es válida']);
  });

  it('datos válidos pasan sin errores', async () => {
    expect(await errores(CrearRecepcionDto, recepcion)).toEqual([]);
  });
});
