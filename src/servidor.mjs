// MCP de la API pública de Funnelchat: un tool por recurso, cada uno con `action` y `params`.
// Cada acción es una llamada a la API con la clave de quien lo usa: los permisos, los límites y los
// errores son los de la API. Antes de llamar, los params se validan contra la tabla; lo que no se
// deshace pide confirm, y el modo de solo lectura deja solo las lecturas.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { BASE_POR_DEFECTO } from './base.mjs';
import { buscar, MAX_LIMITE } from './docs.mjs';
import { parecido, propia, validarParams } from './validar.mjs';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
export const tabla = JSON.parse(readFileSync(join(raiz, 'generated/tabla.json'), 'utf8'));
export const VERSION = JSON.parse(readFileSync(join(raiz, 'package.json'), 'utf8')).version;
const MAX_RESPUESTA = 30000;
const ESPERA_API_MS = 60000;

// Cómo pedir los datos: las reglas de Funnelchat#10607, las mismas del MCP de Nova (#10634). Los límites
// por minuto de la API frenan cuando el exceso ya pasó; esto se lo dice antes al modelo. No se le pide que
// evite leer de nuevo lo que cambia: un chat o un estado viejos dan respuestas equivocadas.
const USO =
  'Para pedir datos: filtra en la propia acción (búsqueda, etiquetas, fechas, per_page) en vez de recorrer todas las páginas; ' +
  'para un conteo o un resumen, usa meta.total o las acciones count_*, de estadísticas y de métricas; ' +
  'no repitas una lectura que ya tienes, salvo lo que cambia (chats, saldos, estados), que se lee de nuevo cuando la persona pide lo actual; ' +
  'si una llamada se rechaza, corrige los parámetros en vez de repetirla igual; ' +
  'con un 429 (rate_limited), espera los segundos de retry_after antes de seguir, y si _meta.rate_limit dice que queda poco, baja el ritmo. ';

export function instrucciones({ readOnly = false } = {}) {
  return (
    'Opera la API de Funnelchat con la clave de la persona. Empieza con status. ' +
    'Los paréntesis indican los params obligatorios. En cada tool, action=help lista las acciones; con params.action da sus parámetros y un ejemplo. ' +
    USO +
    (readOnly
      ? 'Este servidor es de solo lectura: no crea, no cambia y no borra nada.'
      : 'Antes de enviar un WhatsApp, ejecutar una operación masiva o hacer un cambio irreversible, pide permiso. Usa confirm: true solo después del sí explícito de la persona.')
  );
}

// ---------- definiciones ----------

const accionesVisibles = (tool, readOnly) =>
  Object.fromEntries(Object.entries(tool.actions).filter(([, a]) => !readOnly || a.read_only));

// Lo mínimo para llamar una acción sin pedir help: cuáles leen y cuáles escriben, y los params
// obligatorios de cada una entre paréntesis («get(device)»).
export function resumenAcciones(acciones) {
  const firma = ([n, a]) => (a.required.length ? `${n}(${a.required.join(',')})` : n);
  const lista = Object.entries(acciones);
  const leen = lista.filter(([, a]) => a.read_only).map(firma);
  const escriben = lista.filter(([, a]) => !a.read_only).map(firma);
  return [leen.length ? `Leen: ${leen.join(',')}.` : '', escriben.length ? `Escriben: ${escriben.join(',')}.` : '']
    .filter(Boolean)
    .join(' ');
}

export function definiciones({ readOnly = false } = {}) {
  const recursos = [];
  for (const t of tabla.tools) {
    const visibles = accionesVisibles(t, readOnly);
    const acciones = Object.values(visibles);
    if (!acciones.length) continue;
    const soloLectura = acciones.every((a) => a.read_only);
    const destructiva = acciones.some((a) => a.destructive);
    const properties = {
      action: { type: 'string', enum: ['help', ...Object.keys(visibles)], description: resumenAcciones(visibles) },
      params: { type: 'object', description: 'help' },
    };
    if (destructiva) properties.confirm = { type: 'boolean' };
    // Lo que no se dice vale lo que dice el protocolo: readOnlyHint false, destructiveHint true y
    // openWorldHint true. Un tool de solo lecturas lo dice; uno que escribe dice si algo no se deshace.
    recursos.push({
      name: t.name,
      description: t.description,
      inputSchema: { type: 'object', properties, required: ['action'] },
      annotations: soloLectura ? { title: t.title, readOnlyHint: true } : { title: t.title, destructiveHint: destructiva },
    });
  }
  return [
    {
      name: 'status',
      description: 'Números conectados, webhooks y próximo paso.',
      inputSchema: { type: 'object', properties: {} },
      annotations: { title: 'Estado', readOnlyHint: true },
    },
    {
      name: 'search_docs',
      description: 'Busca en la documentación de la API.',
      inputSchema: {
        type: 'object',
        properties: { query: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: MAX_LIMITE } },
        required: ['query'],
      },
      annotations: { title: 'Buscar en la doc', readOnlyHint: true, openWorldHint: false },
    },
    ...recursos,
  ];
}

