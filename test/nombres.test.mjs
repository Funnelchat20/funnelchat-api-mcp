// #2346 de Funnelchat: una convención para los nombres de los params (snake_case, el id de la ruta con
// _id), el nombre de la API como alias y un error corto. El agente ya no falla al primer intento.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { definiciones, tabla } from '../src/servidor.mjs';
import { nombreDe } from '../src/validar.mjs';
import { apiFalsa, conectar } from './ayuda.mjs';

const DEV = 'dev_Ac7Ku7iIZDXJTjdCu0UB1mX';
const CTC = 'ctc_AAOzYSKDiqHT4hM8LdPB8Ut';
const TAG = 'tag_AIJEDzSFQ6oDXbab3DubTEG';
const accion = (t, n) => tabla.tools.find((x) => x.name === t).actions[n];

test('una convención: todo param de primer nivel en snake_case y el id de la ruta con _id o _uid', () => {
  for (const t of tabla.tools) {
    for (const [n, a] of Object.entries(t.actions)) {
      for (const [k, d] of Object.entries(a.params)) {
        assert.match(k, /^[a-z0-9]+(_[a-z0-9]+)*$/, `${t.name}.${n}: ${k}`);
        if (d.in === 'path' && !d.enum) assert.match(k, /(^|_)u?id$/, `${t.name}.${n}: ${k}`);
      }
      for (const k of a.required) assert.ok(a.params[k], `${t.name}.${n}: obligatorio ${k}`);
      for (const k of Object.keys(a.example)) assert.ok(a.params[k], `${t.name}.${n}: ejemplo con ${k}`);
    }
  }
  // Lo del issue: un nombre por concepto en todas las acciones.
  assert.deepEqual(accion('numbers', 'get_qr').required, ['device_id']);
  assert.deepEqual(accion('messages', 'send_template').required, ['device_id', 'template_id']);
  assert.deepEqual(accion('tags', 'delete').required, ['tag_ids']);
  assert.ok(accion('contacts', 'list').params.per_page);
  assert.ok(accion('templates', 'list').params.device_id);
  assert.ok(accion('tags', 'list_contacts').params.date_from);
});

test('las llamadas del issue salen al primer intento, con el nombre que la API espera', async () => {
  const { llamar, api } = await conectar({ api: apiFalsa(() => ({ status: 200, body: { data: [] } })) });
  const llamadas = [
    ['contacts', { action: 'list', params: { per_page: 50 } }],
    ['numbers', { action: 'get_qr', params: { device_id: DEV } }],
    ['tags', { action: 'delete', params: { tag_ids: [TAG] }, confirm: true }],
    ['templates', { action: 'list', params: { device_id: DEV } }],
    ['messages', { action: 'send_template', params: { device_id: DEV, template_id: 'tpl_x', phone: '5491122334455' }, confirm: true }],
  ];
  for (const [tool, args] of llamadas) {
    const r = await llamar(tool, args);
    assert.equal(r.isError, false, `${tool}.${args.action}: ${r.txt}`);
  }
  const [lista, qr, borrar, plantillas, plantilla] = api.pedidos;
  assert.deepEqual(lista.query, [['perPage', '50']]);
  assert.equal(qr.path, `/api/v1/devices/${DEV}/qr`);
  assert.deepEqual(borrar.body, { tagIds: [TAG] });
  assert.deepEqual(plantillas.query, [['deviceId', DEV]]);
  assert.equal(plantilla.path, `/api/v1/devices/${DEV}/templates/tpl_x/send-template`);
});

