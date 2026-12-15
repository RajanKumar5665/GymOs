export const gymPath = location.pathname.match(/^\/g\/[a-z][a-z0-9-]*(?=\/|$)/)?.[0] ?? '';
export const portalPath = location.pathname.slice(gymPath.length) || '/';
export const gymApiBase = gymPath ? '/api' + gymPath + '/v1' : (import.meta.env.VITE_API_URL || '/api/v1');

export function sharedGymUrl(slug: string, hostname?: string, kind?: string) {
  const prefix = slug + '.';
  return kind === 'SUBDOMAIN' && hostname?.startsWith(prefix) && hostname.endsWith('.vercel.app')
    ? 'https://' + hostname.slice(prefix.length) + '/g/' + slug
    : undefined;
}
