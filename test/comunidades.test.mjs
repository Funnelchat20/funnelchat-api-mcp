import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { normalizarBase } from '../src/base.mjs';
import { apiFalsa, BASE, conectar } from './ayuda.mjs';

const spec = JSON.parse(readFileSync(new URL('../spec/funnelchat.json', import.meta.url)));
const acciones = Object.entries(spec.paths).flatMap(([ruta, item]) =>
  Object.entries(item).filter(([, op]) => ['Canales', 'Comunidades', 'Acciones de grupo'].includes(op.tags?.[0]) || op.operationId === 'apiGroupAction.sendMessage')
    .map(([metodo, op]) => ({ ruta, metodo: metodo.toUpperCase(), op })));

test('cada acción de WhatsApp respeta el contrato, la confirmación y el modo de lectura', async () => {
  const normal = await conectar({ baseUrl: normalizarBase(BASE + '/v1') });
  const lectura = await conectar({ readOnly: true });
  const pendientes = new Set(acciones);
  for (const tool of ['groups', 'group_actions']) {
    const llamar = (args) => normal.llamar(tool, args);
    const lista = await llamar({ action: 'help' });
    for (const action of Object.keys(lista.datos.actions)) {
      const { datos: h } = await llamar({ action: 'help', params: { action } });
      if (tool === 'groups' && action !== 'send_message') continue;
      const contrato = acciones.find(x => h.call === x.metodo + ' ' + x.ruta);
      assert.ok(pendientes.delete(contrato), action);
      const { metodo, ruta, op } = contrato;
      assert.equal(h.permission, op['x-fc-permission']);
      const { params } = h.example;
      const antes = normal.api.pedidos.length;
      const mal = await llamar({ action, params: { ...params, desconocido: true } });
      assert.equal(mal.datos.error, 'unknown_params', action);
      const args = { action, params, confirm: true };
      const solo = await lectura.llamar(tool, args);
      if (metodo === 'GET') assert.equal(solo.isError, false, solo.txt);
      else assert.equal(solo.datos.error, 'read_only', action);
      if (op['x-fc-destructive'] || params.phones || params.group_uids || params.participants ||
          ['send_message', 'channel_invite_admin', 'edit_event'].includes(action)) {
        assert.equal((await llamar(h.example)).datos.error, 'confirmation_required', action);
      }
      assert.equal(normal.api.pedidos.length, antes);
      const ok = await llamar(args);
      assert.equal(ok.isError, false, ok.txt);
      const pedido = normal.api.pedidos.at(-1);
      const cuerpo = { ...params };
      const query = {};
      let path = ruta;
      for (const p of op.parameters || []) {
        if (p.in === 'path') {
          const key = [p.name, p.name + '_id', p.name + '_uid'].find(k => k in cuerpo);
          path = path.replace('{' + p.name + '}', encodeURIComponent(cuerpo[key]));
          delete cuerpo[key];
        } else if (p.in === 'query' && p.name in cuerpo && action !== 'unpin_message') {
          query[p.name] = String(cuerpo[p.name]);
          delete cuerpo[p.name];
        }
      }
      assert.equal(pedido.method, metodo);
      assert.equal(pedido.path, path, action);
      assert.deepEqual(Object.fromEntries(pedido.query), query, action);
      assert.deepEqual(pedido.body, op.requestBody ? cuerpo : undefined, action);
    }
  }
  assert.equal(pendientes.size, 0);
  assert.equal(lectura.api.pedidos.length, acciones.filter(x => x.metodo === 'GET').length);
});

test('transferir un canal exige confirmación y queda fuera de la ayuda de solo lectura', async () => {
  const action = 'channel_transfer_ownership';
  const ayuda = { action: 'help', params: { action } };
  const normal = await conectar();
  const lectura = await conectar({ readOnly: true });
  const { datos } = await normal.llamar('group_actions', ayuda);
  assert.equal(datos.permission, 'communities:operate');
  const args = { action, params: datos.example.params };
  for (const confirm of [false, 'true']) {
    const r = await normal.llamar('group_actions', { ...args, confirm });
    assert.equal(r.datos.error, 'confirmation_required');
  }
  const lista = await lectura.llamar('group_actions', { action: 'help' });
  assert.equal(Object.hasOwn(lista.datos.actions, action), false);
  for (const pedido of [ayuda, { ...args, confirm: true }]) {
    assert.equal((await lectura.llamar('group_actions', pedido)).datos.error, 'read_only');
  }
  assert.equal(normal.api.pedidos.length, 0);
  assert.equal(lectura.api.pedidos.length, 0);
});