test('el nombre de la API y la otra convención valen como alias', async () => {
  const { llamar, api } = await conectar({ api: apiFalsa(() => ({ status: 200, body: { data: [] } })) });
  const llamadas = [
    ['contacts', { action: 'list', params: { perPage: 5 } }, (p) => assert.deepEqual(p.query, [['perPage', '5']])],
    ['numbers', { action: 'get_qr', params: { device: DEV } }, (p) => assert.equal(p.path, `/api/v1/devices/${DEV}/qr`)],
    ['numbers', { action: 'get_qr', params: { deviceId: DEV } }, (p) => assert.equal(p.path, `/api/v1/devices/${DEV}/qr`)],
    ['templates', { action: 'list', params: { device: DEV } }, (p) => assert.deepEqual(p.query, [['deviceId', DEV]])],
    ['tags', { action: 'delete', params: { tagIds: [TAG] }, confirm: true }, (p) => assert.deepEqual(p.body, { tagIds: [TAG] })],
    ['contacts', { action: 'delete', params: { contactIds: [CTC] }, confirm: true }, (p) => assert.deepEqual(p.body, { contactIds: [CTC] })],
    ['conversations', { action: 'list', params: { contactId: CTC, device: DEV } }, (p) => assert.deepEqual(p.query, [['contactId', CTC], ['deviceId', DEV]])],
    ['contacts', { action: 'get', params: { contact: CTC } }, (p) => assert.equal(p.path, `/api/v1/contacts/${CTC}`)],
    ['tags', { action: 'list_contacts', params: { tag: TAG, dateFrom: '2026-12-01' } }, (p) => assert.deepEqual(p.query, [['dateFrom', '2026-12-01']])],
    ['broadcasts', { action: 'search_contacts', params: { dateFrom: '2026-12-01', deviceId: DEV } }, (p) => assert.deepEqual(p.body, { date_from: '2026-12-01', device_id: DEV })],
    ['messages', { action: 'send', params: { device: DEV, phone: '5491122334455', text: 'Hola' }, confirm: true }, (p) => assert.equal(p.body.device_id, DEV)],
  ];
  for (const [tool, args, revisar] of llamadas) {
    const antes = api.pedidos.length;
    const r = await llamar(tool, args);
    assert.equal(r.isError, false, `${tool}.${args.action} ${JSON.stringify(args.params)}: ${r.txt}`);
    assert.equal(api.pedidos.length, antes + 1);
    revisar(api.pedidos.at(-1));
  }
});

test('el id de la ruta que la API también pide en el cuerpo es un solo parámetro y va a los dos lados', async () => {
  const { llamar, api } = await conectar({ api: apiFalsa(() => ({ status: 200, body: { id: 'msg_x' } })) });
  assert.deepEqual(accion('messages', 'send_to_contact').required, ['contact_id', 'device_id']);
  const r = await llamar('messages', { action: 'send_to_contact', params: { contact_id: CTC, device_id: DEV, text: 'Hola' }, confirm: true });
  assert.equal(r.isError, false, r.txt);
  assert.equal(api.pedidos[0].path, `/api/v1/contacts/${CTC}/message`);
  assert.deepEqual(api.pedidos[0].body, { contact_id: CTC, device_id: DEV, text: 'Hola' });
});

test('dos nombres para el mismo parámetro: con el mismo valor vale; con valores distintos no se llama', async () => {
  const { llamar, api } = await conectar();
  const ok = await llamar('contacts', { action: 'list', params: { per_page: 5, perPage: 5 } });
  assert.equal(ok.isError, false, ok.txt);
  assert.deepEqual(api.pedidos[0].query, [['perPage', '5']]);
  const mal = await llamar('numbers', { action: 'get_qr', params: { device_id: DEV, device: 'dev_otro' } });
  assert.equal(mal.datos.error, 'invalid_params');
  assert.match(mal.datos.errors[0], /device_id y device: son el mismo parámetro \(device_id\)/);
  assert.equal(api.pedidos.length, 1);
});

test('un nombre con _id no se lee como otro parámetro sin _id: phone_id no es phone', async () => {
  const { llamar, api } = await conectar();
  const casos = [
    ['messages', { action: 'send', params: { device_id: DEV, phone_id: '109876543210987', text: 'Hola' } }, 'phone_id'],
    ['numbers', { action: 'update', params: { device_id: DEV, number_id: DEV, alias: 'Ventas' } }, 'number_id'],
    ['contacts', { action: 'list', params: { phone_id: '5491122334455' } }, 'phone_id'],
    ['group_actions', { action: 'remove_participants', params: { group_id: '120363000000000000@g.us', device_id: DEV, phones: ['5491122334455'] }, confirm: true }, 'group_id'],
  ];
  for (const [tool, args, sobra] of casos) {
    const r = await llamar(tool, args);
    assert.equal(r.datos.error, 'unknown_params', `${tool}.${args.action}: ${r.txt}`);
    assert.ok(r.datos.unknown.includes(sobra), `${tool}.${args.action}: ${r.txt}`);
  }
  assert.equal(api.pedidos.length, 0, 'no se llamó a la API');
});

