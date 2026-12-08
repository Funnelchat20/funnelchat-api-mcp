// El CLI por stdio, como lo corre un cliente MCP: avisa en stderr si FUNNELCHAT_API_KEY falta o está mal
// formada (stdout queda solo para el JSON-RPC), y con --strict no arranca. La URL base no escucha: nada sale
// de la máquina (sin clave, el MCP no llama a la API).

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FORMA_CLAVE, revisarClave } from '../src/clave.mjs';
import { CLAVE } from './ayuda.mjs';

const CLI = new URL('../src/cli.mjs', import.meta.url).pathname;
const README = new URL('../README.md', import.meta.url);

function entorno(clave) {
  const env = { ...process.env, FUNNELCHAT_BASE_URL: 'http://127.0.0.1:9', FUNNELCHAT_API_URL: '' };
  delete env.FUNNELCHAT_API_KEY;
  if (clave !== undefined) env.FUNNELCHAT_API_KEY = clave;
  return env;
}

// Arranca el CLI por stdio, manda initialize, tools/list y una llamada a status, y junta lo que sale por
// stdout (línea por línea) y por stderr.
function sesion(clave, args = []) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [CLI, ...args], { env: entorno(clave), stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const respuestas = new Map();
    const espera = setTimeout(() => {
      p.kill();
      reject(new Error(`sin respuesta: stdout=${out} stderr=${err}`));
    }, 15000);
    p.on('error', reject);
    p.stdin.on('error', reject);
    p.stderr.on('data', (d) => (err += d));
    p.stdout.on('data', (d) => {
      out += d;
      for (const linea of out.split('\n').slice(0, -1)) {
        const m = JSON.parse(linea);
        if (m.id !== undefined) respuestas.set(m.id, m);
      }
      if (respuestas.size === 3) p.stdin.end();
    });
    p.on('exit', (code) => {
      clearTimeout(espera);
      resolve({ code, stdout: out, stderr: err, respuestas });
    });
    const mandar = (m) => p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
    mandar({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'prueba', version: '0' } } });
    mandar({ method: 'notifications/initialized' });
    mandar({ id: 2, method: 'tools/list' });
    mandar({ id: 3, method: 'tools/call', params: { name: 'status', arguments: {} } });
  });
}

const salida = (clave, args) =>
  spawnSync(process.execPath, [CLI, ...args], { env: entorno(clave), input: '', encoding: 'utf8', timeout: 15000 });

test('la forma de una clave: <id>|fc_live_<letras y dígitos>', () => {
  for (const ok of [CLAVE, '1|fc_live_sandbox', '1000|fc_live_3J67BkHKEnJBgNngwVMMTgcFaqmvP7m6DinWFnzkf4fe97b9']) assert.match(ok, FORMA_CLAVE);
  for (const mal of ['1', 'fc_live_sandbox', '1|', '|fc_live_x', '1|fc_live_', '1|otra_cosa', 'a|fc_live_x', '1|fc_live_x y']) {
    assert.doesNotMatch(mal, FORMA_CLAVE, mal);
  }
});

test('revisarClave: la clave sin espacios; aviso si falta o está mal formada, y nunca la muestra', () => {
  assert.deepEqual(revisarClave(` ${CLAVE}\n`), { apiKey: CLAVE, problema: null });
  for (const falta of [undefined, '', '   ']) {
    const r = revisarClave(falta);
    assert.equal(r.apiKey, undefined);
    assert.match(r.problema, /FUNNELCHAT_API_KEY no está definida.*missing_api_key.*comillas simples/);
  }
  const r = revisarClave('12345');
  assert.equal(r.apiKey, '12345');
  assert.match(r.problema, /no tiene la forma de una clave.*comillas simples/);
  assert.ok(!r.problema.includes('12345'));
});

for (const [como, clave] of [
  ['sin la variable', undefined],
  ['con la variable vacía', ''],
]) {
  test(`stdio ${como}: avisa en stderr al arrancar y sigue respondiendo; stdout es solo JSON-RPC`, async () => {
    const r = await sesion(clave);
    assert.match(r.stderr, /^funnelchat-mcp: FUNNELCHAT_API_KEY no está definida o está vacía\. .*missing_api_key.*comillas simples.*«\|»/m);
    // Cada línea de stdout es un mensaje JSON-RPC (sesion() ya las parseó todas).
    assert.ok(r.stdout.split('\n').filter(Boolean).every((l) => JSON.parse(l).jsonrpc === '2.0'));
    assert.equal(r.respuestas.get(1).result.serverInfo.name, 'funnelchat');
    assert.equal(r.respuestas.get(2).result.tools.length, 20);
    const status = r.respuestas.get(3).result;
    assert.equal(status.isError, true);
    assert.equal(JSON.parse(status.content[0].text).error, 'missing_api_key');
  });
}

test('stdio con una clave mal formada (cortada en el «|»): avisa sin mostrarla y arranca', async () => {
  for (const clave of ['1', 'clave-distintiva-sin-forma']) {
    const r = await sesion(clave);
    assert.match(r.stderr, /funnelchat-mcp: FUNNELCHAT_API_KEY no tiene la forma de una clave \(<id>\|fc_live_…\)\..*comillas simples/);
    assert.ok(!r.stderr.includes('clave-distintiva'));
    assert.equal(r.respuestas.get(2).result.tools.length, 20);
  }
});

test('stdio con una clave bien formada: no avisa nada', async () => {
  const r = await sesion(CLAVE);
  assert.doesNotMatch(r.stderr, /FUNNELCHAT_API_KEY/);
  assert.equal(r.respuestas.get(2).result.tools.length, 20);
});

test('--strict sin clave o con una mal formada: no arranca, sale con 2 y no escribe en stdout', () => {
  for (const [clave, motivo] of [
    [undefined, /no está definida/],
    ['', /no está definida/],
    ['1', /no tiene la forma de una clave/],
  ]) {
    const r = salida(clave, ['--strict']);
    assert.equal(r.status, 2, `${clave}: ${r.stderr}`);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, motivo);
    assert.match(r.stderr, /Con --strict no arranca\./);
  }
});

test('--strict con una clave bien formada arranca y responde', async () => {
  const r = await sesion(CLAVE, ['--strict']);
  assert.doesNotMatch(r.stderr, /funnelchat-mcp:/);
  assert.equal(r.respuestas.get(2).result.tools.length, 20);
});

test('--strict con --http: es solo para stdio, sale con 2', () => {
  const r = salida(undefined, ['--strict', '--http', '--port', '0']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--strict es solo para stdio/);
});

test('--help dice --strict y pone la clave entre comillas simples', () => {
  const r = salida(undefined, ['--help']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /--strict/);
  assert.match(r.stdout, /-e 'FUNNELCHAT_API_KEY=tu_clave'/);
});

test('README: todo -e de los ejemplos va entre comillas simples (la clave lleva «|»)', () => {
  const comandos = readFileSync(README, 'utf8')
    .split('\n')
    .filter((l) => /^\s*claude mcp add /.test(l));
  assert.ok(comandos.length >= 3);
  for (const c of comandos) {
    const flags = c.match(/ -e \S+/g) || [];
    assert.ok(flags.length > 0, c);
    for (const f of flags) assert.match(f, /^ -e '[A-Z_]+=[^']*'$/, c);
  }
});