test('la búsqueda por dispositivo explica cómo resolver un número incompatible', async () => {
  const api = apiFalsa(() => ({ status: 422, body: { error: 'provider_unsupported' } }));
  const { llamar } = await conectar({ api });
  const r = await llamar('group_actions', { action: 'channel_search', params: { device_id: 'dev_prueba', query: 'noticias' } });
  assert.equal(r.datos.error, 'provider_unsupported');
  assert.match(r.datos.next_step, /número.*QR/);
});

test('invitación, búsqueda y seguimiento de la creación antes de vincular y desvincular', async () => {
  const ejemplo = (ruta, metodo, status, nombre) =>
    spec.paths['/api/v1/' + ruta][metodo].responses[status].content['application/json'].examples[nombre].value;
  const aceptada = ejemplo('devices/{device}/communities', 'post', 202, 'aceptada');
  const completada = structuredClone(ejemplo('groups/actions/{action}', 'get', 200, 'comunidad_leida'));
  completada.data.type = 'create_community';
  const api = apiFalsa(({ path }) => {
    if (path.endsWith('/invitation-metadata')) return { body: ejemplo('groups/invitation-metadata', 'get', 200, 'grupo') };
    if (path.endsWith('/channels/search')) return { body: ejemplo('channels/search', 'get', 200, 'canales') };
    if (path.endsWith('/actions/' + aceptada.action_id)) return { body: completada };
    return { status: 202, body: aceptada };
  });
  const { llamar } = await conectar({ api });
  const ejecutar = async (action, params) => {
    const r = await llamar('group_actions', { action, params, confirm: true });
    assert.equal(r.isError, false, r.txt);
    return r.datos;
  };
  const device_id = completada.data.device_id;
  const { group } = await ejecutar('invitation_metadata', { device_id, invite_code: 'InvitacionDePrueba' });
  const canales = await ejecutar('channel_search', { device_id, query: 'noticias' });
  assert.equal(canales.data[0].name, 'Noticias');
  assert.deepEqual(Object.fromEntries(api.pedidos.at(-1).query), { device_id, query: 'noticias' });
  const { action_id } = await ejecutar('community_create', { device_id, name: 'Comunidad de prueba' });
  const { data } = await ejecutar('get_action', { action_id });
  assert.equal(data.status, 'completed');
  const community_id = data.result.community.id;
  await ejecutar('community_link_groups', { device_id, community_id, group_uids: [group.uid] });
  await ejecutar('community_unlink_group', { device_id, community_id, group_id: group.uid });
  assert.equal(api.pedidos.at(-2).path, `/api/v1/communities/${community_id}/groups`);
  assert.equal(api.pedidos.at(-1).path, `/api/v1/communities/${community_id}/groups/${group.uid}`);
});

test('los tipos de mensaje y menciones del portal requieren confirmación y conservan el cuerpo', async () => {
  const { llamar, api } = await conectar();
  const ejemplos = spec.paths['/api/v1/groups/{group}/messages'].post.requestBody.content['application/json'].examples;
  for (const nombre of ['texto_mencionar_a_todos', 'sticker', 'ubicacion', 'video_redondo', 'contacto', 'encuesta', 'evento']) assert.ok(ejemplos[nombre], nombre);
  for (const { value } of Object.values(ejemplos)) {
    const args = { action: 'send_message', params: { group_uid: 'grupo', ...value } };
    const antes = api.pedidos.length;
    assert.equal((await llamar('groups', args)).datos.error, 'confirmation_required', value.type);
    assert.equal(api.pedidos.length, antes);
    const r = await llamar('groups', { ...args, confirm: true });
    assert.equal(r.isError, false, r.txt);
    assert.deepEqual(api.pedidos.at(-1).body, value);
  }
});

test('los errores de la API conservan el estado y orientan en español', async () => {
  for (const [status, pista] of [[401, /clave/], [403, /communities:read/], [429, /límite/], [404, /dispositivo/]]) {
    const { llamar } = await conectar({ api: apiFalsa(() => ({ status, body: { error: 'error' } })) });
    const r = await llamar('group_actions', { action: 'channel_search', params: { device_id: 'dev_prueba', query: 'noticias' } });
    assert.equal(r.datos.status, status);
    assert.match(r.datos.next_step, pista);
  }
});
