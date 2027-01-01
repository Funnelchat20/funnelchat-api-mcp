import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { apiFalsa, conectar } from './ayuda.mjs';

const { paths } = JSON.parse(readFileSync(new URL('../spec/funnelchat.json', import.meta.url)));
const json = (obj) => obj.content['application/json'];
const difusion = paths['/api/v1/broadcasts'].post;

const casos = [
  ['messages', 'send_cta_buttons', 'POST', '/api/v1/contacts/{contact}/message/cta-buttons', true],
  ['messages', 'send_video_note', 'POST', '/api/v1/contacts/{contact}/message/video-note', true],
  ['messages', 'edit', 'PUT', '/api/v1/contacts/{contact}/messages/{message}', true],
  ['messages', 'delete', 'DELETE', '/api/v1/contacts/{contact}/messages/{message}', true],
  ['messages', 'send_location', 'POST', '/api/v1/contacts/{contact}/message/location', true],
  ['messages', 'send_carousel', 'POST', '/api/v1/contacts/{contact}/message/carousel', true],
  ['messages', 'send_otp', 'POST', '/api/v1/contacts/{contact}/message/otp', true],
  ['messages', 'send_pix', 'POST', '/api/v1/contacts/{contact}/message/pix', true],
  ['messages', 'pin', 'PUT', '/api/v1/contacts/{contact}/messages/{message}/pin', false],
  ['messages', 'unpin', 'DELETE', '/api/v1/contacts/{contact}/messages/{message}/pin', false],
  ['messages', 'list_products', 'GET', '/api/v1/devices/{device}/catalog/products', false],
  ['messages', 'create_product', 'POST', '/api/v1/devices/{device}/catalog/products', false],
  ['messages', 'get_product', 'GET', '/api/v1/devices/{device}/catalog/products/{product}', false],
  ['messages', 'delete_product', 'DELETE', '/api/v1/devices/{device}/catalog/products/{product}', true],
  ['messages', 'list_number_products', 'GET', '/api/v1/devices/{device}/catalog/numbers/{phone}/products', false],
  ['messages', 'list_collections', 'GET', '/api/v1/devices/{device}/catalog/collections', false],
  ['messages', 'create_collection', 'POST', '/api/v1/devices/{device}/catalog/collections', true],
  ['messages', 'update_collection', 'PUT', '/api/v1/devices/{device}/catalog/collections/{collection}', false],
  ['messages', 'delete_collection', 'DELETE', '/api/v1/devices/{device}/catalog/collections/{collection}', true],
  ['messages', 'list_collection_products', 'GET', '/api/v1/devices/{device}/catalog/collections/{collection}/products', false],
  ['messages', 'add_collection_products', 'POST', '/api/v1/devices/{device}/catalog/collections/{collection}/products', true],
  ['messages', 'remove_collection_product', 'DELETE', '/api/v1/devices/{device}/catalog/collections/{collection}/products/{product}', false],
  ['messages', 'update_catalog_config', 'PUT', '/api/v1/devices/{device}/catalog/config', false],
  ['messages', 'send_product', 'POST', '/api/v1/contacts/{contact}/message/product', true],
  ['messages', 'send_catalog', 'POST', '/api/v1/contacts/{contact}/message/catalog', true],
  ['messages', 'send_order', 'POST', '/api/v1/contacts/{contact}/message/order', true],
  ['messages', 'publish_status', 'POST', '/api/v1/devices/{device}/whatsapp-status', true],
  ['messages', 'reply_status', 'POST', '/api/v1/devices/{device}/whatsapp-status/{status}/reply', true],
  ['messages', 'list_transmission_lists', 'GET', '/api/v1/devices/{device}/transmission-lists', false],
  ['messages', 'create_transmission_list', 'POST', '/api/v1/devices/{device}/transmission-lists', true],
  ['messages', 'update_transmission_list', 'PUT', '/api/v1/devices/{device}/transmission-lists/{list}', true],
  ['messages', 'delete_transmission_list', 'DELETE', '/api/v1/devices/{device}/transmission-lists/{list}', true],
  ['contacts', 'refresh_image', 'POST', '/api/v1/contacts/{contact}/refresh-image', false],
  ['contacts', 'delete_chat', 'DELETE', '/api/v1/contacts/{contact}/chat', true],
  ['contacts', 'block', 'PUT', '/api/v1/contacts/{contact}/block', false],
  ['contacts', 'report', 'POST', '/api/v1/contacts/{contact}/report', true],
  ['contacts', 'list_blocked', 'GET', '/api/v1/devices/{device}/blocked-contacts', false],
  ['broadcasts', 'create', 'POST', '/api/v1/broadcasts', true],
  ['broadcasts', 'update', 'PUT', '/api/v1/broadcasts/{broadcast}', true],
  ['broadcasts', 'start', 'POST', '/api/v1/broadcasts/{broadcast}/start', true],
  ['broadcasts', 'pause', 'POST', '/api/v1/broadcasts/{broadcast}/pause', true],
  ['broadcasts', 'resume', 'POST', '/api/v1/broadcasts/{broadcast}/resume', true],
];

