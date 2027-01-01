// Lo que no se deshace, el modo de solo lectura, las annotations, status y las respuestas largas.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { normalizarBase, baseDelEntorno } from '../src/base.mjs';
import { definiciones, preguntaCorta, recortar, tabla, VERSION } from '../src/servidor.mjs';
import { apiFalsa, conectar } from './ayuda.mjs';

const acciones = tabla.tools.flatMap((t) => Object.entries(t.actions).map(([n, a]) => ({ tool: t, nombre: n, a })));

test('lo que no se deshace no sale sin confirm, y el error pide preguntarle a la persona', async () => {
  const { llamar, api } = await conectar({ api: apiFalsa(() => ({ status: 200, body: { deleted: 1 } })) });
  const r = await llamar('contacts', { action: 'delete', params: { contactIds: ['ctc_AAOzYSKDiqHT4hM8LdPB8Ut'] } });
  assert.equal(r.datos.error, 'confirmation_required');
  assert.match(r.datos.message, /pregúntale si quiere seguir/);
  assert.match(r.datos.message, /se borran todos los de la cuenta/);
  assert.doesNotMatch(r.datos.message, /[Rr]epite la llamada/);
  assert.equal(r.datos.ask, '¿Confirmas borrar contactos? No se puede deshacer.');
  assert.equal(api.pedidos.length, 0);
  // confirm dentro de params no vale: es un parámetro que delete no tiene.
  const dentro = await llamar('contacts', { action: 'delete', params: { contactIds: ['ctc_AAOzYSKDiqHT4hM8LdPB8Ut'], confirm: true } });
  assert.equal(dentro.datos.error, 'unknown_params');
  const ok = await llamar('contacts', { action: 'delete', params: { contactIds: ['ctc_AAOzYSKDiqHT4hM8LdPB8Ut'] }, confirm: true });
  assert.equal(ok.isError, false, ok.txt);
  assert.deepEqual(api.pedidos.map((p) => `${p.method} ${p.path}`), ['POST /api/v1/contacts/delete']);
});

test('un WhatsApp no sale sin confirm: el error dice qué se manda y a quién, y no llama a la API', async () => {
  const { llamar, api } = await conectar({ api: apiFalsa(() => ({ status: 200, body: { message: { id: 'msg_x', status: 'queued' } } })) });
  const dev = 'dev_Ac7Ku7iIZDXJTjdCu0UB1mX';
  const ctc = 'ctc_AAOzYSKDiqHT4hM8LdPB8Ut';
  const envios = [
    ['messages', 'send', { device_id: dev, phone: '5491122334455', text: 'Hola, Ana' }, '¿Mando «Hola, Ana» a 5491122334455?'],
    ['messages', 'send', { device_id: dev, phone: '5491122334455', text: 'Llamó', note: true }, '¿Guardo «Llamó» como nota interna del chat con 5491122334455?'],
    ['messages', 'send_template', { device: dev, template: 'tpl_AlgBF7nTNqV0atiwNuKFmT8', phone: '5491122334455' }, '¿Mando la plantilla tpl_AlgBF7nTNqV0atiwNuKFmT8 a 5491122334455?'],
    ['messages', 'send_contact_card', { contact: ctc, device_id: dev, contact_card_ids: ['ctc_AXpXvekJxkQAxurPveX5pXf'] }, '¿Mando la tarjeta de ctc_AXpXvekJxkQAxurPveX5pXf a ctc_AAOzYSKDiqHT4hM8LdPB8Ut?'],
    ['messages', 'send_to_contact', { contact: ctc, device_id: dev, contact_id: ctc, text: 'Hola' }, `¿Mando «Hola» a ${ctc}?`],
    ['messages', 'forward', { contact: ctc, message: 'msg_As2pkZIkjmvC3nnoiFlYfDo', targets: [{ contact_id: 'ctc_AXpXvekJxkQAxurPveX5pXf', device_id: dev }] }, '¿Mando el mensaje msg_As2pkZIkjmvC3nnoiFlYfDo a ctc_AXpXvekJxkQAxurPveX5pXf?'],
    ['messages', 'send_form', { contact: ctc, form_id: 'frm_Ah1b2c3d4e5f6g7h8i9j0kL', device_id: dev }, `¿Mando el formulario frm_Ah1b2c3d4e5f6g7h8i9j0kL a ${ctc}?`],
    ['groups', 'send_message', { group: '120363041234567890', device_id: dev, type: 'text', text: 'Mañana a las 19:00' }, '¿Mando «Mañana a las 19:00» al grupo 120363041234567890?'],
  ];
  for (const [tool, accion, params, ask] of envios) {
    const r = await llamar(tool, { action: accion, params });
    assert.equal(r.datos.error, 'confirmation_required', `${tool}.${accion}: ${r.txt.slice(0, 200)}`);
    assert.equal(r.datos.ask, ask, `${tool}.${accion}`);
    assert.match(r.datos.message, /no se puede deshacer\. .+WhatsApp.+pregúntale si quiere seguir/);
    // Un confirm que no es true tampoco vale.
    for (const confirm of [false, 'true', 1]) {
      assert.equal((await llamar(tool, { action: accion, params, confirm })).datos.error, 'confirmation_required', `${tool}.${accion} confirm ${confirm}`);
    }
  }
  // La pregunta nombra lo que se manda aunque venga con texto: el formulario, el archivo; y no se alarga.
  const a = (tool, n) => tabla.tools.find((x) => x.name === tool).actions[n];
  assert.equal(preguntaCorta(a('messages', 'send_form'), { contact_id: ctc, form_id: 'frm_1', text: 'Completa esto' }), `¿Mando el formulario frm_1 con «Completa esto» a ${ctc}?`);
  assert.equal(preguntaCorta(a('messages', 'send'), { phone: '1', text: 'Mira', file: 'https://x.com/f.pdf' }), '¿Mando «Mira» y el archivo https://x.com/f.pdf a 1?');
  assert.equal(preguntaCorta(a('messages', 'send'), { phone: '1', text: '   ' }), '¿Mando el mensaje a 1?');
  assert.equal(preguntaCorta(a('messages', 'forward'), { message_id: 'msg_1', targets: [] }), '¿Mando el mensaje msg_1?');
  const muchos = Array.from({ length: 30 }, (_, i) => ({ contact_id: `ctc_${i}`, device_id: dev }));
  assert.equal(preguntaCorta(a('messages', 'forward'), { message_id: 'msg_1', targets: muchos }), '¿Mando el mensaje msg_1 a ctc_0, ctc_1, ctc_2 y 27 más?');
  const largo = preguntaCorta(a('messages', 'send'), { phone: '1', text: '😀'.repeat(200) });
  assert.ok(Array.from(largo).length < 100 && !/[\ud800-\udbff](?![\udc00-\udfff])/.test(largo), largo);
  assert.equal(preguntaCorta(a('contacts', 'delete'), {}), '¿Confirmas borrar contactos? No se puede deshacer.');
  const nota = await llamar('messages', { action: 'send', params: { device_id: dev, phone: '5491122334455', text: 'Llamó', note: true } });
  assert.match(nota.datos.message, /nota interna del chat y no le llega al contacto/);
  // confirm dentro de params no es la confirmación: no es un parámetro del envío.
  const dentro = await llamar('messages', { action: 'send', params: { device_id: dev, phone: '5491122334455', text: 'Hola', confirm: true } });
  assert.equal(dentro.datos.error, 'unknown_params');
  assert.equal(api.pedidos.length, 0, 'ningún envío llegó a la API');
  const ok = await llamar('messages', { action: 'send', params: { device_id: dev, phone: '5491122334455', text: 'Hola' }, confirm: true });
  assert.equal(ok.isError, false, ok.txt);
  assert.deepEqual(api.pedidos.map((p) => `${p.method} ${p.path}`), ['POST /api/v1/message/send-message']);
  assert.equal('confirm' in api.pedidos[0].body, false, 'confirm no viaja a la API');
});

