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
  assert.equal(preguntaCorta(a('messages', 'send_form'), { contact: ctc, form_id: 'frm_1', text: 'Completa esto' }), `¿Mando el formulario frm_1 con «Completa esto» a ${ctc}?`);
  assert.equal(preguntaCorta(a('messages', 'send'), { phone: '1', text: 'Mira', file: 'https://x.com/f.pdf' }), '¿Mando «Mira» y el archivo https://x.com/f.pdf a 1?');
  assert.equal(preguntaCorta(a('messages', 'send'), { phone: '1', text: '   ' }), '¿Mando el mensaje a 1?');
  assert.equal(preguntaCorta(a('messages', 'forward'), { message: 'msg_1', targets: [] }), '¿Mando el mensaje msg_1?');
  const muchos = Array.from({ length: 30 }, (_, i) => ({ contact_id: `ctc_${i}`, device_id: dev }));
  assert.equal(preguntaCorta(a('messages', 'forward'), { message: 'msg_1', targets: muchos }), '¿Mando el mensaje msg_1 a ctc_0, ctc_1, ctc_2 y 27 más?');
  const largo = preguntaCorta(a('messages', 'send'), { phone: '1', text: '😀'.repeat(200) });
  assert.ok(Array.from(largo).length < 100 && !/[\ud800-\udbff](?![\udc00-\udfff])/.test(largo), largo);
  assert.equal(preguntaCorta(a('contacts', 'delete'), {}), '¿Borrar contactos? No se puede deshacer.');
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

test('los listados llegan sin links ni meta.links', async () => {
  const api = apiFalsa(() => ({ body: { data: [{ id: 1 }], links: { next: 'http://x?page=2' }, meta: { current_page: 1, last_page: 3, total: 41, links: [1, 2] } } }));
  const { llamar } = await conectar({ api });
  const r = await llamar('contacts', { action: 'list', params: {} });
  assert.deepEqual(r.datos, { data: [{ id: 1 }], meta: { current_page: 1, last_page: 3, total: 41, next: true } });
});

test('cada pedido lleva la clave y el User-Agent con la versión; un error trae status y el cuerpo de la API', async () => {
  const api = apiFalsa(() => ({ status: 429, body: { error: 'rate_limited', message: 'Espera.' }, headers: { 'Retry-After': '7' } }));
  const { llamar } = await conectar({ api });
  const r = await llamar('messages', { action: 'send', params: { device_id: 'dev_Ac7Ku7iIZDXJTjdCu0UB1mX', phone: '5491122334455', text: 'Hola' }, confirm: true });
  assert.deepEqual(r.datos, { status: 429, error: 'rate_limited', message: 'Espera.', retry_after: 7 });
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
