import * as webpush from 'jsr:@negrel/webpush@0.5.0';
import { createClient } from 'npm:@supabase/supabase-js@2.102.1';
import { makeHandler } from './handler.js';

// VAPID_KEYS: the JSON from webpush.exportVapidKeys(), kept only as an Edge Function secret.
const exported = Deno.env.get('VAPID_KEYS');
const vapidKeys = exported ? await webpush.importVapidKeys(JSON.parse(exported)) : null;
const server = vapidKeys
  ? await webpush.ApplicationServer.new({
      contactInformation: 'https://app.adlatex.com',
      vapidKeys,
    })
  : null;
const admin = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
);
Deno.serve(
  makeHandler({
    secret: Deno.env.get('PUSH_DISPATCH_SECRET') || '',
    publicKey: vapidKeys ? await webpush.exportApplicationServerKey(vapidKeys) : '',
    send: async (subscription, payload) => {
      try {
        await server!.subscribe(subscription).pushTextMessage(payload, { ttl: 86400 });
      } catch (error) {
        const status = (error as { response?: Response }).response?.status;
        throw Object.assign(new Error(String(error)), { statusCode: status });
      }
    },
    removeEndpoint: async (endpoint) => {
      const { error } = await admin.from('push_subscriptions').delete().eq('endpoint', endpoint);
      if (error) throw error;
    },
  }),
);
