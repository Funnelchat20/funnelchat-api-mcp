import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { apiFalsa, conectar } from './ayuda.mjs';

const spec = JSON.parse(readFileSync(new URL('../spec/funnelchat.json', import.meta.url), 'utf8'));
const device_id = 'dev_prueba';
const phone = '1'.repeat(10);
const casos = [
  ['phone_check', 'POST', 'phone-check', { phones: [phone] }, 'conversations:read'],
  ['pairing_code', 'POST', 'pairing-code', { phone }, 'accounts:operate'],
  ['get_profile', 'GET', 'profile'],
  ['update_profile', 'PUT', 'profile', { about: 'Ventas' }],
  ['get_business_profile', 'GET', 'business-profile'],
  ['update_business_profile', 'PATCH', 'business-profile', { description: 'Ventas' }],
  ['list_business_categories', 'GET', 'business-profile/categories', { query: 'ropa' }],
  ['update_privacy', 'PUT', 'privacy', { read_receipts: false }],
  ['list_disallowed_contacts', 'GET', 'privacy/disallowed-contacts', { setting: 'about' }],
  ['set_proxy', 'PUT', 'proxy', { url: 'https://proxy.example:8080', enabled: true }],
  ['delete_proxy', 'DELETE', 'proxy'],
  ['bulk_delete', 'POST', 'delete', { device_ids: [device_id] }, 'accounts:operate'],
];

for (const [action, method, ruta, campos = {}, permiso = method === 'GET' ? 'accounts:read' : 'accounts:write'] of casos) {
  test(`numbers.${action} respeta el contrato, la ayuda y los permisos`, async () => {
    const lote = action === 'bulk_delete';
    const params = lote ? campos : { device_id, ...campos };
    const lectura = permiso.endsWith(':read');
    const path = '/api/v1/devices/' + (lote ? '' : '{device}/') + ruta;
    const respuesta = spec.paths[path][method.toLowerCase()].responses[200].content['application/json'];
    const body = Object.values(respuesta.examples ?? {})[0]?.value ?? {
      get_business_profile: { kind: 'qr', can_edit: true, editable_fields: ['description'] },
      update_business_profile: { updated_fields: ['description'], profile: { kind: 'qr', description: 'Ventas' } },
    }[action];
    assert.ok(body);
    const { llamar, api } = await conectar({ api: apiFalsa(() => ({ body })) });
    const ayuda = await llamar('numbers', { action: 'help', params: { action } });
    assert.equal(ayuda.datos.permission, permiso);
    assert.equal(ayuda.datos.example.action, action);
    const extra = await llamar('numbers', { action, params: { ...params, sobra: true }, confirm: true });
    assert.equal(extra.datos.error, 'unknown_params');
    assert.ok(extra.datos.next_step);
    if (lote) {
      const sin = await llamar('numbers', { action, params });
      assert.equal(sin.datos.error, 'confirmation_required');
      assert.ok(sin.datos.next_step);
    }
    assert.equal(api.pedidos.length, 0);
    const solo = await conectar({ readOnly: true, api });
    if (!lectura) {
      const r = await solo.llamar('numbers', { action, params, confirm: true });
      assert.equal(r.datos.error, 'read_only');
      assert.ok(r.datos.next_step);
      assert.equal(api.pedidos.length, 0);
    }
    const r = await (lectura ? solo.llamar : llamar)('numbers', { action, params, confirm: lote });
    assert.equal(r.isError, false, r.txt);
    assert.deepEqual(r.datos, { ...body, _meta: { http_status: 200 } });
    assert.equal(api.pedidos.length, 1);
    const { headers, ...pedido } = api.pedidos[0];
    assert.deepEqual(pedido, {
      method, path: '/api/v1/devices/' + (lote ? '' : device_id + '/') + ruta,
      query: method === 'GET' ? Object.entries(campos) : [],
      body: ['GET', 'DELETE'].includes(method) ? undefined : campos,
    });
  });
}

