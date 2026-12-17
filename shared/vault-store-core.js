export function createVaultStore({
  localKey,
  publishedPath,
  parseVault,
  errorLabel = 'Unable to read vault',
}) {
  function saveLocalVault(vault, base) {
    try {
      localStorage.setItem(localKey, JSON.stringify({ vault, base }));
      return true;
    } catch {
      return false;
    }
  }

  function readLocalVault() {
    try {
      const item = JSON.parse(localStorage.getItem(localKey));
      return item ? { vault: parseVault(JSON.stringify(item.vault)), base: item.base } : null;
    } catch {
      return null;
    }
  }

  async function readPublishedVault() {
    const url = new URL(publishedPath, location.origin);
    url.searchParams.set('refresh', String(Date.now()));
    const response = await fetch(url, { cache: 'no-store', credentials: 'omit' });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(errorLabel);
    return parseVault(await response.text());
  }

  return { saveLocalVault, readLocalVault, readPublishedVault };
}
