import { parseVault } from './vault.js?v=4';
import { createVaultStore } from '/shared/vault-store-core.js?v=1';

export function fingerprint(vault) {
  return vault ? [vault.password.box.iv, vault.content.iv, vault.passkey?.box.iv ?? ''].join('.') : null;
}

export const { saveLocalVault, readLocalVault, readPublishedVault } = createVaultStore({
  localKey: 'jonathan-private-vault-v1',
  publishedPath: '/private/vault.json',
  parseVault,
  errorLabel: 'Unable to read vault',
});
