import { createRouter } from '/shared/routes-core.js?v=1';

export const FAMILY_APPS = new Map([
  ['family-finance', '/app_family_finance/'],
  ['family-storage', '/app_family_storage/'],
  ['little-orbit', '/app_little_orbit/'],
]);

export const { safeRoute, accessPath, continueTo } = createRouter({
  apps: FAMILY_APPS,
  basePath: '/family/',
  loginPath: '/family/login/',
  recoveryPath: '/family/recovery/',
  settingsPath: '/family/settings/',
});
