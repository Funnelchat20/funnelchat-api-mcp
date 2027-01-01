// search_docs: busca en docs/indice.json, las secciones de los textos para IA del portal
// (llms.txt, llms-full.txt y /ia/), que arma scripts/docs.mjs. Puntúa por términos, con más peso
// en el título, en los nombres de campo (lo que va entre `…`) y en las secciones cortas.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ARCHIVO = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'indice.json');
const VACIAS = new Set('que con para por los las del una uno como cuando donde esta este eso sus tus the and api funnelchat'.split(' '));
export const MAX_LIMITE = 10;
const PESO_TITULO = 10;
const PESO_CAMPO = 2;
// Sinónimos mínimos español ↔ nombre de campo: «teléfono» encuentra la sección de `phone`, y al revés.
const SINONIMOS = [
  ['telefono', 'phone'],
  ['numero', 'device'],
  ['plantilla', 'template'],
];

const normal = (t) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

let indice;
function cargar() {
  if (indice) return indice;
  const { portal, secciones } = JSON.parse(readFileSync(ARCHIVO, 'utf8'));
  indice = secciones.map((s) => ({
    ...s,
    url: `${portal}${s.u}`,
    n: normal(`${s.s}\n${s.c}`),
    t: normal(`${s.d} ${s.s}`),
    k: normal((`${s.s}\n${s.c}`.match(/`[^`\n]+`/g) ?? []).join(' ')),
  }));
  return indice;
}

function fragmento(cuerpo, terminos) {
  const n = normal(cuerpo);
  let i = -1;
  for (const t of terminos) {
    i = n.indexOf(t);
    if (i > -1) break;
  }
  const desde = Math.max(0, i - 150);
  const s = cuerpo.slice(desde, desde + 600).replace(/\s+/g, ' ').trim();
  return (desde > 0 ? '…' : '') + s + (desde + 600 < cuerpo.length ? '…' : '');
}

// Cada término de la consulta con sus sinónimos (en singular o plural); cuenta el que más aparece.
function variantes(t) {
  const base = t.endsWith('s') ? t.slice(0, -1) : t;
  const par = SINONIMOS.find((p) => p.includes(t) || p.includes(base));
  return par ? [...new Set([t, ...par.filter((x) => x !== t && x !== base)])] : [t];
}

const cuenta = (texto, t) => texto.split(t).length - 1;

export function buscar(consulta, limite) {
  const pedido = limite == null ? 5 : Math.trunc(Number(limite)) || 5;
  const usado = Math.min(Math.max(pedido, 1), MAX_LIMITE);
  const extra = limite != null && usado !== Number(limite) ? { limit_applied: usado } : {};
  const terminos = [...new Set(normal(consulta).split(/[^a-z0-9_./-]+/).filter((t) => t.length > 2 && !VACIAS.has(t)))];
  if (!terminos.length) return { query: consulta, results: [], ...extra };
  const grupos = terminos.map(variantes);
  const res = [];
  for (const s of cargar()) {
    let puntos = 0;
    let presentes = 0;
    for (const grupo of grupos) {
      let mejor = 0;
      for (const t of grupo) {
        // Un campo exacto en el título pesa más que sus menciones en ejemplos de otras rutas.
        const enTitulo = cuenta(s.t, t) + Number(s.t.includes('`' + t + '`'));
        const enCuerpo = Math.min(cuenta(s.n, t), 8);
        const enCampos = Math.min(cuenta(s.k, t), 4);
        mejor = Math.max(mejor, enTitulo * PESO_TITULO + enCuerpo + enCampos * PESO_CAMPO);
      }
      if (mejor) presentes++;
      puntos += mejor;
    }
    if (!presentes) continue;
    puntos *= presentes / grupos.length;
    puntos /= Math.log10(s.c.length + 100);
    res.push([puntos, s]);
  }
  res.sort((a, b) => b[0] - a[0]);
  const todos = grupos.flat();
  return {
    query: consulta,
    results: res.slice(0, usado).map(([, s]) => ({ title: s.s ? `${s.d} › ${s.s}` : s.d, url: s.url, snippet: fragmento(s.c, todos) })),
    ...extra,
  };
}