// ---------- resultados ----------

const esObjeto = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const texto = (obj) => (typeof obj === 'string' ? obj : JSON.stringify(obj));
const ok = (obj) => ({ content: [{ type: 'text', text: texto(obj) }] });
const error = (obj) => ({ isError: true, content: [{ type: 'text', text: texto(obj) }] });

// ---------- help ----------

const PREGUNTA = 'Antes de llamarla, cuéntale a la persona qué se va a perder y pregúntale si quiere seguir; confirm: true va solo con su sí.';
const PREGUNTA_ENVIO = 'Antes de mandarlo, muéstrale a la persona qué se manda y a quién y pregúntale si quiere seguir; confirm: true va solo con su sí.';
const PREGUNTA_MASIVA = 'Explica el alcance del cambio y pide confirm: true solo con el sí de la persona.';
const pregunta = (a) => (a.bulk ? PREGUNTA_MASIVA : a.sends ? PREGUNTA_ENVIO : PREGUNTA);
const pedirConfirmacion = (a) => `${a.bulk ? 'Operación masiva.' : 'No se puede deshacer.'} ${a.destructive_reason} ${pregunta(a)}`;
const NOTA = 'Con note: true queda como nota interna del chat y no le llega al contacto, pero pide confirm igual.';

// La pregunta corta para la persona. En un envío dice qué se manda y a quién, con lo que trae params
// (ya con el nombre de la tabla: template_id, group_uid).
const corto = (x, max = 80) => {
  const t = Array.from(String(x).replace(/\s+/g, ' ').trim());
  return t.length > max ? `${t.slice(0, max - 1).join('')}…` : t.join('');
};
const enumerar = (x) => {
  const v = [x].flat().map((y) => corto(esObjeto(y) ? (y.contact_id ?? JSON.stringify(y)) : y, 40));
  return v.length > 3 ? `${v.slice(0, 3).join(', ')} y ${v.length - 3} más` : v.join(', ');
};
const dado = (x) => x !== undefined && x !== null && corto(x) !== '' && !(Array.isArray(x) && !x.length);

export function preguntaCorta(a, params = {}) {
  // Lo que no envía: el summary es un infinitivo («Borrar contactos»).
  if (a.bulk) return `¿Confirmas ${a.summary.charAt(0).toLowerCase()}${a.summary.slice(1)}?`;
  if (!a.sends) return `¿Confirmas ${a.summary.charAt(0).toLowerCase()}${a.summary.slice(1)}? No se puede deshacer.`;
  const p = params;
  let que = '';
  if (dado(p.template_id)) que = `la plantilla ${corto(p.template_id, 40)}`;
  else if (dado(p.form_id)) que = `el formulario ${corto(p.form_id, 40)}`;
  else if (dado(p.contact_card_ids)) que = `la tarjeta de ${enumerar(p.contact_card_ids)}`;
  else if (dado(p.message_id)) que = `el mensaje ${corto(p.message_id, 40)}`;
  const texto = [p.text, p.caption].find(dado);
  if (texto !== undefined) que = que ? `${que} con «${corto(texto)}»` : `«${corto(texto)}»`;
  const archivo = [p.file_name, p.file, p.media_url].find(dado);
  if (archivo !== undefined) que = `${que ? `${que} y ` : ''}el archivo ${corto(archivo, 60)}`;
  const destino = [p.targets, p.phone, p.whatsapp_id, p.contact_id].find(dado);
  const para = dado(p.group_uid) ? ` al grupo ${corto(p.group_uid, 40)}` : destino !== undefined ? ` a ${enumerar(destino)}` : '';
  return p.note === true ? `¿Guardo ${que || 'la nota'} como nota interna${para ? ` del chat con ${para.slice(3)}` : ''}?` : `¿Mando ${que || 'el mensaje'}${para}?`;
}