test('lo que no envía sigue sin confirm, y un confirm donde nada lo pide no se ignora en silencio', async () => {
  const { llamar, api } = await conectar({ api: apiFalsa(() => ({ status: 200, body: { data: {} } })) });
  const get = await llamar('messages', { action: 'get', params: { contact: 'ctc_AAOzYSKDiqHT4hM8LdPB8Ut', message: 'msg_As2pkZIkjmvC3nnoiFlYfDo' } });
  assert.equal(get.isError, false, get.txt);
  const grupos = await llamar('groups', { action: 'list', params: {} });
  assert.equal(grupos.isError, false, grupos.txt);
  const leido = await llamar('messages', { action: 'mark_read', params: { contact: 'ctc_AAOzYSKDiqHT4hM8LdPB8Ut', message: 'msg_As2pkZIkjmvC3nnoiFlYfDo' } });
  assert.equal(leido.isError, false, leido.txt);
  assert.equal(api.pedidos.length, 3);
  // tickets no tiene nada que pida confirmación: un confirm suelto es un error que lo dice, y no llama.
  const t = await llamar('tickets', { action: 'list', params: {}, confirm: true });
  assert.equal(t.datos.error, 'invalid_arguments');
  assert.match(t.datos.message, /Nada de tickets pide confirmación/);
  const dos = await llamar('tickets', { action: 'list', params: {}, confirm: true, status: 'open' });
  assert.deepEqual(dos.datos.example.params, { status: 'open' }, 'confirm no se sugiere dentro de params');
  assert.equal(api.pedidos.length, 3);
});

test('cada acción que no se deshace tiene su motivo, y ningún ejemplo trae confirm', () => {
  const destructivas = acciones.filter((x) => x.a.destructive);
  assert.ok(destructivas.length >= 25, `solo ${destructivas.length}`);
  for (const { tool, nombre, a } of destructivas) assert.ok(a.destructive_reason?.length > 10, `${tool.name}.${nombre}`);
  for (const { tool, nombre, a } of acciones) assert.equal('confirm' in a.example, false, `${tool.name}.${nombre}`);
  // Los borrados por POST de la validación piden confirmación.
  const clave = (t, n) => tabla.tools.find((x) => x.name === t).actions[n];
  for (const [t, n] of [['contacts', 'delete'], ['tags', 'delete'], ['custom_fields', 'delete'], ['broadcasts', 'cancel'], ['numbers', 'disconnect'], ['webhooks', 'delete']]) {
    assert.equal(clave(t, n).destructive, true, `${t}.${n}`);
  }
  assert.equal(clave('messages', 'remove_reaction').destructive, false);
  // Todo lo que manda un WhatsApp pide confirmación; leer, marcar leído o reaccionar, no.
  for (const [t, n] of [['messages', 'send'], ['messages', 'send_template'], ['messages', 'send_contact_card'], ['messages', 'send_to_contact'], ['messages', 'forward'], ['messages', 'send_form'], ['groups', 'send_message']]) {
    assert.equal(clave(t, n).destructive, true, `${t}.${n}`);
    assert.equal(clave(t, n).sends, true, `${t}.${n}`);
  }
  for (const [t, n] of [['messages', 'get'], ['messages', 'mark_read'], ['messages', 'react'], ['groups', 'list'], ['groups', 'import'], ['tickets', 'create']]) {
    assert.equal(clave(t, n).destructive, false, `${t}.${n}`);
  }
});

