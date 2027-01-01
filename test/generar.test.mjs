// El generador: corta(), los parches, lo que no se deshace, los nombres estables y que todo esté al día.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { corta, generar, motivoDeLaSpec, nombreCanonico } from '../scripts/generar.mjs';

const raiz = new URL('..', import.meta.url).pathname;
const diseno = JSON.parse(readFileSync(new URL('../diseno.json', import.meta.url), 'utf8'));
const node = (...args) => execFileSync(process.execPath, args, { cwd: raiz, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

test('corta() deja la primera oración y no corta en «:» ni en «;»', () => {
  assert.equal(corta('`qr` (código QR) o `meta` (número oficial)'), 'qr (código QR) o meta (número oficial)');
  assert.equal(corta('Encabezado: `text`, `image`, `video` o `document`'), 'Encabezado: text, image, video o document');
  assert.equal(corta('Con `meta`: ofrece un número de EE. UU.; exige `dedicated`'), 'Con meta: ofrece un número de EE. UU.; exige dedicated');
  assert.equal(corta('Nombre del tablero. Hasta 10 por cuenta.'), 'Nombre del tablero');
  assert.equal(corta('**Permiso requerido:** **Números → Ver**\n\nComprueba el permiso de Meta.'), 'Comprueba el permiso de Meta');
  const largo = corta('palabra '.repeat(40));
  assert.ok(largo.length <= 110 && largo.endsWith('palabra…'), largo);
});

test('motivoDeLaSpec() lee el aviso «No se puede deshacer» hasta el párrafo siguiente', () => {
  assert.equal(motivoDeLaSpec({ description: '> ⚠️ **No se puede deshacer:** la nota se borra.\n\n**Permiso requerido:** x' }), 'La nota se borra.');
  assert.equal(motivoDeLaSpec({ description: '**Permiso requerido:** x\n\nBorra un borrador.' }), null);
  assert.equal(motivoDeLaSpec({}), null);
});

// #2346: un nombre por concepto, en snake_case; el id de la ruta con _id (o _uid si es un uid).
test('nombreCanonico() pasa a snake_case y le pone _id al id de la ruta', () => {
  assert.equal(nombreCanonico('perPage', { in: 'query' }), 'per_page');
  assert.equal(nombreCanonico('per_page', { in: 'query' }), 'per_page');
  assert.equal(nombreCanonico('tagIds', { in: 'body' }), 'tag_ids');
  assert.equal(nombreCanonico('deviceId', { in: 'query' }), 'device_id');
  assert.equal(nombreCanonico('whatsApp_business_app', { in: 'body' }), 'whatsapp_business_app');
  assert.equal(nombreCanonico('device', { in: 'path', desc: 'Id del número (dev_…)' }), 'device_id');
  assert.equal(nombreCanonico('kanbanSetting', { in: 'path' }), 'kanban_setting_id');
  assert.equal(nombreCanonico('group', { in: 'path', desc: 'uid del grupo' }), 'group_uid');
  assert.equal(nombreCanonico('familyId', { in: 'path' }), 'family_id');
  assert.equal(nombreCanonico('id', { in: 'path' }), 'id');
  assert.equal(nombreCanonico('platform', { in: 'path', enum: ['stripe'] }), 'platform');
  // Un campo del cuerpo no es un id de la ruta.
  assert.equal(nombreCanonico('template', { in: 'body' }), 'template');
});

test('dos nombres de la API para lo mismo quedan en uno: el que no es alias, o el id de la ruta que va también en el cuerpo', () => {
  const spec = {
    openapi: '3.1.0',
    paths: {
      '/api/v1/contacts/{contact}/message': {
        post: {
          tags: ['Mensajes'],
          summary: 'Mandar a un contacto',
          parameters: [{ name: 'contact', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { contact_id: { type: 'string', description: 'El mismo contacto de la ruta.' }, text: { type: 'string' } }, required: ['contact_id'] } } } },
        },
      },
      '/api/v1/webhooks': {
        get: {
          tags: ['Webhooks'],
          summary: 'Listar',
          'x-fc-listing': true,
          parameters: [
            { name: 'perPage', in: 'query', schema: { type: 'integer' } },
            { name: 'per_page', in: 'query', description: 'Nombre anterior de perPage.', schema: { type: 'integer' } },
          ],
        },
      },
    },
  };
  const d = { tools: [{ name: 'messages', title: 'M', description: 'M', grupos: ['Mensajes'], quitar: ['contacts', 'message'] }, { name: 'webhooks', title: 'W', description: 'W', grupos: ['Webhooks'], quitar: ['webhooks'] }] };
  const { tools } = generar(spec, d);
  const mandar = tools[0].actions.create;
  assert.deepEqual(Object.keys(mandar.params), ['contact_id', 'text']);
  assert.equal(mandar.params.contact_id.api, 'contact');
  assert.equal(mandar.params.contact_id.copia, 'contact_id');
  assert.deepEqual(mandar.required, ['contact_id']);
  const listar = tools[1].actions.list;
  assert.deepEqual(Object.keys(listar.params), ['per_page']);
  assert.equal(listar.params.per_page.api, 'perPage');
});