export function ayuda(tool, cual, { readOnly = false } = {}) {
  const acciones = accionesVisibles(tool, readOnly);
  if (!cual) {
    return {
      tool: tool.name,
      actions: Object.fromEntries(
        Object.entries(acciones).map(([n, a]) => [n, `${a.summary}${a.required.length ? ` (${a.required.join(', ')})` : ''}${a.bulk ? ' [requiere confirmación]' : a.destructive ? ' [no se deshace]' : ''}`]),
      ),
      next: 'help con params.action da los parámetros y un ejemplo.',
    };
  }
  const a = propia(acciones, cual);
  if (!a) return null;
  const linea = (n) => {
    const p = a.params[n];
    let s = p.type;
    if (p.max !== undefined) s += ` ≤ ${p.max}`;
    if (p.enum) s += ` ∈ ${p.enum.join('|')}`;
    if (p.desc) s += ` — ${p.desc}`;
    return [n, s];
  };
  const out = { action: cual, summary: a.summary, call: `${a.method} ${a.path}` };
  if (a.purpose) out.purpose = a.purpose;
  if (a.permission) out.permission = a.permission;
  out.required = Object.fromEntries(a.required.map(linea));
  out.optional = Object.fromEntries(Object.keys(a.params).filter((n) => !a.required.includes(n)).map(linea));
  if (a.unavailable) out.unavailable = Object.fromEntries(Object.entries(a.unavailable).map(([k, q]) => [q.valores ? `${k}=${q.valores.join('|')}` : k, q.motivo]));
  out.example = { action: cual, params: a.example };
  if (tool.name === 'numbers' && cual === 'update_privacy') out.confirm = 'Con más de un teléfono entre except_add y except_remove, pide confirm: true.';
  if (a.destructive) out.confirm = pedirConfirmacion(a);
  return out;
}

// ---------- llamada a la API ----------

// Lo que la API dice de una llamada fuera del cuerpo, corto para no gastar tokens: el código HTTP y el
// X-Request-Id siempre (es lo que soporte pide para rastrearla); los límites solo cuando queda el 20 %
// o menos, o es un 429; simulated si el sandbox solo imitó la forma de la respuesta; y duration_ms si
// tardó más de un segundo.
const LENTA_MS = 1000;
const POCO_LIMITE = 0.2;
const numero = (x) => (x === null || x.trim() === '' || !Number.isFinite(Number(x)) ? undefined : Number(x));

export function metaDe(res, ms) {
  const h = res.headers;
  const meta = { http_status: res.status };
  if (h.get('idempotent-replayed') === 'true') meta.idempotent_replayed = true;
  const id = h.get('x-request-id');
  if (id) meta.request_id = id;
  const limite = { limit: numero(h.get('x-ratelimit-limit')), remaining: numero(h.get('x-ratelimit-remaining')), reset: numero(h.get('x-ratelimit-reset')) };
  const poco = limite.limit > 0 && limite.remaining !== undefined && limite.remaining <= limite.limit * POCO_LIMITE;
  if (poco || res.status === 429) {
    const rl = Object.fromEntries(Object.entries(limite).filter(([, v]) => v !== undefined));
    if (Object.keys(rl).length) meta.rate_limit = rl;
  }
  const simulada = h.get('x-sandbox-simulated');
  if (simulada) meta.simulated = simulada;
  if (Math.round(ms) > LENTA_MS) meta.duration_ms = Math.round(ms);
  return meta;
}

export async function llamarApi(ctx, metodo, ruta, { query, body, idempotencyKey } = {}) {
  if (!ctx.apiKey) {
    return {
      status: 0,
      body: {
        error: 'missing_api_key',
        message: ctx.http
          ? 'Falta la clave: manda Authorization: Bearer <clave> en cada pedido.'
          : 'Falta la clave: define FUNNELCHAT_API_KEY en la configuración del servidor MCP.',
      },
    };
  }
  const url = new URL(ctx.baseUrl + ruta);
  for (const [k, v] of query || []) url.searchParams.append(k, v);
  const headers = { Authorization: `Bearer ${ctx.apiKey}`, Accept: 'application/json', 'User-Agent': `funnelchat-mcp/${VERSION}` };
  if (idempotencyKey !== undefined) headers['Idempotency-Key'] = idempotencyKey;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const ahora = ctx.ahora ?? (() => performance.now());
  const inicio = ahora();
  let res;
  try {
    res = await ctx.fetch(url, {
      method: metodo,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(ESPERA_API_MS),
    });
  } catch (e) {
    const tiempo = e.name === 'TimeoutError';
    return {
      status: 0,
      body: {
        error: tiempo ? 'timeout' : 'network_error',
        message: tiempo
          ? `La API no respondió en ${ESPERA_API_MS / 1000} s. Si era un envío, busca su client_reference antes de repetirlo.`
          : `No se pudo llegar a ${ctx.baseUrl}: ${e.cause?.message || e.message}`,
      },
    };
  }
  const crudo = await res.text();
  let datos;
  try {
    datos = crudo ? JSON.parse(crudo) : null;
  } catch {
    datos = crudo;
  }
  const out = { status: res.status, ok: res.ok, body: datos, retryAfter: res.headers.get('retry-after'), meta: metaDe(res, ahora() - inicio) };
  const dep = res.headers.get('deprecation');
  const sunset = res.headers.get('sunset');
  if (dep || sunset) out.deprecation = { deprecation: dep, sunset, link: res.headers.get('link') };
  return out;
}