test('phone_check admite ambos límites en lectura y conserva el resultado', async () => {
  const body = { data: [{ input: phone, phone, exists: false, whatsapp_id: null }], meta: { checked: 1, exists: 0, not_exists: 1 } };
  const api = apiFalsa(() => ({ body }));
  const { llamar } = await conectar({ api, readOnly: true });
  for (const n of [1, 500, 0, 501]) {
    const r = await llamar('numbers', { action: 'phone_check', params: { device_id, phones: Array(n).fill(phone) } });
    if (n === 1 || n === 500) assert.deepEqual(r.datos.data, body.data);
    else assert.equal(r.datos.error, 'invalid_params');
  }
  assert.deepEqual(api.pedidos.map((p) => p.body.phones.length), [1, 500]);
});

test('solo ids explícitos, foto de consulta, ajustes no vacíos y excepciones con confirmación por lote', async () => {
  const { llamar, api } = await conectar();
  for (const [action, params] of [
    ['bulk_delete', {}], ['bulk_delete', { device_ids: null }],
    ['bulk_delete', { all: true }], ['bulk_delete', { device_ids: ['all'] }],
    ['bulk_delete', { device_ids: [] }], ['bulk_delete', { device_ids: Array(51).fill(device_id) }],
    ['update_profile', { device_id, picture: 'https://example.org/foto.jpg' }],
    ['update_profile', { device_id }], ['update_business_profile', { device_id }],
    ['update_privacy', { device_id }], ['update_privacy', { device_id, except_add: [phone] }],
    ['phone_check', { device_id, phones: ['+'] }],
  ]) {
    const r = await llamar('numbers', { action, params, confirm: true });
    assert.equal(r.datos.error, params.all ? 'unknown_params' : 'invalid_params', r.txt);
  }
  const action = 'update_privacy';
  const params = { device_id, about: 'contacts_except', except_add: [phone], except_remove: ['2'.repeat(10)] };
  assert.equal((await llamar('numbers', { action, params })).datos.error, 'confirmation_required');
  assert.equal(api.pedidos.length, 0);
  await llamar('numbers', { action, params, confirm: true });
  assert.deepEqual(api.pedidos[0].body, { about: params.about, except_add: params.except_add, except_remove: params.except_remove });
  const ayuda = await llamar('numbers', { action: 'help' });
  assert.ok(ayuda.datos.actions.get);
  assert.equal(ayuda.datos.actions.get_info, undefined);
  assert.equal(ayuda.datos.actions.get_privacy, undefined);
  assert.doesNotMatch(ayuda.datos.actions.update_profile, /foto/);
});

test('dos excepciones en una misma lista requieren confirmación, una sola no', async () => {
  const { llamar, api } = await conectar();
  for (const campo of ['except_add', 'except_remove']) {
    const params = { device_id, about: 'contacts_except', [campo]: [phone, '2'.repeat(10)] };
    const r = await llamar('numbers', { action: 'update_privacy', params, confirm: false });
    assert.equal(r.datos.error, 'confirmation_required');
  }
  assert.equal(api.pedidos.length, 0);
  const params = { device_id, about: 'contacts_except', except_add: [phone] };
  await llamar('numbers', { action: 'update_privacy', params });
  assert.equal(api.pedidos.length, 1);
});

test('el proxy se envía intacto y vuelve enmascarado incluso ante un error', async () => {
  const url = 'socks5://persona:oculto@proxy.example:8080';
  for (const status of [200, 502]) {
    const api = apiFalsa(() => ({ status, body: status === 200 ? { proxy: { url, enabled: true } } : { error: 'provider_error', message: url } }));
    const { llamar } = await conectar({ api });
    const r = await llamar('numbers', { action: 'set_proxy', params: { device_id, url } });
    assert.equal(api.pedidos[0].body.url, url);
    assert.doesNotMatch(r.txt, /persona|oculto/);
    assert.match(r.txt, /\*\*\*:\*\*\*@proxy/);
    if (status === 502) assert.ok(r.datos.next_step);
  }
});

test('un número oficial en acciones QR devuelve el error y orienta en español', async () => {
  const api = apiFalsa(() => ({ status: 422, body: { error: 'provider_unsupported', message: 'Esta acción no está disponible para este tipo de número.' } }));
  const { llamar } = await conectar({ api });
  for (const [action, , ruta, campos] of casos) {
    if (['delete', 'business-profile'].includes(ruta)) continue;
    const r = await llamar('numbers', { action, params: { device_id, ...campos } });
    assert.equal(r.datos.status, 422);
    assert.equal(r.datos.error, 'provider_unsupported');
    assert.match(r.datos.next_step, /número QR/);
  }
});
