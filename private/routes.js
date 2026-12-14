export const PROJECTS = new Map([
  ['private-memory', '/app_private_memory/'],
  ['career', '/app_career_studio/'],
  ['newspaper', '/app_newspaper/'],
  ['family-storage', '/app_family_storage/'],
  ['little-orbit', '/app_little_orbit/'],
  ['eps', '/project_eps/'],
]);

function destination(route) {
  return PROJECTS.get(route) ?? (route === 'settings' ? '/private/settings/' : '/private/');
}

export function safeRoute(route) {
  return PROJECTS.has(route) || route === 'settings' ? route : '';
}

export function accessPath(route, recovery = false) {
  const path = recovery ? '/private/recovery/' : '/private/login/';
  const next = safeRoute(route);
  return next ? path + '?next=' + next : path;
}

export function continueTo(route) {
  location.replace(destination(safeRoute(route)));
}