test('generated/tabla.json está al día con la spec y diseno.json', () => {
  assert.match(node('scripts/generar.mjs', '--check'), /al día/);
});

// Una spec mínima con la forma de la publicada hasta v0.7.0 para crear plantillas.
const specVieja = (extra = {}) => ({
  openapi: '3.1.0',
  paths: {
    '/api/v1/templates': {
      post: {
        tags: ['Plantillas'],
        summary: 'Crear una plantilla',
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: { name: { type: 'string' }, body: { type: 'string' }, params: { type: ['array', 'null'], items: { type: 'string' } } },
                required: ['name', 'body'],
              },
            },
          },
        },
      },
    },
    ...extra,
  },
});
// El parche que llevó diseno.json mientras la spec publicada no traía device_id ni params {body, samples}.
const PARCHE_PLANTILLAS = {
  motivo: 'Producción exige device_id y params es {body, samples}.',
  obligatorios: ['device_id'],
  params: {
    device_id: { in: 'body', type: 'string', schema: { t: ['string'] }, desc: 'Id dev_… del número oficial donde se crea' },
    params: {
      in: 'body',
      type: '{body: object, samples: {body: object}}',
      schema: { t: ['object', 'null'], p: { body: { t: ['object'], libre: true }, samples: { t: ['object'], p: { body: { t: ['object'], libre: true } } } } },
    },
  },
};
const disenoMini = (extra = {}) => ({
  tools: [{ name: 'templates', title: 'Plantillas', description: 'x', grupos: ['Plantillas'], quitar: ['templates'] }],
  parches: { 'POST /api/v1/templates': PARCHE_PLANTILLAS },
  ...extra,
});

test('un parche se aplica mientras la spec no trae lo que corrige, y el generador avisa cuando sobra', () => {
  const { tools, avisos } = generar(specVieja(), disenoMini());
  const a = tools[0].actions.create;
  assert.ok(a.required.includes('device_id'));
  assert.equal(a.params.params.type, '{body: object, samples: {body: object}}');
  assert.equal(avisos.length, 0);
  // La spec del portal ya trae templates.create con device_id y params {body, samples}: el parche sobra.
  const actual = JSON.parse(readFileSync(new URL('../spec/funnelchat.json', import.meta.url), 'utf8'));
  const { avisos: a2 } = generar(actual, { ...diseno, parches: { ...diseno.parches, 'POST /api/v1/templates': PARCHE_PLANTILLAS } });
  assert.ok(a2.some((x) => x.includes('parche obsoleto') && x.includes('POST /api/v1/templates')));
});

