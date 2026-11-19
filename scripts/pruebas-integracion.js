// Sprint 5: pruebas de integración entre la API Gateway, los microservicios (TCP) y el login compartido.
const path = require('path'), fs = require('fs'), http = require('http');
// Uso (con los servicios levantados y compilado con yarn build): node scripts/pruebas-integracion.js
const base = path.resolve(__dirname, '..');
const salida = process.cwd();
const { ClientProxyFactory, Transport } = require(path.join(base, 'node_modules/@nestjs/microservices'));
const { firstValueFrom, timeout } = require(path.join(base, 'node_modules/rxjs'));
const { enviar } = require(path.join(base, 'dist/gateway/enviar.js'));
const cliente = (port) => ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port } });
const get = (url, headers = {}) => new Promise((ok) => http.get(url, { headers }, (r) => { let b = ''; r.on('data', (d) => (b += d)); r.on('end', () => ok({ status: r.statusCode, tipo: r.headers['content-type'], cuerpo: b })); }).on('error', (e) => ok({ status: 0, cuerpo: e.message })));
const casos = [];
const caso = (id, desc, esperado, obtenido, ok) => { casos.push({ id, desc, esperado, obtenido, resultado: ok ? 'Pasó' : 'Falló' }); console.log(`${ok ? 'OK ' : 'FAL'} ${id} ${desc} → ${obtenido}`); };
(async () => {
  const micro = [['IN-01', 'recepción', 3009, 'recepcion.catalogos', {}], ['IN-02', 'procesamiento', 3010, 'inventario.productos', {}], ['IN-03', 'comercialización', 3011, 'comercializacion.ventas', {}], ['IN-04', 'trazabilidad', 3012, 'trazabilidad.lotes', {}]];
  for (const [id, nombre, port, patron, datos] of micro) {
    const c = cliente(port);
    try { const r = await firstValueFrom(c.send(patron, datos).pipe(timeout(5000))); caso(id, `Gateway → microservicio de ${nombre} (TCP ${port}, «${patron}»)`, 'Responde con datos', `Respondió (${Array.isArray(r) ? r.length + ' registros' : 'objeto'})`, true); }
    catch (e) { caso(id, `Gateway → microservicio de ${nombre}`, 'Responde con datos', JSON.stringify(e), false); }
    c.close();
  }
  const c = cliente(3012);
  try { await firstValueFrom(c.send('reportes.generar', { tipo: 'ventas', desde: '2026-11-10', hasta: '2026-11-01' })); caso('IN-05', 'Error de negocio del microservicio', '400', 'sin error', false); }
  catch (e) { caso('IN-05', 'Error de negocio del microservicio llega a la Gateway con su código', '400 con el mensaje del servicio', `${e.statusCode} ${e.message}`, e.statusCode === 400); }
  c.close();
  const caido = cliente(3999);
  try { await enviar(caido, 'reportes', 'reportes.generar', {}); caso('IN-06', 'Microservicio caído', '503', 'sin error', false); }
  catch (e) { caso('IN-06', 'Microservicio que no responde (puerto 3999)', '503 «El servicio … no responde»', `${e.getStatus()} ${e.message}`, e.getStatus() === 503); }
  caido.close();
  let r = await get('http://localhost:3008/publico/trazabilidad/GY8WCDDYWS');
  caso('IN-07', 'Consulta pública del QR sin sesión (Gateway → trazabilidad)', '200 con producto y origen', `${r.status} ${JSON.parse(r.cuerpo).producto ?? ''}`, r.status === 200);
  r = await get('http://localhost:3008/publico/trazabilidad/AAAAAAAAAA');
  caso('IN-08', 'Código QR inexistente', '404 «El código no existe»', `${r.status} ${JSON.parse(r.cuerpo).message}`, r.status === 404);
  r = await get('http://localhost:3008/postcosecha/reportes/ventas');
  caso('IN-09', 'Reporte sin sesión (Gateway → login compartido)', '401', `${r.status} ${JSON.parse(r.cuerpo).message}`, r.status === 401);
  r = await get('http://localhost:3008/postcosecha/reportes/ventas/pdf', { Authorization: 'Bearer token-falso' });
  caso('IN-10', 'PDF con un token falso (backend-login lo rechaza)', '401', `${r.status} ${JSON.parse(r.cuerpo).message}`, r.status === 401);
  fs.writeFileSync(path.join(salida, 'integracion.json'), JSON.stringify(casos, null, 2));
  process.exit(0);
})();