test('confirmation_required trae en ask una pregunta corta para la persona, en cada acción que no se deshace y no envía', async () => {
  const { llamar, api } = await conectar();
  // Los envíos dicen qué se manda y a quién: los prueba «un WhatsApp no sale sin confirm».
  for (const { tool, nombre, a } of acciones.filter((x) => x.a.destructive && !x.a.sends)) {
    const r = await llamar(tool.name, { action: nombre, params: a.example });
    assert.equal(r.datos.error, 'confirmation_required', `${tool.name}.${nombre}: ${r.txt.slice(0, 200)}`);
    assert.match(r.datos.ask, a.bulk ? /^¿Confirmas .+\?$/ : /^¿Confirmas [a-záéíóúñ][^?]*\? No se puede deshacer\.$/, `${tool.name}.${nombre}`);
    assert.ok(r.datos.ask.length <= 80, `${tool.name}.${nombre}: ${r.datos.ask}`);
  }
  assert.equal(api.pedidos.length, 0);
});

test('help de una acción que no se deshace lo dice, sin confirm en el ejemplo', async () => {
  const { llamar } = await conectar();
  const r = await llamar('webhooks', { action: 'help', params: { action: 'delete' } });
  assert.match(r.datos.confirm, /No se puede deshacer\. El webhook se borra con su historial/);
  assert.deepEqual(Object.keys(r.datos.example), ['action', 'params']);
  const lista = await llamar('webhooks', { action: 'help' });
  assert.match(lista.datos.actions.delete, /\[no se deshace\]/);
});

test('annotations honestas: readOnlyHint solo en tools de lecturas, destructiveHint donde algo no se deshace', () => {
  const defs = definiciones();
  assert.equal(defs.length, 20);
  for (const d of defs) {
    const t = tabla.tools.find((x) => x.name === d.name);
    if (!t) {
      assert.equal(d.annotations.readOnlyHint, true, d.name);
      continue;
    }
    const as = Object.values(t.actions);
    if (as.every((a) => a.read_only)) assert.deepEqual(d.annotations, { title: t.title, readOnlyHint: true });
    else {
      assert.equal(d.annotations.readOnlyHint, undefined, d.name);
      assert.equal(d.annotations.destructiveHint, as.some((a) => a.destructive), d.name);
    }
    assert.equal('confirm' in d.inputSchema.properties, as.some((a) => a.destructive), d.name);
  }
  assert.equal(defs.find((d) => d.name === 'search_docs').annotations.openWorldHint, false);
  // Los tools que mandan WhatsApp: el cliente MCP pide aprobación y el schema trae confirm.
  for (const n of ['messages', 'groups']) {
    const d = defs.find((x) => x.name === n);
    assert.equal(d.annotations.destructiveHint, true, n);
    assert.equal(d.annotations.openWorldHint, undefined, `${n}: sin decirlo vale true`);
    assert.equal(d.inputSchema.properties.confirm.type, 'boolean', n);
  }
});

test('--read-only: solo lecturas en la lista, y una escritura no llega a la API', async () => {
  const defs = definiciones({ readOnly: true });
  for (const d of defs) {
    assert.equal(d.annotations.readOnlyHint, true, d.name);
    assert.equal('confirm' in (d.inputSchema.properties || {}), false, d.name);
    const t = tabla.tools.find((x) => x.name === d.name);
    for (const n of d.inputSchema.properties?.action?.enum?.slice(1) || []) assert.equal(t.actions[n].read_only, true, `${d.name}.${n}`);
  }
  const { llamar, api, client } = await conectar({ readOnly: true });
  assert.match(client.getInstructions(), /solo lectura/);
  const r = await llamar('messages', { action: 'send', params: { device_id: 'dev_Ac7Ku7iIZDXJTjdCu0UB1mX', phone: '5491122334455', text: 'Hola' } });
  assert.equal(r.datos.error, 'read_only');
  const b = await llamar('contacts', { action: 'delete', params: { all: true }, confirm: true });
  assert.equal(b.datos.error, 'read_only');
  const l = await llamar('broadcasts', { action: 'search_contacts', params: {} });
  assert.notEqual(l.datos.error, 'read_only', 'un POST que solo lee sigue');
  // El QR es un GET, pero la spec lo marca con x-fc-access write: da el control del número.
  const qr = await llamar('numbers', { action: 'get_qr', params: { device: 'dev_Ac7Ku7iIZDXJTjdCu0UB1mX' } });
  assert.equal(qr.datos.error, 'read_only');
  assert.ok(api.pedidos.every((p) => p.method === 'GET' || p.path === '/api/v1/broadcasts/contacts'));
  assert.equal(api.pedidos.some((p) => p.path.endsWith('/qr')), false);
});

