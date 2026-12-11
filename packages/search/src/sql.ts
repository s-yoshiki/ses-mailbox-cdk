import type { ParsedQuery } from './query';

/** Escapes `%`, `_` and the escape character, so that a search word is matched literally. */
export const likePattern = (word: string): string => `%${word.replace(/[\\%_]/g, '\\$&')}%`;

type Built = { sql: string; params: Array<string | number> };

/**
 * The SQL for a search over a set of Parquet files. Every user-supplied value is a bound
 * parameter; only the number of `?` varies. Scoring puts subject matches before body matches.
 */
export function buildSearchSql(
  files: string[],
  mailboxIds: string[],
  query: ParsedQuery,
  limit: number,
): Built {
  const params: Array<string | number> = [];
  const where: string[] = [];
  const like = (columns: string[], word: string) => {
    const pattern = likePattern(word);
    params.push(...columns.map(() => pattern));
    return `(${columns.map((column) => `${column} ILIKE ? ESCAPE '\\'`).join(' OR ')})`;
  };

  where.push(`mailbox_id IN (${mailboxIds.map(() => '?').join(', ')})`);
  params.push(...mailboxIds);

  for (const term of query.terms) {
    where.push(
      like(['subject', 'body', 'from_address', 'from_name', 'to_text', 'attachment_names'], term),
    );
  }
  for (const word of query.from) where.push(like(['from_address', 'from_name'], word));
  for (const word of query.to) where.push(like(['to_text'], word));
  for (const word of query.subject) where.push(like(['subject'], word));
  if (query.hasAttachment) where.push('has_attachment');
  if (query.after) {
    where.push('received_at >= ?');
    params.push(`${query.after}T00:00:00.000Z`);
  }
  if (query.before) {
    where.push('received_at < ?');
    // `before` includes that whole day: `~` sorts after every character of a timestamp.
    params.push(`${query.before}~`);
  }

  // Score and excerpt come first in the select, so their parameters come first too.
  const scoreParams: string[] = [];
  const score = query.terms.length
    ? query.terms
        .map((term) => {
          scoreParams.push(likePattern(term));
          return `(CASE WHEN subject ILIKE ? ESCAPE '\\' THEN 1 ELSE 0 END)`;
        })
        .join(' + ')
    : '0';
  const excerptTerm = query.terms[0] ?? query.subject[0] ?? query.from[0] ?? '';
  const excerptParams = excerptTerm ? [excerptTerm] : [];
  const excerpt = excerptTerm
    ? `substr(body, greatest(1, strpos(lower(body), lower(?)) - 40), 140)`
    : `substr(body, 1, 140)`;

  const list = files.map((file) => `'${file.replaceAll("'", "''")}'`).join(', ');
  return {
    sql: `SELECT mailbox_id, message_key, received_at, ${excerpt} AS excerpt, ${score} AS score
FROM read_parquet([${list}], union_by_name = true)
WHERE ${where.join('\n  AND ')}
ORDER BY score DESC, received_at DESC
LIMIT ${Math.trunc(limit)}`,
    params: [...excerptParams, ...scoreParams, ...params],
  };
}
