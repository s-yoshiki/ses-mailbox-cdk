const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** Today's mail shows the time, older mail the date. */
export function shortDate(iso: string, now = new Date()): string {
  const date = new Date(iso);
  return sameDay(date, now)
    ? date.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric' });
}

export const personLabel = (person?: { name: string; address: string }): string =>
  person ? person.name || person.address : '(不明)';

export const FOLDER_LABELS = {
  inbox: '受信箱',
  sent: '送信済み',
  draft: '下書き',
  archive: 'アーカイブ',
  junk: '迷惑メール',
  trash: 'ゴミ箱',
} as const;

export const formatSize = (bytes: number): string =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 ** 2
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / 1024 ** 2).toFixed(1)} MB`;