test('las acciones respetan el contrato, la confirmación y el modo de solo lectura', async () => {
  let respuesta;
  const normal = await conectar({ api: apiFalsa(() => respuesta) });
  const lectura = await conectar({ readOnly: true, api: apiFalsa(() => respuesta) });
  for (const [tool, action, method, ruta, confirmar] of casos) {
    const op = paths[ruta][method.toLowerCase()];
    const status = Number(Object.keys(op.responses).find((k) => k.startsWith('2')));
    const contenido = op.responses[status].content?.['application/json'];
    const ejemplo = contenido?.example ?? Object.values(contenido?.examples ?? {})[0]?.value;
    respuesta = { status, body: ejemplo };
    if (status !== 204) assert.ok(ejemplo, action);
    const { datos: help } = await normal.llamar(tool, { action: 'help', params: { action } });
    if (action === 'send_order') assert.match(help.confirm, /estado y pago siguen en validación/);
    assert.equal(help.call, method + ' ' + ruta, action);
    assert.ok(help.permission);
    assert.equal(help.permission, op['x-fc-permission']);
    const { params } = help.example;
    const args = { action, params, confirm: true };
    const antes = normal.api.pedidos.length;
    const mal = await normal.llamar(tool, { ...args, params: { ...params, desconocido: true } });
    assert.equal(mal.datos.error, 'unknown_params', action);
    if (confirmar) {
      const r = await normal.llamar(tool, help.example);
      assert.equal(r.datos.error, 'confirmation_required', action);
    }
    assert.equal(normal.api.pedidos.length, antes);
    const previos = lectura.api.pedidos.length;
    const ro = await lectura.llamar(tool, args);
    if (method === 'GET') assert.equal(ro.isError, false, ro.txt);
    else assert.equal(ro.datos.error, 'read_only', action);
    assert.equal(lectura.api.pedidos.length, previos + Number(method === 'GET'));
    const r = await normal.llamar(tool, confirmar ? args : help.example);
    assert.equal(r.isError, false, action + r.txt);
    assert.equal(r.datos._meta.http_status, status);
    assert.equal(normal.api.pedidos.length, antes + 1);
    const pedido = normal.api.pedidos.at(-1);
    assert.equal(pedido.method, method);
    const body = { ...params };
    const esperado = ruta.replace(/\{(\w+)\}/g, (_, nombre) => {
      const id = body[nombre + '_id'];
      delete body[nombre + '_id'];
      return encodeURIComponent(id);
    });
    assert.equal(pedido.path, esperado);
    assert.deepEqual(pedido.body, op.requestBody ? body : undefined, action);
  }
});

test('carrusel de dos tarjetas, límites y errores sin tráfico', async () => {
  const { llamar, api } = await conectar();
  const { params } = (await llamar('messages', { action: 'help', params: { action: 'send_carousel' } })).datos.example;
  const enviar = (cards) => llamar('messages', { action: 'send_carousel', params: { ...params, cards }, confirm: true });
  for (const cards of [params.cards.slice(0, 1), Array(11).fill(params.cards[0])]) {
    const r = await enviar(cards);
    assert.equal(r.datos.error, 'invalid_params');
    assert.match(r.datos.next_step, /Revisa/);
  }
  assert.equal(api.pedidos.length, 0);
  assert.equal((await enviar(params.cards)).isError, false);
  assert.deepEqual(api.pedidos[0].body.cards, params.cards);
});

test('simular, crear y reintentar sin duplicar la difusión', async () => {
  const altas = new Map();
  const estimacion = json(difusion.responses[200]).examples.dry_run.value;
  const api = apiFalsa(({ headers, body }) => {
    if (body.dry_run) return { body: estimacion };
    const key = headers['Idempotency-Key'];
    const repetida = altas.has(key);
    if (!repetida) altas.set(key, Object.values(json(difusion.responses[201]).examples)[0].value);
    return { status: 201, body: altas.get(key), headers: { 'Idempotent-Replayed': String(repetida) } };
  });
  const { llamar } = await conectar({ api });
  const crear = (params) => llamar('broadcasts', { action: 'create', params, confirm: true });
  const prueba = json(difusion.requestBody).examples.dry_run.value;
  assert.equal((await crear(prueba)).datos.contacts_count, estimacion.contacts_count);
  assert.equal(altas.size, 0);
  const params = { ...prueba, dry_run: false, idempotency_key: 'prueba-difusion' };
  const alta = await crear(params);
  const repetida = await crear(params);
  assert.equal(alta.isError, false, alta.txt);
  assert.ok(alta.datos.id);
  assert.equal(repetida.datos.id, alta.datos.id);
  assert.equal(repetida.datos._meta.idempotent_replayed, true);
  assert.equal(altas.size, 1);
  assert.equal(api.pedidos.length, 3);
  for (const p of api.pedidos.slice(1)) {
    assert.equal(p.headers['Idempotency-Key'], params.idempotency_key);
    assert.deepEqual(p.body, { ...prueba, dry_run: false });
  }
});

