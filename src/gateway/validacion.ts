import { BadRequestException, ValidationError, ValidationPipe } from '@nestjs/common';

/**
 * Mensajes en español para las reglas de class-validator que no tienen un
 * mensaje propio en los DTO (INC-06: antes salían en inglés, por ejemplo
 * «items must contain at least 1 elements»).
 */
const GENERICOS: Record<string, (campo: string) => string> = {
  isInt: (c) => `«${c}» debe ser un número entero`,
  isNumber: (c) => `«${c}» debe ser un número`,
  isPositive: (c) => `«${c}» debe ser mayor que 0`,
  min: (c) => `«${c}» es menor que el mínimo permitido`,
  max: (c) => `«${c}» es mayor que el máximo permitido`,
  isString: (c) => `«${c}» debe ser un texto`,
  minLength: (c) => `«${c}» es demasiado corto`,
  maxLength: (c) => `«${c}» es demasiado largo`,
  isDateString: (c) => `«${c}» no es una fecha válida (AAAA-MM-DD)`,
  isIn: (c) => `«${c}» no tiene un valor permitido`,
  isBoolean: (c) => `«${c}» debe ser verdadero o falso`,
  isArray: (c) => `«${c}» debe ser una lista`,
  arrayMinSize: (c) => `Agrega al menos un elemento en «${c}»`,
  arrayMaxSize: (c) => `«${c}» tiene demasiados elementos`,
  isEmail: (c) => `«${c}» no es un correo válido`,
  matches: (c) => `«${c}» no tiene el formato esperado`,
  whitelistValidation: (c) => `El campo «${c}» no está permitido`,
};

/** Un mensaje por defecto de class-validator está en inglés: empieza con el nombre del campo. */
const esPorDefecto = (mensaje: string, campo: string) =>
  mensaje.startsWith(`${campo} `) || mensaje.startsWith(`property ${campo} `) || /^each value in /.test(mensaje);

/**
 * Orden en que se elige el mensaje de un campo: primero el tipo de dato.
 * Con «abc» como peso fallan isNumber, isPositive y max; solo tiene sentido
 * decir que no es un número.
 */
const PRIORIDAD = ['whitelistValidation', 'isDefined', 'isArray', 'isString', 'isNumber', 'isInt', 'isBoolean', 'isDateString', 'isIn', 'isEmail', 'matches', 'arrayMinSize', 'minLength', 'isPositive', 'min'];
const orden = (regla: string) => {
  const i = PRIORIDAD.indexOf(regla);
  return i === -1 ? PRIORIDAD.length : i;
};

/** Un solo mensaje por campo (el de mayor prioridad), recorriendo también los objetos anidados (ítems). */
export function mensajesValidacion(errores: ValidationError[], prefijo = ''): string[] {
  const mensajes: string[] = [];
  for (const e of errores) {
    const campo = prefijo ? `${prefijo}.${e.property}` : e.property;
    const restricciones = Object.entries(e.constraints ?? {}).sort(([a], [b]) => orden(a) - orden(b));
    if (restricciones.length) {
      const [regla, mensaje] = restricciones[0];
      const traducir = GENERICOS[regla];
      mensajes.push(esPorDefecto(mensaje, e.property) && traducir ? traducir(e.property) : mensaje);
    }
    if (e.children?.length) mensajes.push(...mensajesValidacion(e.children, campo));
  }
  return mensajes;
}

/**
 * Validación global de la API Gateway.
 * INC-05: un solo mensaje por campo, elegido por prioridad (con «abc» como
 * peso salían «es demasiado grande» y «debe ser mayor que 0» a la vez).
 */
export const validacionGlobal = () =>
  new ValidationPipe({
    whitelist: true,
    transform: true,
    exceptionFactory: (errores) => new BadRequestException(mensajesValidacion(errores)),
  });
