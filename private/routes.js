export const PROJECTS = new Map([
  ['career', '/app_career_studio/'],
  ['newspaper', '/app_newspaper/'],
  ['newspaper-morning', '/app_newspaper/morning.html'],
  ['newspaper-evening', '/app_newspaper/evening.html'],
  ['history', '/app_private_history/'],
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
