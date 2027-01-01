/* Privacy Mode masking helpers — pure string transforms, zero dependencies,
   zero storage. Consumed by future surfaces once Privacy Mode is wired in. */

/* Keeps the first 2 characters of each word and replaces the rest with "*".
   "Hannah Stratton" -> "Ha**** St******" */
export function maskName(name: string): string {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed) return '';
  return trimmed
    .split(/\s+/)
    .map((word) => {
      if (word.length <= 2) return word;
      return word.slice(0, 2) + '*'.repeat(word.length - 2);
    })
    .join(' ');
}

/* Keeps the "@" (if present), the first 2 and last 2 characters, and fills
   the middle with "****".
   "@hannah_model" -> "@ha****el" */
export function maskUsername(username: string): string {
  const raw = typeof username === 'string' ? username.trim() : '';
  if (!raw) return '';
  const hasAt = raw.startsWith('@');
  const value = hasAt ? raw.slice(1) : raw;
  if (value.length <= 4) return raw;
  return (hasAt ? '@' : '') + value.slice(0, 2) + '****' + value.slice(-2);
}

/* Masks the local part after its first 2 characters ("ha****") and masks the
   domain name except its first and last letter, keeping the TLD intact.
   "hannah.s@gmail.com" -> "ha****@g***l.com" */
export function maskEmail(email: string): string {
  const raw = typeof email === 'string' ? email.trim() : '';
  if (!raw) return '';
  const at = raw.indexOf('@');
  if (at <= 0) return '****';
  const local = raw.slice(0, at);
  const domain = raw.slice(at + 1);
  if (!domain) return local.slice(0, 2) + '****@';
  const maskedLocal = (local.length <= 2 ? local : local.slice(0, 2)) + '****';

  const dot = domain.lastIndexOf('.');
  if (dot <= 0) {
    if (domain.length <= 2) return maskedLocal + '@' + domain;
    return maskedLocal + '@' + domain.slice(0, 1) + '*'.repeat(domain.length - 2) + domain.slice(-1);
  }
  const name = domain.slice(0, dot);
  const tld = domain.slice(dot);
  const maskedName =
    name.length <= 2 ? name : name.slice(0, 1) + '*'.repeat(name.length - 2) + name.slice(-1);
  return maskedLocal + '@' + maskedName + tld;
}
