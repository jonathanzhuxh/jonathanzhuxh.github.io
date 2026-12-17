export function createRouter({
  apps,
  basePath,
  loginPath,
  recoveryPath,
  settingsPath,
}) {
  function destination(route) {
    return apps.get(route) ?? (route === 'settings' ? settingsPath : basePath);
  }

  function safeRoute(route) {
    return apps.has(route) || route === 'settings' ? route : '';
  }

  function accessPath(route, recovery = false) {
    const path = recovery ? recoveryPath : loginPath;
    const next = safeRoute(route);
    return next ? `${path}?next=${next}` : path;
  }

  function continueTo(route) {
    location.replace(destination(safeRoute(route)));
  }

  return { destination, safeRoute, accessPath, continueTo };
}
