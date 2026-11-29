import { useRef } from 'react'
import { t } from './i18n'
import { Icon } from './icons/Icon'
import { useModalDialog } from './modalDialog'

/**
 * A modal confirmation. Escape or Cancel declines. Cancel takes the keyboard,
 * so Return declines too; with `confirmFirst` the confirming button does, and
 * Return confirms. When it goes away, focus returns to whatever had it before
 * it opened, if that is still on the page and nothing else took focus meanwhile.
 *
 * `destructive` marks an action that loses something for good: it draws as a
 * centred card, the action above Cancel. The buttons keep the same document
 * order either way, so the keyboard does not change.
 */
export function ConfirmDialog(props: {
  message: string
  detail: string
  confirm: string
  /** In place of Cancel, for a choice between two ways on; Escape still takes it. */
  cancel?: string
  confirmFirst?: boolean
  destructive?: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const confirmButton = useRef<HTMLButtonElement>(null)
  const { confirmFirst } = props
  const dialog = useModalDialog({
    onCancel: props.onCancel,
    returnFocus: 'opener',
    // showModal focuses the first button, Cancel.
    onOpen: () => {
      if (confirmFirst) confirmButton.current?.focus()
    },
  })
  return (
    <dialog
      {...dialog}
      className={props.destructive ? 'confirm confirm-destructive' : 'confirm'}
      aria-labelledby="confirm-message"
      aria-describedby="confirm-detail"
    >
      {props.destructive ? (
        <span className="confirm-icon">
          <Icon name="trash" size="lg" />
        </span>
      ) : null}
      <p id="confirm-message" className="confirm-message">
        {props.message}
      </p>
      <p id="confirm-detail" className="confirm-detail">
        {props.detail}
      </p>
      <div className="confirm-actions">
        <button type="button" className="button" onClick={props.onCancel} autoFocus>
          {props.cancel ?? t('dialog.cancel')}
        </button>
        <button
          type="button"
          className={props.destructive ? 'button button-destructive' : 'button button-default'}
          onClick={props.onConfirm}
          ref={confirmButton}
        >
          {props.confirm}
        </button>
      </div>
    </dialog>
  )
}
