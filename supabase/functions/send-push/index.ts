import * as webpush from 'jsr:@negrel/webpush@0.5.0';
import { createClient } from 'npm:@supabase/supabase-js@2.102.1';
import { makeHandler } from './handler.js';

const admin = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
);

async function serverConfig() {
  const { data, error } = await admin.rpc('push_server_config');
  if (error) throw error;
  return data as { vapid: webpush.ExportedVapidKeys | null; secret: string | null };
}

// The VAPID key pair is generated here on first use and kept in Vault; it never leaves
// the server, and the browser only ever receives the public half.
async function load() {
  let config = await serverConfig();
  if (!config.vapid) {
    const keys = await webpush.generateVapidKeys({ extractable: true });
    const { error } = await admin.rpc('store_push_vapid_keys', {
      p_keys: await webpush.exportVapidKeys(keys),
    });
    if (error) throw error;
    config = await serverConfig();
  }
  if (!config.vapid || !config.secret) throw new Error('NOT_CONFIGURED');
  const vapidKeys = await webpush.importVapidKeys(config.vapid);
  const server = await webpush.ApplicationServer.new({
    contactInformation: 'https://app.adlatex.com',
    vapidKeys,
  });
  return {
    secret: config.secret,
    publicKey: await webpush.exportApplicationServerKey(vapidKeys),
    send: async (subscription: webpush.PushSubscription, payload: string) => {
      try {
        await server.subscribe(subscription).pushTextMessage(payload, { ttl: 86400 });
      } catch (error) {
        const status = (error as { response?: Response }).response?.status;
        throw Object.assign(new Error(String(error)), { statusCode: status });
      }
    },
  };
}
let config: ReturnType<typeof load> | null = null;
const getConfig = () =>
  (config ??= load().catch((error) => {
    config = null;
    throw error;
  }));

Deno.serve(
  makeHandler({
    getConfig,
    removeEndpoint: async (endpoint: string) => {
      const { error } = await admin.from('push_subscriptions').delete().eq('endpoint', endpoint);
      if (error) throw error;
    },
  }),
);