test('las instrucciones dicen cómo pedir los datos sin llamadas de más, en modo normal y en solo lectura', async () => {
  for (const readOnly of [false, true]) {
    const { client } = await conectar({ readOnly });
    const t = client.getInstructions();
    const modo = readOnly ? 'solo lectura' : 'normal';
    assert.match(t, /Empieza con status/, modo);
    assert.match(t, /filtra en la propia acción \(búsqueda, etiquetas, fechas, per_page\) en vez de recorrer todas las páginas/, modo);
    assert.match(t, /conteo o un resumen, usa meta\.total o las acciones count_\*, de estadísticas y de métricas/, modo);
    assert.match(t, /no repitas una lectura que ya tienes, salvo lo que cambia \(chats, saldos, estados\), que se lee de nuevo cuando la persona pide lo actual/, modo);
    assert.match(t, /si una llamada se rechaza, corrige los parámetros en vez de repetirla igual/, modo);
    assert.match(t, /429 \(rate_limited\), espera los segundos de retry_after antes de seguir, y si _meta\.rate_limit dice que queda poco, baja el ritmo/, modo);
    // Lo actual se lee cuando hace falta: nada de pedirle que evite los datos en tiempo real.
    assert.doesNotMatch(t, /no (leas|pidas) (de nuevo|otra vez)|evita (leer|los datos)/i, modo);
    assert.match(t, readOnly ? /solo lectura/ : /confirm: true/, modo);
    assert.match(t, /paréntesis indican los params obligatorios/, modo);
    if (!readOnly) assert.match(t, /confirm: true solo después del sí explícito de la persona/);
  }
  // Los nombres que cita existen: per_page es un param de las listas y hay acciones count_*.
  const params = new Set(tabla.tools.flatMap((x) => Object.values(x.actions).flatMap((a) => Object.keys(a.params))));
  assert.ok(params.has('per_page'));
  assert.ok(acciones.some(({ nombre }) => nombre.startsWith('count_')));
});

test('--read-only: lo que le pregunta a Meta y guarda la respuesta no es una lectura', async () => {
  const numeros = tabla.tools.find((t) => t.name === 'numbers').actions;
  const enumSoloLectura = definiciones({ readOnly: true }).find((d) => d.name === 'numbers').inputSchema.properties.action.enum;
  const { llamar, api } = await conectar({ readOnly: true });
  for (const n of ['refresh_health', 'test_capi']) {
    assert.equal(numeros[n].read_only, false, n);
    assert.equal(enumSoloLectura.includes(n), false, n);
    const r = await llamar('numbers', { action: n, params: { device: 'dev_Ac7Ku7iIZDXJTjdCu0UB1mX' } });
    assert.equal(r.datos.error, 'read_only', n);
  }
  assert.ok(enumSoloLectura.includes('get_health'), 'ver la salud sigue');
  assert.equal(api.pedidos.length, 0);
});

test('--read-only: help de una escritura dice read_only, no que la acción no existe', async () => {
  const { llamar, api } = await conectar({ readOnly: true });
  const h = await llamar('messages', { action: 'help', params: { action: 'send' } });
  assert.equal(h.isError, true);
  assert.equal(h.datos.error, 'read_only');
  assert.match(h.datos.message, /messages\.send cambia datos y este servidor es de solo lectura/);
  assert.equal(h.datos.did_you_mean, undefined);
  // Lo mismo que responde la llamada.
  const r = await llamar('messages', { action: 'send', params: { device_id: 'dev_Ac7Ku7iIZDXJTjdCu0UB1mX', phone: '5491122334455', text: 'Hola' } });
  assert.deepEqual(h.datos, r.datos);
  for (const action of ['refresh_health', 'test_capi']) {
    const q = await llamar('numbers', { action: 'help', params: { action } });
    assert.equal(q.datos.error, 'read_only', action);
  }
  // params.action que no es un texto no se convierte en el nombre de una acción.
  const lista = await llamar('messages', { action: 'help', params: { action: ['send'] } });
  assert.equal(lista.datos.error, 'invalid_params');
  // Lo que no existe sigue sin existir, y el help de una lectura sigue.
  const no = await llamar('messages', { action: 'help', params: { action: 'sned' } });
  assert.equal(no.datos.error, 'unknown_action');
  const constructor = await llamar('messages', { action: 'help', params: { action: 'constructor' } });
  assert.equal(constructor.datos.error, 'unknown_action');
  const lect = await llamar('numbers', { action: 'help', params: { action: 'get_health' } });
  assert.equal(lect.isError, false, lect.txt);
  assert.equal(lect.datos.action, 'get_health');
  assert.equal(api.pedidos.length, 0);
  // Sin --read-only, el help de la escritura da sus parámetros.
  const { llamar: llamarTodo } = await conectar();
  const todo = await llamarTodo('messages', { action: 'help', params: { action: 'send' } });
  assert.equal(todo.isError, false, todo.txt);
  assert.equal(todo.datos.action, 'send');
});

