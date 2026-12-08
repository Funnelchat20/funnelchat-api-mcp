// La clave de stdio (FUNNELCHAT_API_KEY), revisada al arrancar y sin red: si falta o no tiene la forma de una
// clave, el MCP igual responde initialize y tools/list, y el cliente lo muestra «conectado» aunque la primera
// llamada vaya a fallar. Por eso se avisa en stderr (stdout es el JSON-RPC) y, con --strict, no arranca.
//
// Una clave es `<id>|fc_live_<letras y dígitos>`, como la crea el panel y como la acepta el sandbox. Pegada sin
// comillas en una terminal, el `|` parte el comando y queda solo el `<id>`. Si la API cambia la forma de sus
// claves, esta regex cambia con ella (y con la del sandbox).

export const FORMA_CLAVE = /^\d+\|fc_live_[A-Za-z0-9]+$/;

const COMILLAS = 'Defínela entre comillas simples: la clave lleva «|».';

// → { apiKey, problema }: apiKey es lo que usa el servidor (undefined si falta); problema, el aviso para stderr
// (null si la clave está bien). El aviso nunca incluye la clave.
export function revisarClave(cruda) {
  const apiKey = String(cruda ?? '').trim() || undefined;
  if (!apiKey) {
    return {
      apiKey,
      problema: `FUNNELCHAT_API_KEY no está definida o está vacía. Las llamadas fallarán con missing_api_key. ${COMILLAS}`,
    };
  }
  if (!FORMA_CLAVE.test(apiKey)) {
    return {
      apiKey,
      problema: `FUNNELCHAT_API_KEY no tiene la forma de una clave (<id>|fc_live_…). Las llamadas fallarán con 401. Si la pegaste sin comillas, el «|» partió el comando. ${COMILLAS}`,
    };
  }
  return { apiKey, problema: null };
}