test('con la spec del portal, diseno.json no tiene nada que sobre y templates.create sale de la spec', () => {
  const actual = JSON.parse(readFileSync(new URL('../spec/funnelchat.json', import.meta.url), 'utf8'));
  const { tools, avisos } = generar(actual, diseno);
  assert.deepEqual(avisos, []);
  const crear = tools.find((t) => t.name === 'templates').actions.create;
  assert.ok(crear.required.includes('device_id'));
  assert.deepEqual(Object.keys(crear.params.params.schema.p), ['body', 'samples']);
  // Lo que no se deshace lo dice la spec, con su motivo; diseno.json solo suma lo que la spec marca false.
  const destructivas = tools.flatMap((t) => Object.entries(t.actions).filter(([, a]) => a.destructive).map(([n, a]) => [`${t.name}.${n}`, a]));
  const marcadas = Object.entries(actual.paths).flatMap(([ruta, it]) =>
    Object.entries(it).filter(([m, op]) => op?.['x-fc-destructive'] === true && !diseno.pendientes.includes(`${m.toUpperCase()} ${ruta}`)),
  );
  const aMano = (o) => Object.keys(o).filter((k) => !k.startsWith('_')).length;
  assert.equal(destructivas.length, marcadas.length + aMano(diseno.destructivas) + aMano(diseno.masivas) + aMano(diseno.envios));
  const borrar = destructivas.find(([n]) => n === 'contacts.delete')[1];
  assert.match(borrar.destructive_reason, /^Los contactos se borran para siempre/);
});

test('un borrado que nadie decidió frena la generación; x-fc-destructive lo decide la spec', () => {
  const borrar = (marca) => ({
    '/api/v1/templates/{template}': {
      delete: {
        tags: ['Plantillas'],
        summary: 'Borrar una plantilla',
        ...(marca === undefined ? {} : { 'x-fc-destructive': marca }),
        parameters: [{ name: 'template', in: 'path', required: true, schema: { type: 'string' } }],
      },
    },
  });
  assert.throws(() => generar(specVieja(borrar()), disenoMini()), /parece un borrado y nadie lo decidió/);
  // Marcada sin decir qué se pierde: avisa y usa el nombre de la acción.
  const { tools, avisos } = generar(specVieja(borrar(true)), disenoMini());
  assert.equal(tools[0].actions.delete.destructive, true);
  assert.equal(tools[0].actions.delete.destructive_reason, 'Borrar una plantilla.');
  assert.ok(avisos.some((x) => x.includes('no dice qué se pierde')));
  // Marcada con su aviso: el motivo es el de la spec.
  const conAviso = specVieja(borrar(true));
  conAviso.paths['/api/v1/templates/{template}'].delete.description =
    '> ⚠️ **No se puede deshacer:** la plantilla se borra en `Meta`.\n> Hay que **crearla** de nuevo.\n\n**Permiso requerido:** **Editar**';
  assert.equal(generar(conAviso, disenoMini()).tools[0].actions.delete.destructive_reason, 'La plantilla se borra en Meta. Hay que crearla de nuevo.');
  // Marcada false y en no_destructivas: avisa que sobra.
  const noD = generar(specVieja(borrar(false)), disenoMini({ no_destructivas: { 'DELETE /api/v1/templates/{template}': 'x' } }));
  assert.equal(noD.tools[0].actions.delete.destructive, false);
  assert.ok(noD.avisos.some((x) => x.startsWith('no_destructivas') && x.includes('false')));
  const conLista = generar(specVieja(borrar()), disenoMini({ destructivas: { 'DELETE /api/v1/templates/{template}': 'Borra la plantilla.' } }));
  assert.equal(conLista.tools[0].actions.delete.destructive_reason, 'Borra la plantilla.');
  const marcada = generar(specVieja(borrar(true)), disenoMini({ destructivas: { 'DELETE /api/v1/templates/{template}': 'Borra la plantilla.' } }));
  assert.ok(marcada.avisos.some((x) => x.includes('ya marca')));
});

