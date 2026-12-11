/**
 * The page an HTML mail is shown in. It lives in a sandboxed iframe with no scripts, and its own
 * policy allows no network at all: remote images (which report that the mail was opened) and
 * stylesheets are not loaded, only inline styles and embedded images.
 */
export function mailDocument(html: string): string {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:">
<base target="_blank"><style>body{font:14px/1.5 system-ui,sans-serif;margin:12px;word-wrap:break-word}img{max-width:100%;height:auto}</style>
</head><body>${html}</body></html>`;
}

/** The sandbox attribute for that iframe: links may open a new tab, and nothing else is allowed. */
export const MAIL_SANDBOX = 'allow-popups allow-popups-to-escape-sandbox';
