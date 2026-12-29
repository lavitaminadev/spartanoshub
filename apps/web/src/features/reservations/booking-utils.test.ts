import { describe, expect, it } from 'vitest';
import { imageOverlayAlpha, leerOcasiones, safeDesignChoice, safeNumber, slotDateKey, visible } from './booking-utils';

describe('slotDateKey: el día del calendario en que aparece un horario', () => {
  it('devuelve la misma fecha cuando en UTC y en el local es el mismo día', () => {
    expect(slotDateKey('2026-03-10T15:00:00Z', 'America/Santiago')).toBe('2026-03-10');
  });

  it('usa el día del local aunque en UTC ya sea el siguiente', () => {
    expect(slotDateKey('2026-03-11T01:30:00Z', 'America/Santiago')).toBe('2026-03-10');
  });

  it('el mismo instante cae en otro día si el local está en otra zona', () => {
    expect(slotDateKey('2026-03-11T01:30:00Z', 'Europe/Madrid')).toBe('2026-03-11');
  });

  it('escribe el mes y el día con dos dígitos', () => {
    expect(slotDateKey('2026-01-05T15:00:00Z', 'America/Santiago')).toBe('2026-01-05');
  });
});

describe('leerOcasiones: la grilla de ocasiones que ve el comensal', () => {
  it('lee las ocasiones y recorta los espacios', () => {
    expect(leerOcasiones('[{"titulo":" Cumpleaños ","texto":" Torta "}]')).toEqual([
      { titulo: 'Cumpleaños', texto: 'Torta', imagen: undefined },
    ]);
  });

  it('sin grilla guardada devuelve una lista vacía', () => {
    expect(leerOcasiones(undefined)).toEqual([]);
    expect(leerOcasiones('')).toEqual([]);
  });

  it('con el JSON roto devuelve una lista vacía en vez de romper la página', () => {
    expect(leerOcasiones('[{"titulo":')).toEqual([]);
  });

  it('si lo guardado no es una lista devuelve una lista vacía', () => {
    expect(leerOcasiones('{"titulo":"Cumpleaños"}')).toEqual([]);
  });

  it('descarta los elementos sin título', () => {
    const crudo = '[null, 5, {"titulo":"   "}, {"texto":"sin título"}, {"titulo":"Aniversario"}]';
    expect(leerOcasiones(crudo)).toEqual([
      { titulo: 'Aniversario', texto: undefined, imagen: undefined },
    ]);
  });

  it('muestra como máximo seis ocasiones', () => {
    const ocho = JSON.stringify(Array.from({ length: 8 }, (_, i) => ({ titulo: `Ocasión ${i + 1}` })));
    const leidas = leerOcasiones(ocho);
    expect(leidas).toHaveLength(6);
    expect(leidas[5].titulo).toBe('Ocasión 6');
  });
});

describe('safeNumber: un tamaño del diseño dentro de su rango', () => {
  it('usa el número guardado cuando está dentro del rango', () => {
    expect(safeNumber('120', 96, 32, 240)).toBe(120);
  });

  it('lo lleva al mínimo o al máximo cuando se sale del rango', () => {
    expect(safeNumber('10', 96, 32, 240)).toBe(32);
    expect(safeNumber('500', 96, 32, 240)).toBe(240);
  });

  it('usa el valor por defecto si no hay número o no se puede leer', () => {
    expect(safeNumber(undefined, 96, 32, 240)).toBe(96);
    expect(safeNumber('abc', 96, 32, 240)).toBe(96);
  });
});

describe('safeDesignChoice: una opción del diseño dentro de las permitidas', () => {
  const posiciones = ['left', 'center', 'right'] as const;

  it('usa la opción guardada si está permitida', () => {
    expect(safeDesignChoice('center', posiciones, 'left')).toBe('center');
  });

  it('usa la opción por defecto si la guardada no está permitida o falta', () => {
    expect(safeDesignChoice('diagonal', posiciones, 'left')).toBe('left');
    expect(safeDesignChoice(undefined, posiciones, 'left')).toBe('left');
  });
});

describe('visible: si se muestra una parte de la página', () => {
  it('respeta lo que eligió el restaurante', () => {
    expect(visible('true')).toBe(true);
    expect(visible('false')).toBe(false);
  });

  it('sin elección usa el valor por defecto, que es mostrarla', () => {
    expect(visible(undefined)).toBe(true);
    expect(visible(undefined, false)).toBe(false);
  });
});

describe('imageOverlayAlpha: cuánto oscurece la capa sobre la foto de fondo', () => {
  it('sin valor guardado deja la foto visible al 88 %', () => {
    expect(imageOverlayAlpha(undefined)).toBe(0.12);
  });

  it('foto visible al 100 % no lleva capa, y al 0 % la tapa entera', () => {
    expect(imageOverlayAlpha('100')).toBe(0);
    expect(imageOverlayAlpha('0')).toBe(1);
  });

  it('lleva al rango 0–100 los valores que se salen', () => {
    expect(imageOverlayAlpha('150')).toBe(0);
    expect(imageOverlayAlpha('-20')).toBe(1);
  });
});
