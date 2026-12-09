// search_docs busca en el índice del portal, y docs/ no ofrece lo que no existe.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { revisarContenido } from '../scripts/docs.mjs';
import { buscar, MAX_LIMITE } from '../src/docs.mjs';
import { conectar } from './ayuda.mjs';

const raiz = new URL('..', import.meta.url).pathname;

test('docs:check pasa: el índice es el anotado y sale del mismo portal que la spec', () => {
  const salida = execFileSync(process.execPath, ['scripts/docs.mjs', '--check'], { cwd: raiz, encoding: 'utf8' });
  assert.match(salida, /al día/);
});

test('el índice no ofrece SDK de PHP ni de Python, ni la base /v1', () => {
  assert.deepEqual(revisarContenido(readFileSync(new URL('../docs/indice.json', import.meta.url), 'utf8')), []);
  assert.equal(revisarContenido('Instala el SDK de PHP con composer require funnelchat/sdk').length, 2);
  assert.equal(revisarContenido('La base es https://api.funnelchat.com/v1').length, 1);
  assert.equal(revisarContenido('Verifica la firma (funciones en Node.js, Python y PHP)').length, 0);
});

test('search_docs encuentra la ventana de 24 horas y el sandbox, con enlaces al portal', () => {
  const v = buscar('ventana de 24 horas plantilla', 3);
  assert.equal(v.results.length, 3);
  assert.ok(v.results.every((r) => r.url.startsWith('https://developers-portal.funnelchat.app/')));
  assert.ok(v.results.some((r) => /24 horas/i.test(r.snippet)));
  const s = buscar('sandbox local');
  assert.ok(s.results.length > 0);
  assert.deepEqual(buscar('de la el').results, []);
});

test('search_docs pesa más el título y los nombres de campo: «formato de teléfono» da primero la sección de phone', () => {
  const t = buscar('formato de teléfono', 5);
  assert.match(t.results[0].title, /^Mandar mensajes › A quién: `phone`/);
  assert.equal(buscar('phone E.164').results[0].title, t.results[0].title);
  // Los sinónimos van en los dos sentidos: «template» encuentra las plantillas y «número» los números.
  assert.match(buscar('template', 1).results[0].title, /^Plantillas de Meta › /);
  assert.match(buscar('número', 1).results[0].title, /número/);
});

test('search_docs avisa con limit_applied cuando recorta el limit, y no lo trae si no lo recorta', async () => {
  const mucho = buscar('mensaje', 99);
  assert.equal(mucho.results.length, MAX_LIMITE);
  assert.equal(mucho.limit_applied, MAX_LIMITE);
  const cinco = buscar('mensaje', 5);
  assert.equal(cinco.results.length, 5);
  assert.equal('limit_applied' in cinco, false);
  assert.equal('limit_applied' in buscar('mensaje'), false);
  const { llamar } = await conectar();
  const r = await llamar('search_docs', { query: 'mensaje', limit: 99 });
  assert.equal(r.isError, false);
  assert.equal(r.datos.results.length, MAX_LIMITE);
  assert.equal(r.datos.limit_applied, MAX_LIMITE);
  assert.equal('limit_applied' in (await llamar('search_docs', { query: 'mensaje', limit: 5 })).datos, false);
});