test('cada GET que la spec marca con x-fc-access write queda fuera de --read-only', () => {
  const spec = JSON.parse(readFileSync(new URL('../spec/funnelchat.json', import.meta.url), 'utf8'));
  const escritura = new Set(
    Object.entries(spec.paths).flatMap(([ruta, it]) => (it.get?.['x-fc-access'] === 'write' ? [ruta] : [])),
  );
  assert.ok(escritura.has('/api/v1/devices/{device}/qr'));
  for (const { tool, nombre, a } of acciones) if (a.method === 'GET' && escritura.has(a.path)) assert.equal(a.read_only, false, `${tool.name}.${nombre}`);
});

test('status en --read-only no manda a pedir el QR', async () => {
  const api = apiFalsa((p) => ({ status: 200, body: p.path === '/api/v1/devices' ? { data: [{ id: 'dev_Ac7Ku7iIZDXJTjdCu0UB1mX', connected: 0 }] } : { data: [] } }));
  const { llamar } = await conectar({ api, readOnly: true });
  const r = await llamar('status');
  assert.doesNotMatch(r.datos.next_step, /get_qr/);
  assert.match(r.datos.next_step, /panel/);
});

test('status: un 404 de ruta culpa a la URL base, no a la clave', async () => {
  const api = apiFalsa(() => ({ status: 404, body: { error: 'route_not_found', message: 'La ruta no existe en la API.' } }));
  const { llamar } = await conectar({ api });
  const r = await llamar('status');
  assert.equal(r.isError, true);
  assert.match(r.datos.next_step, /URL base/);
  assert.doesNotMatch(r.datos.next_step, /clave|permiso/i);
  assert.equal(r.datos.server.version, VERSION);
});

test('status: 401 dice que la clave no vale; 403 en números habla de permisos', async () => {
  let r = await (await conectar({ api: apiFalsa(() => ({ status: 401, body: { error: 'unauthenticated', message: 'Falta la API key o no es válida.' } })) })).llamar('status');
  assert.equal(r.isError, true);
  assert.match(r.datos.next_step, /clave no es válida/);
  const api = apiFalsa((p) => (p.path === '/api/v1/devices' ? { status: 403, body: { error: 'forbidden' } } : { status: 200, body: { data: [] } }));
  r = await (await conectar({ api })).llamar('status');
  assert.equal(r.isError, false);
  assert.match(r.datos.next_step, /permiso/);
});

test('status con números conectados y sin webhooks sugiere crear uno', async () => {
  const api = apiFalsa((p) =>
    p.path === '/api/v1/devices' ? { body: { data: [{ id: 'dev_Ac7Ku7iIZDXJTjdCu0UB1mX', connected: 1, connection: 'qr' }], meta: { total: 1 } } } : { body: { data: [] } },
  );
  const { llamar } = await conectar({ api });
  const r = await llamar('status');
  assert.equal(r.datos.numbers.connected, 1);
  assert.match(r.datos.next_step, /webhooks action=create/);
});

// #2349: un número oficial (coexistence o dedicated) responde 422 window_closed al texto libre a un
// teléfono nuevo; status no lo sugiere por ahí.
const OFICIAL = 'dev_Am0fic1a1Num3ro0000000x';
const QR = 'dev_AqrNum3ro0000000000000x';
const conNumeros = (data) =>
  apiFalsa((p) =>
    p.path === '/api/v1/devices'
      ? { body: { data } }
      : p.path === '/api/v1/webhooks'
        ? { body: { data: [{ id: 'wh_1', status: 'active', events: ['message.received'] }] } }
        : { body: { data: {} } },
  );

test('status: con un oficial primero y un QR, el texto libre va por el QR', async () => {
  const api = conNumeros([
    { id: OFICIAL, connected: 1, connection: 'dedicated', provider: 2 },
    { id: QR, connected: 1, connection: 'qr', provider: 1 },
  ]);
  const r = await (await conectar({ api })).llamar('status');
  assert.match(r.datos.next_step, new RegExp(`por ${QR} \\(connection qr\\): messages action=send params\\.device_id=${QR},`));
  assert.doesNotMatch(r.datos.next_step, new RegExp(`action=send params\\.device_id=${OFICIAL}`));
  assert.match(r.datos.next_step, new RegExp(`oficial ${OFICIAL}.*plantilla.*send_template params\\.device_id=${OFICIAL}`));
});

test('status: con solo números oficiales sugiere la plantilla, no texto libre', async () => {
  for (const d of [
    { id: OFICIAL, connected: 1, connection: 'dedicated', provider: 2 },
    { id: OFICIAL, connected: true, connection: 'coexistence', provider: 2 },
    // Un número antiguo sin connection: provider 2 es Meta.
    { id: OFICIAL, connected: 1, connection: null, provider: 2 },
  ]) {
    const r = await (await conectar({ api: conNumeros([d, { id: QR, connected: 0, connection: 'qr' }]) })).llamar('status');
    const paso = r.datos.next_step;
    assert.match(paso, new RegExp(`messages action=send_template params\\.device_id=${OFICIAL}`), d.connection);
    assert.match(paso, /plantilla aprobada/);
    assert.match(paso, /24 h/);
    assert.match(paso, /templates action=list params\.status=APPROVED/);
    assert.doesNotMatch(paso, /action=send params/);
    assert.doesNotMatch(paso, new RegExp(QR));
    if (d.connection) assert.match(paso, new RegExp(`connection ${d.connection}`));
    else assert.doesNotMatch(paso, /connection/);
  }
});

