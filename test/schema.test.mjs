// Lo que el schema de cada tool dice sin pedir help: qué acciones leen y cuáles escriben, con lo
// obligatorio de params; los topes y el ejemplo de los listados en help; y lo que pesa tools/list.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { definiciones, resumenAcciones, tabla } from '../src/servidor.mjs';
import { validarParams } from '../src/validar.mjs';
import { conectar } from './ayuda.mjs';

// «Leen: list, get(device). Escriben: create(connection).» → { leen: {list: [], get: ['device']}, escriben: {…} }
function leer(descripcion) {
  const out = {};
  for (const [, parte, lista] of descripcion.matchAll(/(Leen|Escriben): ([^.]*)\./g)) {
    out[parte.toLowerCase()] = Object.fromEntries([...lista.matchAll(/(\w+)(?:\(([^)]*)\))?/g)].map(([, n, req]) => [n, req ? req.split(', ') : []]));
  }
  return out;
}

for (const readOnly of [false, true]) {
  test(`${readOnly ? '--read-only: ' : ''}action dice qué acciones leen y cuáles escriben, con sus obligatorios`, () => {
    for (const d of definiciones({ readOnly })) {
      const t = tabla.tools.find((x) => x.name === d.name);
      if (!t) continue;
      const action = d.inputSchema.properties.action;
      const dicho = leer(action.description);
      const visibles = Object.entries(t.actions).filter(([, a]) => !readOnly || a.read_only);
      const esperado = (lectura) => Object.fromEntries(visibles.filter(([, a]) => a.read_only === lectura).map(([n, a]) => [n, a.required]));
      assert.deepEqual(dicho.leen ?? {}, esperado(true), `${d.name}: lecturas`);
      assert.deepEqual(dicho.escriben ?? {}, esperado(false), `${d.name}: escrituras`);
      // Las mismas acciones que el enum, ni una más: en --read-only no aparece ninguna escritura.
      assert.deepEqual(Object.keys({ ...dicho.leen, ...dicho.escriben }).sort(), action.enum.slice(1).sort(), d.name);
      if (readOnly) assert.doesNotMatch(action.description, /Escriben/, d.name);
      assert.match(d.inputSchema.properties.params.description, /help/, d.name);
    }
  });
}

test('resumenAcciones: sin paréntesis lo que no pide nada, y cada parte solo si tiene acciones', () => {
  const r = resumenAcciones({
    list: { read_only: true, required: [] },
    get: { read_only: true, required: ['device'] },
    reserve_username: { read_only: false, required: ['device', 'username'] },
  });
  assert.equal(r, 'Leen: list, get(device). Escriben: reserve_username(device, username). Entre paréntesis, lo obligatorio de params.');
  assert.equal(resumenAcciones({ list: { read_only: true, required: [] } }), 'Leen: list. Entre paréntesis, lo obligatorio de params.');
});

test('cada lectura, llamada solo con los obligatorios que dice el schema, pasa la validación y llega a la API', async () => {
  const { llamar, api } = await conectar({ readOnly: true });
  let n = 0;
  for (const d of definiciones({ readOnly: true })) {
    const t = tabla.tools.find((x) => x.name === d.name);
    if (!t) continue;
    for (const [accion, obligatorios] of Object.entries(leer(d.inputSchema.properties.action.description).leen ?? {})) {
      const a = t.actions[accion];
      const params = Object.fromEntries(obligatorios.map((k) => [k, a.example[k]]));
      const antes = api.pedidos.length;
      const r = await llamar(d.name, { action: accion, params });
      assert.ok(!['invalid_params', 'unknown_params', 'unknown_action'].includes(r.datos?.error), `${d.name}.${accion}: ${r.txt}`);
      assert.equal(api.pedidos.length, antes + 1, `${d.name}.${accion} no llegó a la API`);
      n++;
    }
  }
  assert.equal(n, 141);
});

test('help da el tope de per_page, y los listados sin obligatorios traen un ejemplo con el tamaño de página', async () => {
  const { llamar } = await conectar();
  const tags = await llamar('tags', { action: 'help', params: { action: 'list' } });
  assert.equal(tags.datos.optional.per_page, 'integer ≤ 100 — Elementos por página');
  assert.deepEqual(tags.datos.example, { action: 'list', params: { per_page: 25 } });
  // Sin maximum en la spec, help no inventa un tope.
  const numeros = await llamar('numbers', { action: 'help', params: { action: 'list' } });
  assert.equal(numeros.datos.optional.per_page, 'integer');
  for (const t of tabla.tools) {
    for (const [n, a] of Object.entries(t.actions)) {
      const pagina = ['per_page', 'page_size'].find((k) => a.params[k]?.in === 'query');
      if (pagina) assert.notDeepEqual(a.example, {}, `${t.name}.${n}: sin ejemplo`);
      // Un ejemplo vacío solo queda donde no hay nada obligatorio, y todo ejemplo pasa la validación.
      if (!Object.keys(a.example).length) assert.deepEqual(a.required, [], `${t.name}.${n}`);
      const v = validarParams(a, a.example);
      assert.equal(v.error, undefined, `${t.name}.${n}: ${JSON.stringify(v.error)}`);
    }
  }
});

test('tools/list no crece sin control: ~5.500 tokens con todo, ~3.800 en --read-only', () => {
  const tokens = (readOnly) => Math.round(JSON.stringify(definiciones({ readOnly })).length / 4);
  assert.ok(tokens(false) <= 6000, `todo: ~${tokens(false)} tokens`);
  assert.ok(tokens(true) <= 4200, `solo lectura: ~${tokens(true)} tokens`);
});
