import PDFDocument from 'pdfkit';
import type { Columna, Reporte } from '../common/contrato';

const VERDE = '#1B4332';
const TINTA = '#1F2A24';
const SUAVE = '#5B6B61';
const LINEA = '#CFDDD3';
const FONDO_PAR = '#F1F6F2';

const fecha = (f: string) => {
  const [a, m, d] = f.slice(0, 10).split('-');
  return `${d}/${m}/${a}`;
};

/** Valor de una celda con el formato de su columna. */
export function formatear(valor: unknown, tipo: Columna['tipo']): string {
  if (valor === null || valor === undefined || valor === '') return '—';
  const n = Number(valor);
  switch (tipo) {
    case 'kg':
      return `${n.toLocaleString('es-EC', { maximumFractionDigits: 2 })} kg`;
    case 'usd':
      return `$${n.toFixed(2)}`;
    case 'pct':
      return `${n.toLocaleString('es-EC', { maximumFractionDigits: 2 })} %`;
    case 'numero':
      return n.toLocaleString('es-EC', { maximumFractionDigits: 2 });
    case 'fecha':
      return /^\d{4}-\d{2}-\d{2}/.test(String(valor)) ? fecha(String(valor)) : String(valor);
    default:
      return String(valor);
  }
}

/** Ancho relativo de cada tipo de columna (el texto libre recibe más espacio). */
const PESO: Record<Columna['tipo'], number> = { texto: 2.2, fecha: 1.1, numero: 0.9, kg: 1.1, usd: 1, pct: 1 };

/**
 * Sprint 5: genera el PDF de un reporte (A4 horizontal) con encabezado,
 * resumen, tabla paginada y pie con la fecha de generación y el número de página.
 */
export function reportePdf(r: Reporte, generadoPor: string): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 40, bufferPages: true, info: { Title: r.titulo, Author: 'AgroGestión · Postcosecha' } });
  const partes: Buffer[] = [];
  doc.on('data', (b: Buffer) => partes.push(b));
  const listo = new Promise<Buffer>((ok) => doc.on('end', () => ok(Buffer.concat(partes))));

  const izq = doc.page.margins.left;
  const ancho = doc.page.width - izq - doc.page.margins.right;
  const limite = doc.page.height - doc.page.margins.bottom - 24;

  // Encabezado
  doc.fillColor(VERDE).font('Helvetica-Bold').fontSize(9).text('AGROGESTIÓN · MÓDULO DE POSTCOSECHA', izq, 40, { characterSpacing: 1 });
  doc.fillColor(TINTA).fontSize(20).text(`Reporte: ${r.titulo}`, izq, 54);
  doc.fillColor(SUAVE).font('Helvetica').fontSize(10).text(`Periodo: ${fecha(r.desde)} al ${fecha(r.hasta)}`, izq, 80);

  // Resumen en tarjetas
  let y = 102;
  if (r.resumen.length) {
    const ta = (ancho - (r.resumen.length - 1) * 10) / r.resumen.length;
    r.resumen.forEach((s, i) => {
      const x = izq + i * (ta + 10);
      doc.roundedRect(x, y, ta, 46, 6).fillAndStroke('#E8F2EA', LINEA);
      doc.fillColor(SUAVE).font('Helvetica').fontSize(8).text(s.titulo.toUpperCase(), x + 10, y + 8, { width: ta - 20 });
      doc.fillColor(VERDE).font('Helvetica-Bold').fontSize(14).text(s.valor, x + 10, y + 22, { width: ta - 20, lineBreak: false, ellipsis: true });
    });
    y += 62;
  }

  // Tabla
  const pesos = r.columnas.map((c) => PESO[c.tipo]);
  const total = pesos.reduce((a, b) => a + b, 0);
  const anchos = pesos.map((p) => (p / total) * ancho);
  const alto = 18;
  const derecha = (c: Columna) => c.tipo !== 'texto' && c.tipo !== 'fecha';

  const fila = (valores: string[], opciones: { cabecera?: boolean; par?: boolean; total?: boolean }) => {
    if (opciones.cabecera) doc.rect(izq, y, ancho, alto).fill(VERDE);
    else if (opciones.total) doc.rect(izq, y, ancho, alto).fill('#DCEFE0');
    else if (opciones.par) doc.rect(izq, y, ancho, alto).fill(FONDO_PAR);
    let x = izq;
    valores.forEach((v, i) => {
      const c = r.columnas[i];
      doc
        .fillColor(opciones.cabecera ? '#FFFFFF' : TINTA)
        .font(opciones.cabecera || opciones.total ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(8.5)
        .text(v, x + 5, y + 5, { width: anchos[i] - 10, align: derecha(c) ? 'right' : 'left', lineBreak: false, ellipsis: true });
      x += anchos[i];
    });
    y += alto;
  };
  const cabecera = () => fila(r.columnas.map((c) => c.titulo), { cabecera: true });

  cabecera();
  if (!r.filas.length) {
    doc.fillColor(SUAVE).font('Helvetica-Oblique').fontSize(10).text('No hay datos registrados en este periodo.', izq, y + 10);
    y += 30;
  }
  r.filas.forEach((f, i) => {
    if (y + alto > limite) {
      doc.addPage();
      y = doc.page.margins.top;
      cabecera();
    }
    fila(r.columnas.map((c) => formatear(f[c.clave], c.tipo)), { par: i % 2 === 1 });
  });
  if (r.totales && r.filas.length) {
    if (y + alto > limite) {
      doc.addPage();
      y = doc.page.margins.top;
    }
    fila(
      r.columnas.map((c) => (r.totales![c.clave] === undefined ? '' : c.tipo === 'texto' || c.tipo === 'fecha' ? String(r.totales![c.clave]) : formatear(r.totales![c.clave], c.tipo))),
      { total: true },
    );
  }

  // Pie de cada página
  const generado = new Date(r.generado_at).toLocaleString('es-EC', { timeZone: 'America/Guayaquil' });
  const paginas = doc.bufferedPageRange();
  for (let i = 0; i < paginas.count; i++) {
    doc.switchToPage(paginas.start + i);
    const py = doc.page.height - doc.page.margins.bottom - 10;
    // Sin margen inferior mientras se escribe el pie: si no, pdfkit agrega una página en blanco.
    doc.page.margins.bottom = 0;
    doc.moveTo(izq, py - 4).lineTo(izq + ancho, py - 4).strokeColor(LINEA).stroke();
    doc.fillColor(SUAVE).font('Helvetica').fontSize(8)
      .text(`Generado el ${generado} por ${generadoPor}`, izq, py, { width: ancho / 2, lineBreak: false })
      .text(`Página ${i + 1} de ${paginas.count}`, izq + ancho / 2, py, { width: ancho / 2, align: 'right', lineBreak: false });
  }
  doc.end();
  return listo;
}