test('un envío de WhatsApp en envios pide confirm aunque la spec lo marque false, y lo dice', () => {
  const mandar = {
    '/api/v1/templates/{template}/send': {
      post: {
        tags: ['Plantillas'],
        summary: 'Mandar una plantilla',
        'x-fc-destructive': false,
        parameters: [{ name: 'template', in: 'path', required: true, schema: { type: 'string' } }],
      },
    },
  };
  const sin = generar(specVieja(mandar), disenoMini()).tools[0].actions.create_send;
  assert.equal(sin.destructive, false);
  assert.equal(sin.sends, undefined);
  const motivo = 'La plantilla le llega por WhatsApp y no se retira.';
  const con = generar(specVieja(mandar), disenoMini({ envios: { 'POST /api/v1/templates/{template}/send': motivo } }));
  assert.deepEqual(con.avisos, []);
  const a = con.tools[0].actions.create_send;
  assert.equal(a.destructive, true);
  assert.equal(a.sends, true);
  assert.equal(a.destructive_reason, motivo);
  // Un envío que ya no existe, o que también está en destructivas, frena la generación.
  assert.throws(() => generar(specVieja(), disenoMini({ envios: { 'POST /api/v1/otra': 'x' } })), /envios sin llamada/);
  const doble = { envios: { 'POST /api/v1/templates/{template}/send': 'x' }, destructivas: { 'POST /api/v1/templates/{template}/send': 'x' } };
  assert.throws(() => generar(specVieja(mandar), disenoMini(doble)), /también está en destructivas/);
});

test('una acción publicada no cambia de nombre ni desaparece sin --permitir-cambios', () => {
  const { tools } = generar(specVieja(), disenoMini());
  const anterior = { tools: [{ name: 'templates', actions: { ...tools[0].actions, crear: tools[0].actions.create } }] };
  assert.throws(() => generar(specVieja(), disenoMini(), { anterior }), /templates\.crear .* desaparece/);
  const ok = generar(specVieja(), disenoMini(), { anterior, permitirCambios: true });
  assert.ok(ok.avisos.some((x) => x.startsWith('cambio permitido')));
});

test('una entrada de diseno.json que no corresponde a ninguna llamada frena la generación', () => {
  assert.throws(() => generar(specVieja(), disenoMini({ ejemplos: { 'templates.no_existe': {} } })), /ejemplos sin llamada/);
  assert.throws(() => generar(specVieja(), disenoMini({ nombres: { 'GET /api/v1/otra': 'x' } })), /nombres sin llamada/);
});

test('escrituras_por_get saca de --read-only un GET que guarda algo, y avisa o frena cuando sobra', () => {
  const probar = (marca) => ({
    '/api/v1/templates/{template}/check': {
      get: {
        tags: ['Plantillas'],
        summary: 'Probar una plantilla con Meta',
        ...(marca ? { 'x-fc-access': marca } : {}),
        parameters: [{ name: 'template', in: 'path', required: true, schema: { type: 'string' } }],
      },
    },
  });
  const clave = 'GET /api/v1/templates/{template}/check';
  const accion = (r) => Object.values(r.tools[0].actions).find((a) => a.method === 'GET');
  assert.equal(accion(generar(specVieja(probar()), disenoMini())).read_only, true);
  const escribe = generar(specVieja(probar()), disenoMini({ escrituras_por_get: { [clave]: 'Guarda lo que respondió Meta.' } }));
  assert.equal(accion(escribe).read_only, false);
  assert.equal(escribe.avisos.some((x) => x.startsWith('escrituras_por_get')), false);
  // La spec ya lo marca con x-fc-access write: sigue fuera y avisa que sobra.
  const marcada = generar(specVieja(probar('write')), disenoMini({ escrituras_por_get: { [clave]: 'x' } }));
  assert.equal(accion(marcada).read_only, false);
  assert.ok(marcada.avisos.some((x) => x.startsWith('escrituras_por_get') && x.includes('se puede borrar')));
  assert.throws(() => generar(specVieja(), disenoMini({ escrituras_por_get: { [clave]: 'x' } })), /escrituras_por_get sin llamada/);
  assert.throws(() => generar(specVieja(), disenoMini({ escrituras_por_get: { 'POST /api/v1/templates': 'x' } })), /no es un GET/);
  assert.throws(
    () => generar(specVieja(probar()), disenoMini({ escrituras_por_get: { [clave]: 'x' }, lecturas_por_post: { [clave]: 'x' } })),
    /en escrituras_por_get y en lecturas_por_post/,
  );
});