// Listas como nombre[] (Laravel) y booleanos como 1/0, que es lo que acepta la regla boolean.
function aQuery(nombre, valor, def) {
  const n = def?.brackets || Array.isArray(valor) ? `${nombre}[]` : nombre;
  if (Array.isArray(valor)) return valor.map((v) => [n, typeof v === 'boolean' ? (v ? '1' : '0') : typeof v === 'object' ? JSON.stringify(v) : String(v)]);
  if (typeof valor === 'boolean') return [[n, valor ? '1' : '0']];
  if (valor !== null && typeof valor === 'object') return [[n, JSON.stringify(valor)]];
  return [[n, String(valor)]];
}

// Los listados de Laravel traen links y meta.links que el modelo no usa: se van esos y lo demás de la paginación
// (path, from, to, prev_cursor). Lo propio de cada ruta en meta queda, como la firma de webhooks list_events.
const META_PAGINACION = new Set(['links', 'path', 'from', 'to', 'prev_cursor']);

function compactar(b) {
  if (!b || typeof b !== 'object' || !Array.isArray(b.data) || !b.meta || typeof b.meta !== 'object') return b;
  const { links, meta, ...resto } = b;
  const pagina = Object.fromEntries(Object.entries(meta).filter(([k, v]) => !META_PAGINACION.has(k) && v !== undefined));
  if (links?.next || meta.next_cursor) pagina.next = true;
  return { ...resto, meta: pagina };
}

// El aviso de un recorte solo nombra lo que la acción acepta para pedir menos: per_page no existe en todas.
function pista(accion) {
  if (!accion) return 'Respuesta recortada: pide menos con per_page o con filtros.';
  const params = Object.entries(accion.params || {})
    .filter(([k, d]) => d.in === 'query' && k !== 'page')
    .map(([k]) => k);
  if (!params.length) return 'Respuesta recortada: esta acción no tiene parámetros para pedir menos.';
  // per_page primero: es lo que siempre achica la respuesta; de los filtros, los primeros.
  const orden = [...params.filter((k) => k === 'per_page'), ...params.filter((k) => k !== 'per_page')];
  return `Respuesta recortada: pide menos con ${orden.slice(0, 6).join(', ')}.`;
}

// Una respuesta que no entra se recorta sin romper el JSON: de una lista quedan los primeros elementos.
// _meta no se recorta: va entero al final y su largo se descuenta del tope.
export function recortar(cuerpo, max = MAX_RESPUESTA, accion = undefined) {
  if (esObjeto(cuerpo) && esObjeto(cuerpo._meta)) {
    const { _meta, ...resto } = cuerpo;
    return texto({ ...JSON.parse(recortar(resto, max - texto({ _meta }).length, accion)), _meta });
  }
  const t = texto(cuerpo);
  if (t.length <= max) return t;
  const hint = pista(accion);
  const lista = Array.isArray(cuerpo) ? cuerpo : Array.isArray(cuerpo?.data) ? cuerpo.data : null;
  if (lista) {
    const arma = (n) => {
      const parte = lista.slice(0, n);
      const aviso = { shown: n, of: lista.length, hint };
      return Array.isArray(cuerpo) ? { data: parte, truncated: aviso } : { ...cuerpo, data: parte, truncated: aviso };
    };
    let n = lista.length;
    while (n > 0 && texto(arma(n)).length > max) n = Math.floor(n * 0.8);
    if (n > 0) return texto(arma(n));
  }
  return texto({
    truncated: { characters: t.length, hint },
    preview: t.slice(0, max - 200),
  });
}

