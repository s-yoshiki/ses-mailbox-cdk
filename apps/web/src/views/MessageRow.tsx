import type { MessageSummary } from '@repo/api-contract';
import { AlertCircle, Check, Paperclip, Star } from 'lucide-react';
import { personLabel, shortDate } from '../lib/format';
import styles from './mail.module.css';

type Props = {
  message: MessageSummary;
  selected?: boolean;
  sender?: { name: string; address: string };
  snippet?: string;
  onClick: () => void;
};

const deliveryLabels: Record<string, string> = {
  failed: '送信失敗',
  sending: '送信中',
  delayed: '配信遅延',
  delivered: '配信済み',
  rejected: '拒否',
  bounced: '配信エラー',
  complained: '苦情',
};
const avatarColors = ['#e7efff', '#fce8e6', '#e6f4ea', '#fff3d6', '#f2e8ff', '#e2f5f5'];

export function MessageRow({ message, selected = false, sender, snippet, onClick }: Props) {
  const person = sender ?? message.from;
  const label = personLabel(person);
  const initials = (person?.name || person?.address || '?').trim().slice(0, 1).toUpperCase();
  const colorIndex =
    [...(person?.address ?? label)].reduce((sum, char) => sum + char.charCodeAt(0), 0) %
    avatarColors.length;
  const status = message.deliveryStatus;
  const statusLabel = status && deliveryLabels[status];
  return (
    <button
      aria-current={selected}
      className={`${styles.row} ${!message.read ? styles.unread : ''} ${selected ? styles.selected : ''}`}
      onClick={onClick}
    >
      <span className={styles.avatar} style={{ backgroundColor: avatarColors[colorIndex] }}>
        {initials}
      </span>
      <span className={styles.rowMain}>
        <span className={styles.rowTop}>
          <span className={styles.sender}>{label}</span>
          <span className={styles.rowMeta}>
            {message.starred && (
              <Star size={14} className={styles.star} fill="currentColor" aria-label="スター付き" />
            )}
            {message.hasAttachments && <Paperclip size={14} aria-label="添付ファイルあり" />}
            <time>{shortDate(message.receivedAt)}</time>
          </span>
        </span>
        <span className={styles.subjectLine}>
          <span className={styles.subject}>{message.subject || '(件名なし)'}</span>
          {statusLabel && (
            <span
              className={`${styles.delivery} ${status !== 'delivered' && status !== 'sending' ? styles.deliveryError : ''}`}
            >
              {status === 'delivered' ? (
                <Check size={12} />
              ) : status !== 'sending' ? (
                <AlertCircle size={12} />
              ) : null}
              {statusLabel}
            </span>
          )}
        </span>
        <span className={styles.snippet}>{snippet ?? message.snippet}</span>
      </span>
      {!message.read && <span className={styles.unreadDot} aria-label="未読" />}
    </button>
  );
}

export function ListSkeleton() {
  return (
    <div role="status" aria-label="メールを読み込み中" className={styles.loading}>
      {[1, 2, 3, 4].map((index) => (
        <div key={index} className="skeleton" />
      ))}
    </div>
  );
}
