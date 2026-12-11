export type ParsedQuery = {
  /** Words that must all appear somewhere in the mail (subject, body, addresses, attachment names). */
  terms: string[];
  from: string[];
  to: string[];
  subject: string[];
  hasAttachment: boolean;
  /** Inclusive dates, `YYYY-MM-DD`. */
  after?: string | undefined;
  before?: string | undefined;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * `from:alice subject:invoice has:attachment after:2026-01-01 before:2026-12-31 見積 "お支払い 期限"`.
 * Anything that is not a filter is a term, and every term must match.
 */
export function parseQuery(input: string): ParsedQuery {
  const query: ParsedQuery = { terms: [], from: [], to: [], subject: [], hasAttachment: false };
  for (const part of input.match(/(?:[^\s"]+:)?"[^"]*"|\S+/g) ?? []) {
    const colon = part.indexOf(':');
    const key = colon > 0 ? part.slice(0, colon).toLowerCase() : '';
    const value = (colon > 0 ? part.slice(colon + 1) : part).replace(/"/g, '').trim();
    if (!value) continue;
    switch (key) {
      case 'from':
        query.from.push(value);
        break;
      case 'to':
        query.to.push(value);
        break;
      case 'subject':
        query.subject.push(value);
        break;
      case 'has':
        if (value.toLowerCase() === 'attachment') query.hasAttachment = true;
        else query.terms.push(part.replace(/"/g, ''));
        break;
      case 'after':
        if (DATE.test(value)) query.after = value;
        break;
      case 'before':
        if (DATE.test(value)) query.before = value;
        break;
      default:
        // `http://...` and `12:30` are text, not filters.
        query.terms.push(part.replace(/"/g, '').trim());
    }
  }
  return query;
}

export const isEmptyQuery = (query: ParsedQuery): boolean =>
  query.terms.length + query.from.length + query.to.length + query.subject.length === 0 &&
  !query.hasAttachment &&
  !query.after &&
  !query.before;