async function ejecutar(ctx, a, valores) {
  let ruta = a.path;
  let idempotencyKey;
  const query = [];
  let body = a.body === 'object' ? {} : undefined;
  // Cada param viaja con el nombre de la API (perPage, {device}); el id de la ruta que la API pide también
  // en el cuerpo va a los dos lados.
  for (const [k, v] of Object.entries(valores)) {
    const def = a.params[k];
    const n = def.api ?? k;
    if (def.in === 'path') {
      ruta = ruta.replace(`{${n}}`, encodeURIComponent(String(v)));
      if (def.copia && a.body === 'object') body[def.copia] = v;
    } else if (def.in === 'header' && n === 'Idempotency-Key') idempotencyKey = v;
    else if (def.in === 'query') query.push(...aQuery(n, v, def));
    else if (a.body === 'array' && k === 'items') body = v;
    else if (a.body === 'object') body[n] = v;
  }
  const r = await llamarApi(ctx, a.method, ruta, { query, body, idempotencyKey });
  if (a.path.endsWith('/proxy') && r.body) {
    // También los errores del proveedor pueden repetir la URL enviada.
    r.body = JSON.parse(JSON.stringify(r.body, (_, v) => typeof v === 'string'
      ? v.replace(/((?:https?|socks5):\/\/)[^/\s]*@/gi, '$1***:***@')
      : v));
  }
  if (!r.ok) {
    const det = r.body && typeof r.body === 'object' && !Array.isArray(r.body) ? r.body : { message: r.body };
    const out = { status: r.status, ...det };
    if (a.grupo === 'Números') {
      const pasos = {
        provider_unsupported: 'Comprueba que el número admita esta operación. Para funciones solo QR usa un número QR compatible.',
        provider_rejected: 'Revisa los campos ya aplicados antes de repetir el cambio.',
        too_many_phones: 'Divide la lista en lotes de hasta 500 teléfonos.',
      };
      out.next_step ??= propia(pasos, out.error) ?? ({
        401: 'Comprueba la clave de API con status.',
        403: `Comprueba el permiso ${a.permission} en la clave de API.`,
        404: 'Comprueba el número con numbers action=list.',
        429: 'Espera el tiempo indicado en retry_after antes de continuar.',
      }[r.status] ?? (r.status >= 500 || !r.status
        ? 'Comprueba si la operación se completó antes de reintentar.'
        : 'Revisa los parámetros de la acción con help.'));
    }
    if (['Grupos', 'Acciones de grupo', 'Canales', 'Comunidades'].includes(a.grupo) && !out.next_step) {
      if (out.error === 'provider_unsupported') out.next_step = 'Usa un número conectado por QR que admita esta acción.';
      else if (r.status === 403) out.next_step = `Revisa el permiso ${a.permission} de la clave y el acceso al recurso.`;
      else if (r.status === 429) out.next_step = 'Espera a que se restablezca el límite antes de reintentar.';
      else if (r.status === 401) out.next_step = 'Comprueba que la clave de API siga vigente.';
      else out.next_step = 'Revisa el dispositivo y los parámetros en la ayuda de la acción antes de reintentar.';
    }
    if (out.error === 'provider_unsupported' && a.path.includes('/transmission-lists')) {
      out.next_step ??= 'Usa un número conectado por QR para gestionar listas de transmisión.';
    }
    if (out.error === 'idempotency_key_mismatch') out.next_step ??= 'Reintenta con el mismo cuerpo o usa otra clave para una operación nueva.';
    if (out.error_code === 'broadcast_not_running') out.next_step ??= 'Consulta la difusión con broadcasts action=get. Solo se puede pausar un envío en curso.';
    const pasos = {
      401: 'Comprueba la clave de API con status.',
      403: `Comprueba el permiso ${a.permission || 'de la acción'} en la clave de API.`,
      404: 'Comprueba que el recurso exista en esta cuenta.',
      409: 'Consulta el estado actual del recurso antes de volver a intentarlo.',
      429: 'Espera el tiempo indicado en retry_after antes de continuar.',
    };
    out.next_step ??= pasos[r.status] ?? (r.status >= 500 || !r.status
      ? 'Comprueba si la operación se completó antes de reintentar.'
      : 'Revisa los parámetros de la acción con help antes de volver a intentarlo.');
    if (r.retryAfter) out.retry_after = Number(r.retryAfter);
    if (r.deprecation) out.deprecation = r.deprecation;
    if (r.meta) out._meta = r.meta;
    return error(out);
  }
  // Sin cuerpo, o con {} (así responden algunos borrados), el resultado dice igual qué pasó.
  const vacio = r.body === null || r.body === '' || (esObjeto(r.body) && !Object.keys(r.body).length);
  let cuerpo = vacio ? { status: r.status, ok: true } : compactar(r.body);
  // Una lista o un texto va en data para poder sumarle deprecation y _meta.
  if (r.deprecation || r.meta) cuerpo = esObjeto(cuerpo) ? { ...cuerpo } : { data: cuerpo };
  if (r.deprecation) cuerpo.deprecation = r.deprecation;
  if (r.meta) cuerpo._meta = r.meta;
  return ok(recortar(cuerpo, MAX_RESPUESTA, a));
}

