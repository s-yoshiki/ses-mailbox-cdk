/**
 * Character bi-grams for searching Japanese, which has no spaces to split on. `打ち合わせ` becomes
 * `打ち ち合 合わ わせ`. A single character is kept as it is. Latin words are lower-cased and kept
 * whole so that `Meeting` is still found by `meeting`.
 */
export function tokenize(text: string): string {
  const tokens: string[] = [];
  for (const run of text
    .normalize('NFKC')
    .toLowerCase()
    .split(/[\s\p{P}\p{S}]+/u)) {
    if (!run) continue;
    if (/^[a-z0-9]+$/.test(run)) {
      tokens.push(run);
      continue;
    }
    const chars = [...run];
    if (chars.length === 1) tokens.push(run);
    for (let i = 0; i + 1 < chars.length; i++) tokens.push(chars[i]! + chars[i + 1]!);
  }
  return tokens.join(' ');
}

export const snippetOf = (text: string, length = 140): string =>
  text.replace(/\s+/g, ' ').trim().slice(0, length);
