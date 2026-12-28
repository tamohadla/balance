// Turns push notifications on or off for this device. The service worker is
// registered only when the person enables them here.
export const PUSH_KEY_URL = 'https://zgcwnshcafxrtucbmdck.supabase.co/functions/v1/send-push';

export function pushEnvironment(nav = navigator, win = window) {
  const supported = 'serviceWorker' in nav && 'PushManager' in win && 'Notification' in win;
  const ios =
    /iP(hone|ad|od)/.test(nav.userAgent) || (nav.maxTouchPoints > 1 && /Mac/.test(nav.platform));
  const installed =
    nav.standalone === true || Boolean(win.matchMedia?.('(display-mode: standalone)').matches);
  return { supported, needsInstall: ios && !installed, permission: win.Notification?.permission };
}

export function keyBytes(base64url) {
  const base64 = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4))
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

async function registration() {
  return navigator.serviceWorker.getRegistration('./');
}

export async function currentSubscription() {
  return (await registration())?.pushManager.getSubscription() ?? null;
}

export async function enablePush(supabase, fetcher = fetch) {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('PERMISSION_DENIED');
  const response = await fetcher(PUSH_KEY_URL);
  const { publicKey } = response.ok ? await response.json() : {};
  if (!publicKey) throw new Error('NOT_CONFIGURED');
  await navigator.serviceWorker.register('./sw.js', { scope: './' });
  const ready = await navigator.serviceWorker.ready;
  const subscription =
    (await ready.pushManager.getSubscription()) ||
    (await ready.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(publicKey),
    }));
  const { endpoint, keys } = subscription.toJSON();
  const { error } = await supabase.rpc('save_push_subscription', {
    p_endpoint: endpoint,
    p_p256dh: keys.p256dh,
    p_auth: keys.auth,
    p_device: navigator.userAgent,
  });
  if (error) throw error;
}

export async function disablePush(supabase) {
  const subscription = await currentSubscription();
  if (!subscription) return;
  const { error } = await supabase.rpc('delete_push_subscription', {
    p_endpoint: subscription.endpoint,
  });
  if (error) throw error;
  await subscription.unsubscribe();
}
