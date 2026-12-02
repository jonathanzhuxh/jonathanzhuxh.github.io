export const PROJECTS = new Map([
  ['career', '/App_Career_Studio/?entry=3'],
  ['newspaper', '/App_Newspaper/'],
  ['newspaper-morning', '/App_Newspaper/morning.html'],
  ['newspaper-evening', '/App_Newspaper/evening.html'],
]);

function destination(route) {
  return PROJECTS.get(route) ?? (route === 'settings' || route === 'history' ? '/private/#' + route : '/private/');
}

export function safeRoute(route) {
  return PROJECTS.has(route) || route === 'settings' || route === 'history' ? route : '';
}

export function accessPath(route, recovery = false) {
  const path = recovery ? '/private/recovery/' : '/private/login/';
  const next = safeRoute(route);
  return next ? path + '?next=' + next + (next === 'career' ? '&entry=3' : '') : path;
}

export function continueTo(route) {
  location.replace(destination(safeRoute(route)));
}
