import { AlertDialog } from '@base-ui/react/alert-dialog';
import styles from './settings.module.css';

export function ConfirmAction({
  label,
  title,
  description,
  onConfirm,
}: {
  label: string;
  title: string;
  description: string;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger render={<button type="button" />}>{label}</AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={styles.dialogBackdrop} />
        <AlertDialog.Popup className={styles.dialogPopup}>
          <AlertDialog.Title className={styles.dialogTitle}>{title}</AlertDialog.Title>
          <AlertDialog.Description className={styles.dialogDescription}>
            {description}
          </AlertDialog.Description>
          <div className={styles.dialogActions}>
            <AlertDialog.Close render={<button type="button" />}>キャンセル</AlertDialog.Close>
            <AlertDialog.Close
              render={<button type="button" className={styles.dangerButton} onClick={onConfirm} />}
            >
              実行する
            </AlertDialog.Close>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