test('status: con solo un QR sigue sugiriendo el texto libre', async () => {
  for (const d of [{ id: QR, connected: 1, connection: 'qr', provider: 1 }, { id: QR, connected: 1 }]) {
    const r = await (await conectar({ api: conNumeros([d]) })).llamar('status');
    assert.match(r.datos.next_step, new RegExp(`^Listo para mandar por ${QR}.*: messages action=send params\\.device_id=${QR},`));
    assert.doesNotMatch(r.datos.next_step, /send_template|oficial/);
  }
});

test('una respuesta larga se recorta sin romper el JSON', () => {
  const grande = { data: Array.from({ length: 500 }, (_, i) => ({ id: `evt_${i}`, texto: 'x'.repeat(200) })), meta: { total: 500 } };
  const t = recortar(grande, 30000);
  const j = JSON.parse(t);
  assert.ok(t.length <= 30000);
  assert.ok(j.data.length > 0 && j.data.length < 500);
  assert.equal(j.truncated.of, 500);
  const obj = JSON.parse(recortar({ texto: 'y'.repeat(50000) }, 30000));
  assert.equal(obj.truncated.characters > 30000, true);
});

// #2340 de Funnelchat: list_events no tiene perPage y el aviso lo sugería; meta perdía la firma de las entregas.
test('el aviso de un recorte solo nombra parámetros de la acción, y meta conserva lo propio de la ruta', async () => {
  const meta = { total: 61, active: 56, envelope_version: 'v1', signature_header: 'X-Funnelchat-Signature', signature_format: 't=<unix>,v1=<hex>' };
  const catalogo = { data: Array.from({ length: 61 }, (_, i) => ({ type: `evento.${i}`, description: 'x'.repeat(700) })), meta };
  const api = apiFalsa((p) => (p.path === '/api/v1/webhooks/events' ? { body: catalogo } : { body: { data: Array.from({ length: 200 }, (_, i) => ({ id: i, nota: 'y'.repeat(300) })), meta: { current_page: 1, total: 200, path: 'http://x', from: 1, to: 200, links: [] } } }));
  const { llamar } = await conectar({ api });

  const eventos = await llamar('webhooks', { action: 'list_events', params: {} });
  assert.ok(eventos.datos.truncated.shown < 61);
  const propios = Object.entries(tabla.tools.find((t) => t.name === 'webhooks').actions.list_events.params).filter(([, d]) => d.in === 'query').map(([k]) => k);
  for (const k of ['perPage', 'per_page']) if (!propios.includes(k)) assert.doesNotMatch(eventos.datos.truncated.hint, new RegExp(k));
  for (const k of propios) assert.match(eventos.datos.truncated.hint, new RegExp(k));
  assert.deepEqual(eventos.datos.meta, meta);

  const contactos = await llamar('contacts', { action: 'list', params: {} });
  assert.match(contactos.datos.truncated.hint, /per_page/);
  assert.deepEqual(contactos.datos.meta, { current_page: 1, total: 200 });
});

test('los listados llegan sin links ni meta.links', async () => {
  const api = apiFalsa(() => ({ body: { data: [{ id: 1 }], links: { next: 'http://x?page=2' }, meta: { current_page: 1, last_page: 3, total: 41, links: [1, 2] } } }));
  const { llamar } = await conectar({ api });
  const r = await llamar('contacts', { action: 'list', params: {} });
  assert.deepEqual(r.datos, { data: [{ id: 1 }], meta: { current_page: 1, last_page: 3, total: 41, next: true }, _meta: { http_status: 200 } });
});

test('un éxito sin cuerpo o con {} dice status y ok: true; si trae datos, llegan tal cual', async () => {
  for (const [status, body] of [[204, undefined], [200, undefined], [200, {}], [202, {}]]) {
    const api = apiFalsa(() => ({ status, body }));
    const { llamar } = await conectar({ api });
    const r = await llamar('contacts', { action: 'delete', params: { contactIds: ['ctc_AAOzYSKDiqHT4hM8LdPB8Ut'] }, confirm: true });
    assert.equal(r.isError, false, r.txt);
    assert.deepEqual(r.datos, { status, ok: true, _meta: { http_status: status } }, `${status} ${JSON.stringify(body)}`);
  }
  const api = apiFalsa(() => ({ body: { deleted: 0 } }));
  const { llamar } = await conectar({ api });
  const r = await llamar('tags', { action: 'delete', params: { tagIds: ['tag_AAOzYSKDiqHT4hM8LdPB8Ut'] }, confirm: true });
  assert.deepEqual(r.datos, { deleted: 0, _meta: { http_status: 200 } });
  // Una lista vacía es una respuesta: no se cambia por ok; va en data para sumarle _meta.
  const vacia = await conectar({ api: apiFalsa(() => ({ body: [] })) });
  assert.deepEqual((await vacia.llamar('tags', { action: 'list', params: {} })).datos, { data: [], _meta: { http_status: 200 } });
});

test('cada pedido lleva la clave y el User-Agent con la versión; un error trae status y el cuerpo de la API', async () => {
  const api = apiFalsa(() => ({ status: 429, body: { error: 'rate_limited', message: 'Espera.' }, headers: { 'Retry-After': '7' } }));
  const { llamar } = await conectar({ api });
  const r = await llamar('messages', { action: 'send', params: { device_id: 'dev_Ac7Ku7iIZDXJTjdCu0UB1mX', phone: '5491122334455', text: 'Hola' }, confirm: true });
  assert.deepEqual(r.datos, { status: 429, error: 'rate_limited', message: 'Espera.', next_step: 'Espera el tiempo indicado en retry_after antes de continuar.', retry_after: 7, _meta: { http_status: 429 } });
  assert.equal(api.pedidos[0].headers.Authorization, 'Bearer 1|fc_live_prueba');
  assert.equal(api.pedidos[0].headers['User-Agent'], `funnelchat-mcp/${VERSION}`);
});

