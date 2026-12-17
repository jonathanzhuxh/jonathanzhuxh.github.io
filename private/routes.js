import { createRouter } from '/shared/routes-core.js?v=1';

export const PROJECTS = new Map([
  ['private-memory', '/app_private_memory/'],
  ['career', '/app_career_studio/'],
  ['newspaper', '/app_newspaper/'],
  ['eps', '/project_eps/'],
]);

export const { safeRoute, accessPath, continueTo } = createRouter({
  apps: PROJECTS,
  basePath: '/private/',
  loginPath: '/private/login/',
  recoveryPath: '/private/recovery/',
  settingsPath: '/private/settings/',
});
