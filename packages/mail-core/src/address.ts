/** Lower-cases an address and drops a `+tag`, so that `Alice+news@Example.com` is `alice@example.com`. */
export function normalizeAddress(address: string): string {
  const trimmed = address.trim().toLowerCase();
  const at = trimmed.lastIndexOf('@');
  if (at < 1) return trimmed;
  const local = trimmed.slice(0, at).split('+')[0] ?? '';
  return `${local}@${trimmed.slice(at + 1)}`;
}

export const domainOf = (address: string): string => address.slice(address.lastIndexOf('@') + 1);

/** The keys to try for a recipient, most specific first: the address, then the domain's catch-all. */
export function addressLookupKeys(address: string): string[] {
  const normalized = normalizeAddress(address);
  return [...new Set([address.trim().toLowerCase(), normalized, `*@${domainOf(normalized)}`])];
}
