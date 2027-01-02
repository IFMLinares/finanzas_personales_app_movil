// Loopback, private networks and the Tailscale range. Anything else is someone's real server.
const LOCAL_HOST = /^(?:localhost|127(?:\.\d{1,3}){3}|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])(?:\.\d{1,3}){2})$/;

// Development must never reach production. Expo bundles the environment file as a module, and its
// EXPO_PUBLIC_API_URL wins over the one the launcher sets, so development reads its own variable.
function developmentApiUrl(): string {
  const configured = process.env.EXPO_PUBLIC_DEV_API_URL;
  let local = false;
  try {
    const url = new URL(configured ?? '');
    local = !url.username && !url.password && LOCAL_HOST.test(url.hostname);
  } catch {
    local = false;
  }
  if (!configured || !local) {
    throw new Error(
      `La app en desarrollo solo puede usar un backend local y recibió «${configured || 'ninguno'}». Ciérrala e iníciala con npm run dev.`,
    );
  }
  return configured;
}

export const API_BASE_URL = typeof __DEV__ !== 'undefined' && __DEV__
  ? developmentApiUrl()
  : process.env.EXPO_PUBLIC_API_URL;
