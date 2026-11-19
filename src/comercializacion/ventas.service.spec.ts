import { RpcException } from '@nestjs/microservices';
import { DataSource } from 'typeorm';
import { DatosFinalizarVenta, DatosVenta } from '../common/contrato';
import { VentasService } from './ventas.service';

/**
 * Pruebas de caja blanca del servicio de ventas (Actividad Autónoma 2,
 * Calidad del Software). La base de datos se simula: cada consulta SQL
 * responde según su texto, así se recorren todos los caminos de
 * finalizar(), anular() y de la validación de líneas de crear().
 */
type Fila = Record<string, unknown>;

function simularBase(datos: { estado?: string | null; lineas?: Fila[]; productos?: Fila[]; listado?: Fila[] }) {
  const consultas: { sql: string; params: unknown[] }[] = [];
  const tx = {
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      consultas.push({ sql, params });
      if (sql.includes('FROM ventas WHERE id = $1 FOR UPDATE')) return datos.estado ? [{ estado: datos.estado }] : [];
      if (sql.includes('FROM detalle_ventas WHERE venta_id')) return datos.lineas ?? [];
      if (sql.includes('FROM productos') && sql.includes('FOR UPDATE')) return datos.productos ?? [];
      if (sql.includes('INSERT INTO movimientos')) return [{ id: 99 }];
      if (sql.includes('INSERT INTO ventas')) return [{ id: 10 }];
      if (sql.includes('FROM ventas v')) return datos.listado ?? [];
      if (sql.includes('AT TIME ZONE')) return [{ hoy: '2026-11-15', minimo: '2025-11-15' }];
      return [];
    }),
  };
  const db = { transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)), query: tx.query };
  return { servicio: new VentasService(db as unknown as DataSource), consultas, db };
}

const LINEAS = [
  { producto_id: 1, unidades_sacadas: 7, precio_unitario: '2.50' },
  { producto_id: 3, unidades_sacadas: 2, precio_unitario: '8.00' },
];
const PRODUCTOS = [
  { id: 1, nombre_producto: 'Pulpa de guanábana 500 g', stock_actual: 40, estado: 'ACTIVO', precio_unitario: '2.50' },
  { id: 3, nombre_producto: 'Pulpa familiar 2 kg', stock_actual: 20, estado: 'ACTIVO', precio_unitario: '8.00' },
];
const finalizar = (cambios: Partial<DatosFinalizarVenta> = {}): DatosFinalizarVenta => ({
  id: 1,
  items: [
    { producto_id: 1, vendidas: 6 },
    { producto_id: 3, vendidas: 2 },
  ],
  total_recaudado: 25.5,
  usuario_id: 14,
  ...cambios,
});
const mensaje = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'SIN ERROR';
  } catch (e) {
    const err = (e as RpcException).getError() as { statusCode: number; message: string };
    return `${err.statusCode} ${err.message}`;
  }
};