test('un número oficial rechaza listas y se conserva la orientación de la API', async () => {
  const api = apiFalsa(() => ({ status: 422, body: { error: 'provider_unsupported', message: 'Número incompatible' } }));
  const { llamar } = await conectar({ api });
  const action = 'create_transmission_list';
  const { example } = (await llamar('messages', { action: 'help', params: { action } })).datos;
  const r = await llamar('messages', { ...example, confirm: true });
  assert.equal(r.datos.status, 422);
  assert.equal(r.datos.error, 'provider_unsupported');
  assert.match(r.datos.next_step, /número.*QR/);
});

test('pausar y reanudar la misma difusión conserva el avance', async () => {
  const api = apiFalsa(({ path }) => {
    const accion = path.split('/').at(-1);
    const op = paths['/api/v1/broadcasts/{broadcast}/' + accion].post;
    return { body: json(op.responses[200]).examples[accion === 'pause' ? 'pausada' : 'reanudada'].value };
  });
  const { llamar } = await conectar({ api });
  const params = { broadcast_id: 'bcs_prueba' };
  const cambiar = (action) => llamar('broadcasts', { action, params, confirm: true });
  assert.equal((await cambiar('pause')).datos.message, 'Broadcast paused.');
  const r = await cambiar('resume');
  assert.equal(r.datos.message, 'Broadcast resumed.');
  assert.ok(r.datos.resumed_from_contact > 0);
  assert.deepEqual(api.pedidos.map(p => p.path), ['/api/v1/broadcasts/bcs_prueba/pause', '/api/v1/broadcasts/bcs_prueba/resume']);
});

test('origin viaja en la consulta y los botones con imagen y las plantillas en el cuerpo', async () => {
  const { llamar, api } = await conectar();
  const contacto = { contact_id: 'ctc_prueba' };
  const dispositivo = { device_id: 'dev_prueba' };
  await llamar('conversations', { action: 'list_messages', params: { ...contacto, origin: 'api,panel' } });
  assert.deepEqual(api.pedidos[0].query, [['origin', 'api,panel']]);
  const mensaje = { ...dispositivo, text: 'Elige', file: 'https://example.com/a.png', file_type: 'image', options: [{ id: 'a', label: 'Ver' }] };
  const plantilla = { ...contacto, params: { authentication: { code: '123456' } } };
  for (const [action, params, body] of [
    ['send_to_contact', { ...contacto, ...mensaje }, { ...contacto, ...mensaje }],
    ['send_template', { ...dispositivo, template_id: 'tpl_prueba', ...plantilla }, plantilla],
  ]) {
    const antes = api.pedidos.length;
    assert.equal((await llamar('messages', { action, params })).datos.error, 'confirmation_required');
    assert.equal(api.pedidos.length, antes);
    const r = await llamar('messages', { action, params, confirm: true });
    assert.equal(r.isError, false, r.txt);
    assert.deepEqual(api.pedidos.at(-1).body, body);
  }
  await llamar('templates', { action: 'sync_from_meta', params: dispositivo });
  assert.deepEqual(api.pedidos.at(-1).body, {});
});

test('una clave inválida se rechaza localmente y la API conserva su next_step', async () => {
  const next_step = 'Usa una clave nueva al cambiar el contenido.';
  const api = apiFalsa(() => ({ status: 422, body: { error: 'idempotency_key_mismatch', next_step } }));
  const { llamar } = await conectar({ api });
  const crear = (idempotency_key) => llamar('broadcasts', { action: 'create', params: { name: 'Prueba', idempotency_key }, confirm: true });
  for (const key of ['', 'a\nb', 'a'.repeat(256), ' a']) assert.equal((await crear(key)).datos.error, 'invalid_params');
  assert.equal(api.pedidos.length, 0);
  assert.equal((await crear('prueba')).datos.next_step, next_step);
});

test('conflicto al pausar una difusión que ya no está en curso', async () => {
  const op = paths['/api/v1/broadcasts/{broadcast}/pause'].post;
  const api = apiFalsa(() => ({ status: 409, body: json(op.responses[409]).examples.no_en_curso.value }));
  const { llamar } = await conectar({ api });
  const r = await llamar('broadcasts', { action: 'pause', params: { broadcast_id: 'bcs_prueba' }, confirm: true });
  assert.equal(r.datos.error_code, 'broadcast_not_running');
  assert.match(r.datos.next_step, /Consulta la difusión/);
});

test('renombrar una colección solo admite name y rechaza cambios de productos antes de llamar a la API', async () => {
  const op = paths['/api/v1/devices/{device}/catalog/collections/{collection}'].put;
  assert.deepEqual(Object.keys(json(op.requestBody).schema.properties), ['name']);
  const { llamar, api } = await conectar();
  const action = 'update_collection';
  const params = { device_id: 'dev_prueba', collection_id: '123', name: 'Trail' };
  const intento = await llamar('messages', { action, params: { ...params, product_ids: ['456'] }, confirm: true });
  assert.equal(intento.datos.error, 'unknown_params');
  assert.equal(api.pedidos.length, 0);
  const cambio = await llamar('messages', { action, params });
  assert.equal(cambio.isError, false, cambio.txt);
  assert.deepEqual(api.pedidos[0].body, { name: params.name });
});
