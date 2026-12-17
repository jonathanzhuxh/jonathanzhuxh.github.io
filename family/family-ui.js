/**
 * Shared lightweight UI helpers for /family/ applications.
 * Zero external dependencies, safe escaping, and accessible toast/dialog utilities.
 */

export function el(id) {
  return document.getElementById(id);
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function todayIso(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function nowTimeHm(date = new Date()) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function formatMoney(amount, currency = 'SGD', decimals = 2) {
  const n = Number(amount || 0);
  const abs = Math.abs(n).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  const sign = n < 0 ? '-' : '';
  return currency ? `${sign}${currency} ${abs}` : `${sign}${abs}`;
}

export function createToastController(elementId = 'toast') {
  let timer = null;
  return function showToast(message, isError = false, durationMs = 2800) {
    const node = typeof elementId === 'string' ? document.getElementById(elementId) : elementId;
    if (!node) return;
    node.textContent = String(message ?? '');
    node.classList.toggle('is-error', Boolean(isError));
    node.classList.toggle('error', Boolean(isError));
    node.classList.remove('hidden', 'fam-hidden');
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      node.classList.add('hidden', 'fam-hidden');
    }, durationMs);
  };
}

export function openDialog(dialog) {
  if (!dialog) return;
  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
}

export function closeDialog(dialog) {
  if (!dialog) return;
  if (typeof dialog.close === 'function' && dialog.open) {
    dialog.close();
  } else {
    dialog.removeAttribute('open');
  }
}
