const fs = require('node:fs');

const CARPETA = 'apps/web/src/features/reservations';

/** Los CSS de Reservas: los de su carpeta y los dos que viven en styles. */
function archivosCss() {
  const deLaCarpeta = fs.readdirSync(CARPETA)
    .filter((nombre) => nombre.endsWith('.css'))
    .map((nombre) => `${CARPETA}/${nombre}`);

  return [
    ...deLaCarpeta,
    'apps/web/src/styles/reservation-brand.css',
    'apps/web/src/styles/reservation-builder.css',
  ];
}
/** Devuelve los colores hex escritos sin token en una línea de CSS. */
function coloresSueltos(linea) {
  // Definir un token (--nombre: #hex) está permitido: el color tiene nombre.
  if (linea.trim().startsWith('--')) return [];

  // El hex de respaldo dentro de var(--token, #hex) no cuenta: se quita antes de buscar.
  const sinVar = linea.replace(/var\([^)]*\)/g, '');
  // .match(patrón) busca en el texto y devuelve una lista con todo lo que encontró. El patrón describe un color hex y ?? [] devuelve un array vacio si no encontro ningun color suelto
  return sinVar.match(/#[0-9a-f]{3,8}\b/gi) ?? [];
}
/** Recorre los CSS de Reservas y anota dónde está cada color suelto. */
function buscarErrores() {
  const errores = [];

  for (const archivo of archivosCss()) {
    const lineas = fs.readFileSync(archivo, 'utf8').split('\n');

    lineas.forEach((linea, i) => {
      for (const color of coloresSueltos(linea)) {
        errores.push(`${archivo}:${i + 1}  ${color}`);
      }
    });
  }

  return errores;
}
module.exports = { coloresSueltos };
// Solo al ejecutarlo directo: si lo importa la prueba, no debe revisar ni terminar el proceso.
if (require.main === module) {
  const errores = buscarErrores();

  if (errores.length > 0) {
    console.error(`${errores.length} colores sin token en el CSS de Reservas:`);
    errores.forEach((error) => console.error(`- ${error}`));
    process.exit(1);
  }

  console.log('CSS de Reservas: todos los colores usan tokens.');
}