// ---------- status ----------

const lista = (b) => (Array.isArray(b) ? b : Array.isArray(b?.data) ? b.data : []);
const cuerpoError = (r) => (r.body && typeof r.body === 'object' ? r.body : { message: r.body });

// Fuera de la API de producción (el sandbox, un puerto local) status lo dice: ahí un éxito puede ser simulado.
const esSandbox = (base) => {
  try {
    return new URL(base).host !== new URL(BASE_POR_DEFECTO).host;
  } catch {
    return true;
  }
};

async function estado(ctx) {
  const servidor = { version: VERSION, spec: tabla.generado.spec_version, base_url: ctx.baseUrl, read_only: ctx.readOnly };
  if (esSandbox(ctx.baseUrl)) servidor.sandbox = true;
  const [me, dev, wh] = await Promise.all([
    llamarApi(ctx, 'GET', '/api/v1/me'),
    llamarApi(ctx, 'GET', '/api/v1/devices', { query: [['perPage', '100']] }),
    llamarApi(ctx, 'GET', '/api/v1/webhooks'),
  ]);
  const todas = [me, dev, wh];
  // El _meta de cada una de las tres llamadas, también cuando status sale con error.
  const meta = Object.fromEntries(Object.entries({ me, devices: dev, webhooks: wh }).filter(([, r]) => r.meta).map(([k, r]) => [k, r.meta]));
  const conMeta = (o) => (Object.keys(meta).length ? { ...o, _meta: meta } : o);
  const sinApi = todas.find((r) => r.status === 0);
  if (sinApi) return error(conMeta({ server: servidor, status: 0, ...cuerpoError(sinApi) }));
  // Un 404 de ruta no es la clave: la URL base no apunta a la API.
  if (todas.every((r) => r.status === 404)) {
    return error(
      conMeta({
        server: servidor,
        status: 404,
        ...cuerpoError(dev),
        next_step: `${ctx.baseUrl} no sirve la API (404 en /api/v1/devices). La URL base es solo el host, por ejemplo ${BASE_POR_DEFECTO} o http://127.0.0.1:4010 para el sandbox: revisa FUNNELCHAT_BASE_URL.`,
      }),
    );
  }
  const no401 = todas.find((r) => r.status === 401);
  if (no401) {
    return error(conMeta({ server: servidor, status: 401, ...cuerpoError(no401), next_step: 'La clave no es válida o se revocó: crea otra en el panel (Desarrolladores).' }));
  }

  const out = { server: servidor };
  if (me.ok) {
    const b = me.body && typeof me.body === 'object' ? me.body : {};
    const datos = b.data && typeof b.data === 'object' ? b.data : b;
    out.account = Object.fromEntries(
      Object.entries(datos)
        .filter(([, v]) => v === null || typeof v !== 'object')
        .slice(0, 8),
    );
  } else out.account = { status: me.status, error: me.body?.error };

  const numeros = lista(dev.body);
  const conectados = numeros.filter((d) => d.connected === 1 || d.connected === true);
  out.numbers = dev.ok
    ? {
        total: numeros.length,
        connected: conectados.length,
        list: numeros.slice(0, 10).map((d) => ({ id: d.id, alias: d.alias ?? null, number: d.number || null, connection: d.connection ?? null, connected: !!d.connected })),
      }
    : { status: dev.status, error: dev.body?.error };

  const subs = lista(wh.body);
  out.webhooks = wh.ok
    ? { total: subs.length, active: subs.filter((s) => s.status === 'active').length, events: [...new Set(subs.flatMap((s) => s.events || []))] }
    : { status: wh.status, error: wh.body?.error };

  if (dev.status === 403) out.next_step = 'La clave no tiene permiso para ver los números (Números de WhatsApp → Ver): revisa sus permisos en el panel.';
  else if (!dev.ok) out.next_step = `La API respondió ${dev.status} al pedir los números: ${dev.body?.message || dev.body?.error || 'sin detalle'}.`;
  else if (!numeros.length)
    out.next_step = ctx.readOnly
      ? 'La cuenta no tiene números: conéctalos desde el panel o con este MCP sin --read-only.'
      : 'Conecta un número: connect_links action=create con type qr (un link para ti o para tu cliente) o numbers action=create y su QR.';
  else if (!conectados.length)
    out.next_step = ctx.readOnly
      ? 'Ningún número conectado: conéctalo desde el panel o con este MCP sin --read-only.'
      : `Ningún número conectado: numbers action=get_qr params.device_id=${numeros[0].id} y escanéalo.`;
  else if (ctx.readOnly) out.next_step = 'Solo lectura: mira mensajes, contactos y conversaciones; para mandar, usa el MCP sin --read-only.';
  else if (wh.ok && !subs.length)
    out.next_step = 'Crea un webhook para saber qué pasa con tus mensajes: webhooks action=create con events message.received y message.status_changed.';
  else out.next_step = pasoParaMandar(conectados);
  return ok(conMeta(out));
}

