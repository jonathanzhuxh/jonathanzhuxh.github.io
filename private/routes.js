export const PROJECTS = new Map([
  ['career', '/private/career-studio/'],
  ['newspaper', '/private/newspaper/'],
  ['newspaper-morning', '/private/newspaper/morning/'],
  ['newspaper-evening', '/private/newspaper/evening/'],
  ['history', '/private/history/'],
]);

function destination(route) {
  return PROJECTS.get(route) ?? (route === 'history' ? '/private/history/' : route === 'settings' ? '/private/#settings' : '/private/');
}

export function safeRoute(route) {
  return PROJECTS.has(route) || route === 'settings' || route === 'history' ? route : '';
}

export function accessPath(route, recovery = false) {
  const path = recovery ? '/private/recovery/' : '/private/login/';
  const next = safeRoute(route);
  return next ? path + '?next=' + next + (next === 'career' ? '&entry=4' : '') : path;
}

export function continueTo(route) {
  location.replace(destination(safeRoute(route)));
}
