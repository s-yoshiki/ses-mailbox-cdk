/** Splits "a@x.com, b@y.org; c@z.net" into addresses, dropping blanks and `Name <addr>` wrappers. */
export function parseAddressList(input: string): string[] {
  return input
    .split(/[,;\n]+/)
    .map((entry) => /<([^>]+)>/.exec(entry)?.[1] ?? entry)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export const looksLikeAddress = (value: string): boolean =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

/** The subject of a reply: one `Re:` however many replies came before. */
export const replySubject = (subject: string): string =>
  /^re:/i.test(subject.trim()) ? subject : `Re: ${subject}`;

export const quoteBody = (text: string, from: string, at: string): string =>
  `\n\n${new Date(at).toLocaleString('ja-JP')} ${from}:\n${text
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')}`;
