export const FAMILY_APPS = new Map([
  ['family-finance', '/app_family_finance/'],
  ['family-storage', '/app_family_storage/'],
  ['little-orbit', '/app_little_orbit/'],
]);

function destination(route) {
  return FAMILY_APPS.get(route) ?? (route === 'settings' ? '/family/settings/' : '/family/');
}

export function safeRoute(route) {
  return FAMILY_APPS.has(route) || route === 'settings' ? route : '';
}

export function accessPath(route, recovery = false) {
  const path = recovery ? '/family/recovery/' : '/family/login/';
  const next = safeRoute(route);
  return next ? `${path}?next=${next}` : path;
}

export function continueTo(route) {
  location.replace(destination(safeRoute(route)));
}
