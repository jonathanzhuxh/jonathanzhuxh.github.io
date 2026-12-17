import { parseVault } from './vault.js?v=1';
import { createVaultStore } from '/shared/vault-store-core.js?v=1';

export function fingerprint(vault) {
  if (!vault) return null;
  const userParts = (vault.users || []).map((u) => {
    const pks = (u.passkeys || []).map((p) => p.box.iv).join(',');
    return `${u.member}:${u.password.box.iv}:${pks}`;
  });
  return [vault.content.iv, ...userParts].join('|');
}

export const { saveLocalVault, readLocalVault, readPublishedVault } = createVaultStore({
  localKey: 'jz-family-vault-v1',
  publishedPath: '/family/vault.json',
  parseVault,
  errorLabel: 'Unable to read family vault',
});