// Un número oficial (Cloud API de Meta: connection coexistence o dedicated) manda texto libre solo
// dentro de las 24 h desde que el contacto escribió; a un teléfono nuevo le responde 422
// window_closed. Para el ejemplo de texto libre va un QR si hay; si no, la plantilla.
const esOficial = (d) => (d.connection ? d.connection !== 'qr' : d.provider === 2);

function pasoParaMandar(conectados) {
  const qr = conectados.find((d) => !esOficial(d));
  const oficial = conectados.find(esOficial);
  const tipo = (d) => (d.connection ? ` (connection ${d.connection})` : '');
  if (qr) {
    const aviso = oficial ? ` Por el oficial ${oficial.id}, a un teléfono nuevo va una plantilla aprobada: messages action=send_template params.device_id=${oficial.id}.` : '';
    return `Listo para mandar por ${qr.id}${tipo(qr)}: messages action=send params.device_id=${qr.id}, phone y text.${aviso}`;
  }
  return (
    `Listo para mandar por el número oficial ${oficial.id}${tipo(oficial)}: a un teléfono nuevo, o que no te escribió en las últimas 24 h, ` +
    `solo sale una plantilla aprobada: messages action=send_template params.device_id=${oficial.id}, template_id (templates action=list params.status=APPROVED params.device_id=${oficial.id}) y phone. ` +
    'El texto libre (messages action=send) solo va dentro de esas 24 h.'
  );
}

// ---------- servidor ----------

