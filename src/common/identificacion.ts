/**
 * Validación de la cédula y el RUC de Ecuador.
 *
 * - Cédula: 10 dígitos, provincia 01–24 (o 30, ecuatorianos en el exterior),
 *   tercer dígito menor que 6 y dígito verificador por módulo 10.
 * - RUC: 13 dígitos. Persona natural (tercer dígito 0–5): los 10 primeros son
 *   una cédula válida. Entidad pública (6) y sociedad privada (9): provincia y
 *   tercer dígito válidos (el SRI ya no garantiza el módulo 11 en los RUC
 *   nuevos, así que no se exige). El establecimiento no puede ser 000.
 */
const provinciaValida = (id: string) => {
  const p = Number(id.slice(0, 2));
  return (p >= 1 && p <= 24) || p === 30;
};

export function cedulaValida(cedula: string): boolean {
  if (!/^\d{10}$/.test(cedula) || !provinciaValida(cedula) || Number(cedula[2]) >= 6) return false;
  let suma = 0;
  for (let i = 0; i < 9; i++) {
    let d = Number(cedula[i]) * (i % 2 === 0 ? 2 : 1);
    if (d > 9) d -= 9;
    suma += d;
  }
  return (10 - (suma % 10)) % 10 === Number(cedula[9]);
}

export function rucValido(ruc: string): boolean {
  if (!/^\d{13}$/.test(ruc) || !provinciaValida(ruc)) return false;
  const tercero = Number(ruc[2]);
  if (tercero < 6) return cedulaValida(ruc.slice(0, 10)) && ruc.slice(10) !== '000';
  if (tercero === 6) return ruc.slice(9) !== '0000';
  if (tercero === 9) return ruc.slice(10) !== '000';
  return false;
}

export const identificacionValida = (tipo: string, valor: string) =>
  tipo === 'CEDULA' ? cedulaValida(valor) : tipo === 'RUC' ? rucValido(valor) : false;