test('sin clave en stdio, el error dice dónde ponerla', async () => {
  const { llamar } = await conectar({ apiKey: undefined });
  const r = await llamar('contacts', { action: 'list', params: {} });
  assert.equal(r.datos.error, 'missing_api_key');
  assert.match(r.datos.message, /FUNNELCHAT_API_KEY/);
});

test('la URL base se normaliza al host', () => {
  assert.equal(normalizarBase(''), 'https://api.funnelchat.com');
  assert.equal(normalizarBase('https://api.funnelchat.com/'), 'https://api.funnelchat.com');
  assert.equal(normalizarBase('https://api.funnelchat.com/api/v1/'), 'https://api.funnelchat.com');
  assert.equal(normalizarBase('https://api.funnelchat.com/v1'), 'https://api.funnelchat.com');
  assert.equal(normalizarBase('http://127.0.0.1:4010/api'), 'http://127.0.0.1:4010');
  assert.equal(normalizarBase('https://proxy.example.com/funnelchat/api/v1'), 'https://proxy.example.com/funnelchat');
  assert.throws(() => normalizarBase('api.funnelchat.com'), /no es una URL/);
  assert.throws(() => normalizarBase('ftp://x.com'), /http o https/);
  assert.equal(baseDelEntorno({ FUNNELCHAT_API_URL: 'http://127.0.0.1:4010/api/v1' }), 'http://127.0.0.1:4010');
  assert.equal(baseDelEntorno({ FUNNELCHAT_BASE_URL: 'http://127.0.0.1:4300', FUNNELCHAT_API_URL: 'http://otro' }), 'http://127.0.0.1:4300');
  assert.equal(baseDelEntorno({ FUNNELCHAT_BASE_URL: 'http://127.0.0.1:4300' }, 'http://127.0.0.1:4301/v1'), 'http://127.0.0.1:4301');
});

// #2915 de Funnelchat: cada resultado trae _meta con lo que la API dice fuera del cuerpo.
const RID = '4f1c2a7e-0b9d-4c51-9a8e-3d2f6b1e7c40';
const DEV = 'dev_Ac7Ku7iIZDXJTjdCu0UB1mX';

test('_meta: una lectura y una escritura (201) traen http_status y el X-Request-Id; nada más si no hace falta', async () => {
  const api = apiFalsa((p) =>
    p.method === 'GET' ? { status: 200, body: { data: [{ id: 1 }] }, headers: { 'X-Request-Id': RID } } : { status: 201, body: { data: { id: 'tag_1' } }, headers: { 'X-Request-Id': `${RID}-2` } },
  );
  const { llamar } = await conectar({ api });
  const leer = await llamar('tags', { action: 'list', params: {} });
  assert.equal(leer.isError, false, leer.txt);
  assert.deepEqual(leer.datos._meta, { http_status: 200, request_id: RID });
  assert.deepEqual(leer.datos.data, [{ id: 1 }], 'el cuerpo no se mueve');
  const crear = await llamar('tags', { action: 'create', params: { name: 'VIP' } });
  assert.equal(crear.isError, false, crear.txt);
  assert.deepEqual(crear.datos._meta, { http_status: 201, request_id: `${RID}-2` });
  assert.deepEqual(crear.datos.data, { id: 'tag_1' });
});

test('_meta: un 401 trae el request_id; status con la clave inválida también, por cada llamada, y el bloque server', async () => {
  const api = apiFalsa((p) => ({ status: 401, body: { error: 'unauthenticated', message: 'Falta la API key o no es válida.' }, headers: { 'X-Request-Id': `rid${p.path}` } }));
  const { llamar } = await conectar({ api });
  const r = await llamar('tags', { action: 'list', params: {} });
  assert.equal(r.isError, true);
  assert.equal(r.datos.status, 401);
  assert.equal(r.datos.error, 'unauthenticated');
  assert.deepEqual(r.datos._meta, { http_status: 401, request_id: 'rid/api/v1/tags' });
  const s = await llamar('status');
  assert.equal(s.isError, true);
  assert.match(s.datos.next_step, /clave no es válida/);
  assert.equal(s.datos.server.version, VERSION);
  assert.deepEqual(s.datos._meta, {
    me: { http_status: 401, request_id: 'rid/api/v1/me' },
    devices: { http_status: 401, request_id: 'rid/api/v1/devices' },
    webhooks: { http_status: 401, request_id: 'rid/api/v1/webhooks' },
  });
});