// «a», «a y b», «a, b y c».
const unir = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs.at(-1)}`);

// ahora: el reloj en ms con el que se mide cada llamada (las pruebas pasan uno falso).
export function crearServidor({ apiKey, baseUrl = BASE_POR_DEFECTO, readOnly = false, http = false, fetch: f = globalThis.fetch, ahora } = {}) {
  const ctx = { apiKey, baseUrl, readOnly, http, fetch: f, ahora };
  const porNombre = Object.fromEntries(tabla.tools.map((t) => [t.name, t]));
  const defs = definiciones({ readOnly });
  const visibles = new Set(defs.map((d) => d.name));
  const server = new Server({ name: 'funnelchat', title: 'Funnelchat API', version: VERSION }, { capabilities: { tools: {} }, instructions: instrucciones({ readOnly }) });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: defs }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const { name } = req.params;
    const args = req.params.arguments ?? {};
    if (!visibles.has(name)) {
      return error({ error: 'unknown_tool', message: `No existe el tool ${name}${readOnly && porNombre[name] ? ' en el modo de solo lectura' : ''}.` });
    }
    if (name === 'status') return estado(ctx);
    if (name === 'search_docs') {
      if (typeof args.query !== 'string' || !args.query.trim()) return error({ error: 'invalid_params', message: 'Falta query (un texto).' });
      return ok(buscar(args.query, args.limit));
    }
    const tool = porNombre[name];
    const acciones = accionesVisibles(tool, readOnly);
    const listaAcciones = ['help', ...Object.keys(acciones)];

    // confirm solo existe en los tools con algo que no se deshace: en otro no se ignora en silencio.
    const conConfirm = Object.values(tool.actions).some((a) => a.destructive);
    const sobran = Object.keys(args).filter((k) => !['action', 'params', ...(conConfirm ? ['confirm'] : [])].includes(k));
    if (sobran.length) {
      const recibe = `${name} recibe solo ${Object.values(acciones).some((a) => a.destructive) ? 'action, params y confirm' : 'action y params'}`;
      const sinConfirm = sobran.includes('confirm') ? ` Nada de ${name} pide confirmación: llámalo sin confirm.` : '';
      const fuera = sobran.filter((k) => k !== 'confirm');
      if (!fuera.length) return error({ error: 'invalid_arguments', message: `${recibe}.${sinConfirm}` });
      return error({
        error: 'invalid_arguments',
        message: `${recibe}. ${unir(fuera)} ${fuera.length > 1 ? 'van' : 'va'} dentro de params.${sinConfirm}`,
        example: { action: args.action ?? 'help', params: Object.fromEntries(fuera.map((k) => [k, args[k]])) },
      });
    }
    const accion = args.action;
    if (typeof accion !== 'string' || !accion) {
      return error({ error: 'missing_action', message: `Falta action. ${name} tiene: ${listaAcciones.join(', ')}.` });
    }

    let params = args.params ?? {};
    if (typeof params === 'string') {
      try {
        params = JSON.parse(params);
      } catch {
        return error({ error: 'invalid_params', message: 'params tiene que ser un objeto JSON, como {"device_id": "dev_…"}; llegó un texto que no es JSON.' });
      }
    }
    if (!esObjeto(params)) return error({ error: 'invalid_params', message: 'params tiene que ser un objeto, como {"device_id": "dev_…"}.' });

    // Una escritura en el modo de solo lectura está bloqueada, no falta: lo mismo al llamarla y en su help.
    const bloqueada = (cual) =>
      readOnly && propia(tool.actions, cual)
        ? error({ error: 'read_only', next_step: 'Usa un servidor con escritura habilitada para esta acción.', message: `${name}.${cual} cambia datos y este servidor es de solo lectura.`, actions: listaAcciones })
        : null;

    if (accion === 'help') {
      const cual = params.action;
      if (cual === undefined) return ok(ayuda(tool, null, { readOnly }));
      if (typeof cual !== 'string') return error({ error: 'invalid_params', message: `params.action tiene que ser el nombre de una acción, como "${listaAcciones[1]}".` });
      const h = ayuda(tool, cual, { readOnly });
      if (h) return ok(h);
      const b = bloqueada(cual);
      if (b) return b;
      const p = parecido(cual, Object.keys(acciones));
      return error({ error: 'unknown_action', message: `${name} no tiene la acción ${cual}.`, ...(p ? { did_you_mean: p } : {}), actions: Object.keys(acciones) });
    }
    const a = propia(acciones, accion);
    if (!a) {
      const b = bloqueada(accion);
      if (b) return b;
      const p = parecido(accion, Object.keys(acciones));
      return error({ error: 'unknown_action', message: `${name} no tiene la acción ${accion}.`, ...(p ? { did_you_mean: p } : {}), actions: listaAcciones });
    }

    // El error es corto: qué parámetro está mal y cómo pedir el help, no el help entero.
    const v = validarParams(a, params);
    if (v.error) return error({ ...v.error, next_step: 'Revisa los parámetros con help y corrige los campos indicados.', hint: `${name} action=help params.action=${accion} da sus parámetros` });

    if (name === 'numbers' && accion === 'update_privacy' && args.confirm !== true &&
        (v.valores.except_add?.length ?? 0) + (v.valores.except_remove?.length ?? 0) > 1) {
      return error({
        error: 'confirmation_required',
        ask: '¿Confirmas cambiar las excepciones de privacidad para varios teléfonos?',
        next_step: 'Explica qué teléfonos se agregarán o quitarán y usa confirm: true solo con el sí de la persona.',
      });
    }
    if (a.destructive && args.confirm !== true) {
      return error({
        error: 'confirmation_required',
        next_step: pregunta(a),
        message: a.bulk ? `No se llamó a ${name}.${accion}. ${pedirConfirmacion(a)}` :
          `No se llamó a ${name}.${accion} porque no se puede deshacer. ${a.destructive_reason}${a.sends && v.valores.note === true ? ` ${NOTA}` : ''} ${pregunta(a)}`,
        ask: preguntaCorta(a, v.valores),
        action: `${name}.${accion}`,
        params,
      });
    }
    return ejecutar(ctx, a, v.valores);
  });

  return server;
}
