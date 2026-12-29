const test = require('node:test');
const assert = require('node:assert/strict');
const { coloresSueltos } = require('./check-colores.cjs');

test('marca un color escrito sin token', () => {
  assert.deepEqual(coloresSueltos('color: #fdf1f0;'), ['#fdf1f0']);
});

test('no marca el respaldo dentro de var()', () => {
  assert.deepEqual(coloresSueltos('color: var(--soft, #f6f4f5);'), []);
});

test('no marca una línea que solo usa el token', () => {
  assert.deepEqual(coloresSueltos('color: var(--soft);'), []);
});

test('marca una línea con dos colores sueltos', () => {
  assert.deepEqual(coloresSueltos('border: 1px solid #99f6e4; background: #f0fdfa;'), ['#99f6e4', '#f0fdfa']);
});

test('no marca una línea que define un token', () => {
  assert.deepEqual(coloresSueltos(' --text-primary: #1f2937;'), []);
});

