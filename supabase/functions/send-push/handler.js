// GET returns the public VAPID key for the browser. POST, called only by the scheduled
// database job with the shared secret, delivers the messages it carries. Devices the
// push service reports as gone (404/410) are removed. getConfig() resolves the keys and
// secret, which live only in the database Vault.
const origins = new Set([
  'https://app.adlatex.com',
  'https://tamohadla.github.io',
  'http://127.0.0.1:49165',
  'http://127.0.0.1:4173',
]);
const text = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;
const sameSecret = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || !b) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};
export function makeHandler({ getConfig, removeEndpoint }) {
  return async (req) => {
    const origin = req.headers.get('origin') || '';
    const headers = {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      Vary: 'Origin',
      'Access-Control-Allow-Origin': origins.has(origin) ? origin : 'https://app.adlatex.com',
      'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
    };
    const reply = (status, body) => new Response(JSON.stringify(body), { status, headers });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (req.method !== 'GET' && req.method !== 'POST')
      return reply(405, { error: 'METHOD_DENIED' });
    if (req.method === 'GET' && origin && !origins.has(origin))
      return reply(403, { error: 'ORIGIN_DENIED' });
    let config;
    try {
      config = await getConfig();
    } catch {
      return reply(503, { error: 'NOT_CONFIGURED' });
    }
    const { secret, publicKey, send } = config;
    if (req.method === 'GET') return reply(200, { publicKey });
    const token = req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
    if (!sameSecret(token, secret)) return reply(401, { error: 'UNAUTHORIZED' });
    let messages;
    try {
      messages = (await req.json())?.messages;
    } catch {
      return reply(400, { error: 'INVALID_BODY' });
    }
    if (!Array.isArray(messages) || messages.length > 200)
      return reply(400, { error: 'INVALID_BODY' });
    const result = { sent: 0, removed: 0, failed: 0 };
    for (const m of messages) {
      if (
        !text(m?.endpoint, 2000) ||
        !m.endpoint.startsWith('https://') ||
        !text(m.p256dh, 200) ||
        !text(m.auth, 100) ||
        !text(m.body, 300)
      ) {
        result.failed++;
        continue;
      }
      const payload = JSON.stringify({
        title: text(m.title, 60) ? m.title : 'ADLATEX',
        body: m.body,
        url: text(m.url, 200) && !/^[a-z]+:|^\/\//i.test(m.url) ? m.url : 'index.html',
        tag: text(m.tag, 60) ? m.tag : undefined,
      });
      try {
        await send({ endpoint: m.endpoint, keys: { p256dh: m.p256dh, auth: m.auth } }, payload);
        result.sent++;
      } catch (error) {
        if (error?.statusCode === 404 || error?.statusCode === 410) {
          await removeEndpoint(m.endpoint).catch(() => {});
          result.removed++;
        } else result.failed++;
      }
    }
    return reply(200, result);
  };
}