test('lo que no está disponible lo dice aunque llegue con el nombre de la API', async () => {
  const { llamar, api } = await conectar();
  const r = await llamar('connect_links', { action: 'create', params: { type: 'qr', provisionUsNumber: true } });
  assert.equal(r.datos.error, 'invalid_params');
  assert.match(r.datos.errors[0], /^provisionUsNumber: no está disponible/);
  assert.equal(api.pedidos.length, 0);
});

test('nunca adivina entre dos parámetros, ni entre una lista y uno solo', () => {
  const a = { params: { device_id: {}, device_uid: {}, tag_ids: { api: 'tagIds' } } };
  assert.equal(nombreDe(a, 'device'), null);
  assert.equal(nombreDe(a, 'tag'), null);
  assert.equal(nombreDe(a, 'tag_id'), null);
  assert.equal(nombreDe(a, 'tagIds'), 'tag_ids');
  assert.equal(nombreDe(a, 'TagIds'), 'tag_ids');
  assert.equal(nombreDe({ params: { valid: {} } }, 'val'), null);
  assert.equal(nombreDe({ params: { phone: {} } }, 'phone_id'), null);
  assert.equal(nombreDe({ params: { group_uid: { api: 'group' } } }, 'group_id'), null);
  assert.equal(nombreDe({ params: { group_uid: { api: 'group' } } }, 'group'), 'group_uid');
  // El tamaño de página tiene varios nombres; si la acción tiene dos (page_size y per_page), cada uno el suyo.
  assert.equal(nombreDe(accion('groups', 'list_live'), 'per_page'), 'page_size');
  assert.equal(nombreDe(accion('numbers', 'list_message_queue'), 'pageSize'), 'page_size');
  assert.equal(nombreDe(accion('numbers', 'list_message_queue'), 'perPage'), 'per_page');
});

test('el error es corto: el parámetro equivocado y cómo pedir el help, sin el help entero', async () => {
  const { llamar, api } = await conectar();
  const falta = await llamar('tags', { action: 'list_contacts', params: {} });
  assert.equal(falta.datos.error, 'invalid_params');
  assert.deepEqual(falta.datos.missing, ['tag_id']);
  assert.equal(falta.datos.help, undefined);
  assert.equal(falta.datos.hint, 'tags action=help params.action=list_contacts da sus parámetros');
  assert.ok(falta.txt.length < 400, `${falta.txt.length} caracteres`);
  const sobra = await llamar('tags', { action: 'delete', params: { tag_idz: [TAG] }, confirm: true });
  assert.equal(sobra.datos.error, 'unknown_params');
  assert.deepEqual(sobra.datos.did_you_mean, { tag_idz: 'tag_ids' });
  assert.equal(sobra.datos.help, undefined);
  assert.ok(sobra.txt.length < 400, `${sobra.txt.length} caracteres`);
  assert.equal(api.pedidos.length, 0);
});

test('el schema, help y status hablan con el nombre canónico', async () => {
  const numeros = definiciones().find((d) => d.name === 'numbers');
  assert.match(numeros.inputSchema.properties.action.description, /get_qr\(device_id\)/);
  const { llamar } = await conectar();
  const h = await llamar('messages', { action: 'help', params: { action: 'send_template' } });
  assert.deepEqual(Object.keys(h.datos.required), ['device_id', 'template_id']);
  assert.ok(h.datos.example.params.device_id);
  const sinConectar = apiFalsa((p) => ({ status: 200, body: p.path === '/api/v1/devices' ? { data: [{ id: DEV, connected: 0 }] } : { data: [] } }));
  const s = await (await conectar({ api: sinConectar })).llamar('status');
  assert.match(s.datos.next_step, new RegExp(`params\\.device_id=${DEV}`));
});