test('_meta: rate_limit aparece solo con el 20 % o menos de remaining, o en un 429', async () => {
  const conLimite = async (status, headers, body = { data: [] }) => (await (await conectar({ api: apiFalsa(() => ({ status, body, headers })) })).llamar('tags', { action: 'list', params: {} })).datos;
  assert.equal((await conLimite(200, { 'X-RateLimit-Limit': '30', 'X-RateLimit-Remaining': '7' }))._meta.rate_limit, undefined);
  assert.equal((await conLimite(200, { 'X-RateLimit-Limit': '30', 'X-RateLimit-Remaining': '29' }))._meta.rate_limit, undefined);
  assert.deepEqual((await conLimite(200, { 'X-RateLimit-Limit': '30', 'X-RateLimit-Remaining': '6' }))._meta.rate_limit, { limit: 30, remaining: 6 });
  assert.deepEqual((await conLimite(200, { 'X-RateLimit-Limit': '30', 'X-RateLimit-Remaining': '4', 'X-RateLimit-Reset': '36' }))._meta.rate_limit, { limit: 30, remaining: 4, reset: 36 });
  // Un 429 lo trae aunque no diga cuánto queda, y retry_after sigue donde estaba.
  const lleno = await conLimite(429, { 'Retry-After': '30', 'X-RateLimit-Limit': '60', 'X-RateLimit-Remaining': '0' }, { error: 'rate_limited', message: 'Espera.' });
  assert.equal(lleno.retry_after, 30);
  assert.deepEqual(lleno._meta, { http_status: 429, rate_limit: { limit: 60, remaining: 0 } });
  const soloRetry = await conLimite(429, { 'Retry-After': '7' }, { error: 'rate_limited' });
  assert.equal(soloRetry.retry_after, 7);
  assert.deepEqual(soloRetry._meta, { http_status: 429 }, 'sin cabeceras de límite no se inventa rate_limit');
  // Cabeceras que no son números no ensucian el resultado.
  assert.equal((await conLimite(200, { 'X-RateLimit-Limit': 'x', 'X-RateLimit-Remaining': '' }))._meta.rate_limit, undefined);
});

test('_meta: una respuesta simulada del sandbox trae simulated, y status contra el sandbox dice sandbox: true', async () => {
  const api = apiFalsa((p) => ({
    status: 200,
    body: p.path === '/api/v1/devices' ? { data: [{ id: DEV, connected: 1, connection: 'qr' }] } : { data: { id: DEV, connected: 0 } },
    headers: p.method === 'POST' ? { 'X-Sandbox-Simulated': 'shape-only' } : {},
  }));
  const { llamar } = await conectar({ api });
  const r = await llamar('numbers', { action: 'disconnect', params: { device_id: DEV }, confirm: true });
  assert.equal(r.isError, false, r.txt);
  assert.equal(r.datos._meta.simulated, 'shape-only');
  assert.equal((await llamar('numbers', { action: 'list', params: {} })).datos._meta.simulated, undefined);
  const s = await llamar('status');
  assert.equal(s.isError, false, s.txt);
  assert.equal(s.datos.server.sandbox, true);
  assert.deepEqual(s.datos._meta, { me: { http_status: 200 }, devices: { http_status: 200 }, webhooks: { http_status: 200 } });
  assert.equal(s.datos.server.base_url, 'http://api.prueba.invalid');
  // Contra la API de producción, status no dice sandbox.
  const prod = await (await conectar({ api, baseUrl: 'https://api.funnelchat.com' })).llamar('status');
  assert.equal(prod.datos.server.base_url, 'https://api.funnelchat.com');
  assert.equal('sandbox' in prod.datos.server, false);
});

test('_meta: duration_ms solo si la llamada tardó más de 1 s (reloj falso)', async () => {
  let reloj = 0;
  let tarda = 0;
  const api = apiFalsa(() => {
    reloj += tarda;
    return { status: 200, body: { data: { total: 3 } } };
  });
  const { llamar } = await conectar({ api, ahora: () => reloj });
  for (const [ms, esperado] of [[1320, 1320], [1000.4, undefined], [999, undefined], [0, undefined], [1000.6, 1001]]) {
    tarda = ms;
    const r = await llamar('account', { action: 'get', params: {} });
    assert.equal(r.isError, false, r.txt);
    assert.equal(r.datos._meta.duration_ms, esperado, `${ms} ms`);
  }
});

test('_meta no se pierde en una respuesta recortada y entra en el tope', () => {
  const _meta = { http_status: 200, request_id: RID };
  const lista = { data: Array.from({ length: 500 }, (_, i) => ({ id: i, nota: 'x'.repeat(200) })), _meta };
  const t = recortar(lista, 30000);
  assert.ok(t.length <= 30000, `${t.length}`);
  const obj = JSON.parse(t);
  assert.deepEqual(obj._meta, _meta);
  assert.ok(obj.truncated.shown < 500);
  const enorme = recortar({ texto: 'y'.repeat(40000), _meta }, 30000);
  assert.ok(enorme.length <= 30000, `${enorme.length}`);
  assert.deepEqual(JSON.parse(enorme)._meta, _meta);
  assert.equal(recortar({ a: 1, _meta }), JSON.stringify({ a: 1, _meta }));
});

test('_meta: una lista con Deprecation va en data con deprecation y _meta', async () => {
  const api = apiFalsa(() => ({ status: 200, body: [{ id: 1 }], headers: { Deprecation: 'true', 'X-Request-Id': RID } }));
  const r = await (await conectar({ api })).llamar('tags', { action: 'list', params: {} });
  assert.deepEqual(r.datos, { data: [{ id: 1 }], deprecation: { deprecation: 'true', sunset: null, link: null }, _meta: { http_status: 200, request_id: RID } });
});