describe('VentasService.finalizar() — caminos', () => {
  it('C1: recaudado negativo → 400 antes de abrir la transacción', async () => {
    const { servicio, db } = simularBase({ estado: 'EN_CURSO', lineas: LINEAS, productos: PRODUCTOS });
    expect(await mensaje(servicio.finalizar(finalizar({ total_recaudado: -1 })))).toBe('400 Lo recaudado no puede ser negativo');
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it('C2: venta inexistente → 404', async () => {
    const { servicio } = simularBase({ estado: null });
    expect(await mensaje(servicio.finalizar(finalizar()))).toBe('404 La venta no existe');
  });

  it('C3: venta ya finalizada → 409', async () => {
    const { servicio } = simularBase({ estado: 'FINALIZADA' });
    expect(await mensaje(servicio.finalizar(finalizar()))).toMatch(/^409/);
  });

  it('C4: falta un producto de la venta (primera condición verdadera) → 400', async () => {
    const { servicio } = simularBase({ estado: 'EN_CURSO', lineas: LINEAS, productos: PRODUCTOS });
    expect(await mensaje(servicio.finalizar(finalizar({ items: [{ producto_id: 1, vendidas: 6 }] })))).toBe(
      '400 Indica las unidades vendidas de cada producto de la venta',
    );
  });

  it('C5: sobra un producto que no está en la venta (segunda condición verdadera) → 400', async () => {
    const { servicio } = simularBase({ estado: 'EN_CURSO', lineas: LINEAS, productos: PRODUCTOS });
    const items = [...finalizar().items, { producto_id: 9, vendidas: 1 }];
    expect(await mensaje(servicio.finalizar(finalizar({ items })))).toMatch(/^400 Indica las unidades vendidas/);
  });

  it('C6: unidades vendidas decimales → 400', async () => {
    const { servicio } = simularBase({ estado: 'EN_CURSO', lineas: LINEAS, productos: PRODUCTOS });
    const items = [{ producto_id: 1, vendidas: 1.5 }, { producto_id: 3, vendidas: 2 }];
    expect(await mensaje(servicio.finalizar(finalizar({ items })))).toMatch(/^400 Las unidades vendidas deben ser enteros/);
  });

  it('C7: unidades vendidas negativas → 400', async () => {
    const { servicio } = simularBase({ estado: 'EN_CURSO', lineas: LINEAS, productos: PRODUCTOS });
    const items = [{ producto_id: 1, vendidas: -1 }, { producto_id: 3, vendidas: 2 }];
    expect(await mensaje(servicio.finalizar(finalizar({ items })))).toMatch(/^400 Las unidades vendidas deben ser enteros/);
  });

  it('C8: vender más de lo sacado → 400', async () => {
    const { servicio } = simularBase({ estado: 'EN_CURSO', lineas: LINEAS, productos: PRODUCTOS });
    const items = [{ producto_id: 1, vendidas: 8 }, { producto_id: 3, vendidas: 2 }];
    expect(await mensaje(servicio.finalizar(finalizar({ items })))).toBe(
      '400 De «Pulpa de guanábana 500 g» se sacaron 7; no se pueden vender 8',
    );
  });

  it('C9: se vende todo → no hay devolución al inventario', async () => {
    const { servicio, consultas } = simularBase({ estado: 'EN_CURSO', lineas: LINEAS, productos: PRODUCTOS });
    const items = [{ producto_id: 1, vendidas: 7 }, { producto_id: 3, vendidas: 2 }];
    const r = await servicio.finalizar(finalizar({ items, total_recaudado: 33.5 }));
    expect(r).toEqual({ id: 1, total_esperado: 33.5, total_recaudado: 33.5 });
    expect(consultas.some((c) => c.sql.includes('INSERT INTO movimientos'))).toBe(false);
  });

  it('C10: se vende una parte → la diferencia vuelve como ENTRADA por DEVOLUCION', async () => {
    const { servicio, consultas } = simularBase({ estado: 'EN_CURSO', lineas: LINEAS, productos: PRODUCTOS });
    const r = await servicio.finalizar(finalizar());
    expect(r.total_esperado).toBe(31);
    const mov = consultas.find((c) => c.sql.includes('INSERT INTO movimientos'))!;
    expect(mov.params.slice(1, 3)).toEqual(['ENTRADA', 'DEVOLUCION']);
    const detalle = consultas.filter((c) => c.sql.includes('INSERT INTO detalle_movimientos'));
    expect(detalle.map((d) => [d.params[1], d.params[2]])).toEqual([[1, 1]]);
  });

  it('C11 (INC-04 corregido): un producto repetido en la finalización → 400', async () => {
    const { servicio, consultas } = simularBase({ estado: 'EN_CURSO', lineas: [LINEAS[0]], productos: [PRODUCTOS[0]] });
    const items = [{ producto_id: 1, vendidas: 0 }, { producto_id: 1, vendidas: 7 }];
    expect(await mensaje(servicio.finalizar(finalizar({ items, total_recaudado: 17.5 })))).toBe(
      '400 No repitas un producto al finalizar la venta',
    );
    expect(consultas.some((c) => c.sql.includes('UPDATE detalle_ventas SET unidades_vendidas'))).toBe(false);
  });

  it('C12 (INC-02): recaudado muy distinto de lo esperado y sin explicación → 400', async () => {
    const { servicio } = simularBase({ estado: 'EN_CURSO', lineas: LINEAS, productos: PRODUCTOS });
    expect(await mensaje(servicio.finalizar(finalizar({ total_recaudado: 5000 })))).toBe(
      '400 Lo recaudado ($5000.00) difiere en más del 20 % de lo esperado ($31.00); explica la diferencia en la observación',
    );
  });

  it('C13 (INC-02): recaudado distinto pero con observación → se finaliza', async () => {
    const { servicio } = simularBase({ estado: 'EN_CURSO', lineas: LINEAS, productos: PRODUCTOS });
    const r = await servicio.finalizar(finalizar({ total_recaudado: 20, observacion: 'Se hizo descuento por volumen' }));
    expect(r.total_recaudado).toBe(20);
  });
});

describe('VentasService.crear() — condiciones de validarLineas()', () => {
  const venta = (items: DatosVenta['items'], lugar = 'Feria'): DatosVenta => ({ fecha_venta: '2026-11-15', lugar, items, usuario_id: 14 });

  it('sin productos → 400', async () => {
    const { servicio } = simularBase({});
    expect(await mensaje(servicio.crear(venta([])))).toBe('400 Agrega al menos un producto');
  });
  it('unidades 0 → 400', async () => {
    const { servicio } = simularBase({});
    expect(await mensaje(servicio.crear(venta([{ producto_id: 1, cantidad: 0 }])))).toMatch(/^400 Las unidades deben ser enteros/);
  });
  it('unidades decimales → 400', async () => {
    const { servicio } = simularBase({});
    expect(await mensaje(servicio.crear(venta([{ producto_id: 1, cantidad: 2.5 }])))).toMatch(/^400 Las unidades deben ser enteros/);
  });
  it('producto repetido → 400', async () => {
    const { servicio } = simularBase({});
    expect(await mensaje(servicio.crear(venta([{ producto_id: 1, cantidad: 1 }, { producto_id: 1, cantidad: 2 }])))).toBe(
      '400 No repitas un producto en la venta',
    );
  });
  it('lugar vacío (solo espacios) → 400', async () => {
    const { servicio } = simularBase({});
    expect(await mensaje(servicio.crear(venta([{ producto_id: 1, cantidad: 1 }], '   ')))).toBe('400 Indica el lugar o evento de la venta');
  });
  it('más unidades que las existencias → 400', async () => {
    const { servicio } = simularBase({ productos: [PRODUCTOS[0]] });
    expect(await mensaje(servicio.crear(venta([{ producto_id: 1, cantidad: 41 }])))).toBe(
      '400 No hay existencias suficientes de «Pulpa de guanábana 500 g» (hay 40)',
    );
  });
  it('venta válida → sale del inventario como SALIDA por VENTA', async () => {
    const { servicio, consultas } = simularBase({ productos: [PRODUCTOS[0]] });
    consultas.length = 0;
    const r = await servicio.crear(venta([{ producto_id: 1, cantidad: 5 }]));
    expect(r).toEqual({ id: 10 });
    const mov = consultas.find((c) => c.sql.includes('INSERT INTO movimientos'))!;
    expect(mov.params.slice(1, 3)).toEqual(['SALIDA', 'VENTA']);
  });
});

describe('VentasService.anular()', () => {
  it('sin motivo → 400', async () => {
    const { servicio } = simularBase({});
    expect(await mensaje(servicio.anular({ id: 1, motivo: '  ', usuario_id: 14 }))).toBe('400 Indica el motivo de la anulación');
  });
  it('con motivo → todo vuelve al inventario', async () => {
    const { servicio, consultas } = simularBase({ estado: 'EN_CURSO', lineas: LINEAS, productos: PRODUCTOS });
    await servicio.anular({ id: 1, motivo: 'Se suspendió la feria', usuario_id: 14 });
    const detalle = consultas.filter((c) => c.sql.includes('INSERT INTO detalle_movimientos'));
    expect(detalle.map((d) => [d.params[1], d.params[2]])).toEqual([[1, 7], [3, 2]]);
  });
});

describe('VentasService.editar() — ajuste del inventario con la diferencia', () => {
  const datos = (items: DatosVenta['items']): DatosVenta => ({ fecha_venta: '2026-11-15', lugar: 'Feria', items, usuario_id: 14 });

  it('venta finalizada → 409', async () => {
    const { servicio } = simularBase({ estado: 'FINALIZADA' });
    expect(await mensaje(servicio.editar(1, datos([{ producto_id: 1, cantidad: 2 }])))).toMatch(/^409/);
  });
  it('fecha futura → 400', async () => {
    const { servicio } = simularBase({ estado: 'EN_CURSO', lineas: LINEAS, productos: PRODUCTOS });
    const d = { ...datos([{ producto_id: 1, cantidad: 7 }]), fecha_venta: '2026-12-31' };
    expect(await mensaje(servicio.editar(1, d))).toBe('400 La fecha de la venta no puede ser posterior a hoy');
  });
  it('fecha de hace más de un año (INC-03) → 400', async () => {
    const { servicio } = simularBase({ estado: 'EN_CURSO', lineas: LINEAS, productos: PRODUCTOS });
    const d = { ...datos([{ producto_id: 1, cantidad: 7 }]), fecha_venta: '1990-01-01' };
    expect(await mensaje(servicio.editar(1, d))).toBe('400 La fecha de la venta no puede ser anterior a 2025-11-15');
  });
  it('sacar más que lo disponible → 400', async () => {
    const { servicio } = simularBase({ estado: 'EN_CURSO', lineas: LINEAS, productos: PRODUCTOS });
    expect(await mensaje(servicio.editar(1, datos([{ producto_id: 1, cantidad: 48 }, { producto_id: 3, cantidad: 2 }])))).toMatch(
      /^400 No hay existencias suficientes/,
    );
  });
  it('aumentar, quitar y agregar productos → salidas y devoluciones correctas', async () => {
    const otro = { id: 2, nombre_producto: 'Pulpa 1 kg', stock_actual: 10, estado: 'ACTIVO', precio_unitario: '4.00' };
    const { servicio, consultas } = simularBase({ estado: 'EN_CURSO', lineas: LINEAS, productos: [...PRODUCTOS, otro] });
    await servicio.editar(1, datos([{ producto_id: 1, cantidad: 9 }, { producto_id: 2, cantidad: 3 }]));
    const movs = consultas.filter((c) => c.sql.includes('INSERT INTO movimientos')).map((c) => c.params[1]);
    expect(movs).toEqual(['SALIDA', 'ENTRADA']);
    const detalle = consultas.filter((c) => c.sql.includes('INSERT INTO detalle_movimientos')).map((d) => [d.params[1], d.params[2]]);
    expect(detalle).toEqual([[1, 2], [2, 3], [3, 2]]);
  });
  it('agregar un producto inactivo → 400', async () => {
    const inactivo = { id: 2, nombre_producto: 'Pulpa 1 kg', stock_actual: 10, estado: 'INACTIVO', precio_unitario: '4.00' };
    const { servicio } = simularBase({ estado: 'EN_CURSO', lineas: LINEAS, productos: [...PRODUCTOS, inactivo] });
    expect(await mensaje(servicio.editar(1, datos([{ producto_id: 2, cantidad: 1 }])))).toBe('400 «Pulpa 1 kg» está inactivo');
  });
});

describe('VentasService.ventas() y venta()', () => {
  it('arma los filtros en orden y con parámetros', async () => {
    const { servicio, consultas } = simularBase({ listado: [] });
    await servicio.ventas({ estado: 'FINALIZADA', desde: '2026-11-01', hasta: '2026-11-30' });
    expect(consultas[0].sql).toContain('WHERE v.estado = $1 AND v.fecha_venta >= $2 AND v.fecha_venta <= $3');
    expect(consultas[0].params).toEqual(['FINALIZADA', '2026-11-01', '2026-11-30']);
  });
  it('venta inexistente → 404', async () => {
    const { servicio } = simularBase({ listado: [] });
    expect(await mensaje(servicio.venta(77))).toBe('404 La venta no existe');
  });
});
