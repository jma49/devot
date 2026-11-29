import { useLayoutEffect, useRef, useState, type RefObject, type SyntheticEvent } from 'react'
import { useStable } from './stable'

/**
 * How focus goes back when the dialog leaves the page:
 * - `close`: the dialog is closed, so the web view gives focus back to what had it before it opened.
 * - `opener`: it is only removed, and what had focus when it first rendered takes it back,
 *   if that is still on the page and nothing else took focus meanwhile.
 * - `none`: it is only removed; its owner places focus itself.
 */
export type ReturnFocus = 'close' | 'opener' | 'none'

export interface ModalDialogOptions {
  /** Escape. The dialog stays open: its owner takes it off the page. */
  onCancel: () => void
  /** While true Escape does nothing, and with `followClose` a close the web view made opens it again. */
  busy?: boolean
  /** A close the dialog did not ask for (the web view's own) cancels it too. */
  followClose?: boolean
  /** Runs right after the dialog opens, once showModal has focused its first control. */
  onOpen?: () => void
  returnFocus?: ReturnFocus
}

export interface ModalDialogProps {
  ref: RefObject<HTMLDialogElement | null>
  onCancel: (event: SyntheticEvent<HTMLDialogElement>) => void
  onClose: ((event: SyntheticEvent<HTMLDialogElement>) => void) | undefined
}

const nothing = () => {}

/** The element with focus, inside the editor's shadow root the one that has it there. */
function focusedElement(): HTMLElement | null {
  let active = document.activeElement
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
  return active instanceof HTMLElement ? active : null
}

/**
 * A native modal `<dialog>` that opens when it mounts and leaves when its owner takes it off the page.
 * Spread the result on the `<dialog>`; its closing motion is `dialogMotion.ts`'s, keyed on its class.
 */
export function useModalDialog(options: ModalDialogOptions): ModalDialogProps {
  const { onCancel, busy = false, followClose = false, returnFocus = 'close' } = options
  const ref = useRef<HTMLDialogElement>(null)
  // Read during the first render, before showModal moves focus into the dialog.
  const [opener] = useState(() => (returnFocus === 'opener' ? focusedElement() : null))
  const [leave] = useState(() => returnFocus)
  const opened = useStable(options.onOpen ?? nothing)
  useLayoutEffect(() => {
    const el = ref.current
    if (el) {
      if (!el.open) el.showModal()
      opened()
    }
    return () => {
      if (leave === 'close') el?.close()
      if (leave !== 'opener') return
      // Deferred: a dialog still on the page was only remounted (StrictMode).
      queueMicrotask(() => {
        if (!el || el.isConnected || !opener?.isConnected) return
        const active = document.activeElement
        if (active && active !== document.body) return
        opener.focus()
      })
    }
  }, [opened, leave, opener])
  return {
    ref,
    onCancel: (event) => {
      event.preventDefault()
      if (!busy) onCancel()
    },
    // WebKit stops honouring preventDefault after a few Escapes in a row and closes the dialog itself.
    // A close queued before the dialog was shown again is stale, and one from a dialog inside it is not its own.
    onClose: followClose
      ? (event) => {
          const el = ref.current
          if (event.target !== event.currentTarget || !el || el.open) return
          if (busy) el.showModal()
          else onCancel()
        }
      : undefined,
  }
}
