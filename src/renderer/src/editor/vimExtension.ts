import type { Extension } from '@codemirror/state'
import { EditorView, ViewPlugin, keymap } from '@codemirror/view'
import { Vim, getCM, vim } from '@replit/codemirror-vim'
import type { ActionFn } from '@replit/codemirror-vim'
import { readClipboardText } from '../clipboard'
import { t } from '../i18n'
import { vimModeReport } from './vim'

const vimTheme = EditorView.theme({
  '&.cm-editor .cm-fat-cursor': {
    background: 'var(--color-text-primary)',
    color: 'var(--color-surface-editor) !important',
  },
  '&:not(.cm-focused) .cm-fat-cursor': { outlineColor: 'var(--color-text-primary)' },
  '.cm-vim-panel': {
    background: 'var(--color-surface-editor)',
    color: 'var(--color-text-primary)',
    fontFamily: 'var(--font-family-ui)',
  },
  '.cm-vim-panel input': { color: 'var(--color-text-primary)' },
  '.cm-vim-message': { color: 'var(--color-text-secondary) !important' },
  '.cm-searchMatch': { backgroundColor: 'var(--color-accent-selection)' },
})

const inCommandMode = (view: EditorView): boolean => {
  const state = getCM(view)?.state.vim
  return state != null && !state.insertMode
}

/** Undo restores the selection an operator made, which Vim would take for a visual selection. */
const vimHistoryKey = (key: 'u' | '<C-r>') => (view: EditorView) => {
  const cm = getCM(view)
  const state = cm?.state.vim
  if (!cm || !state || state.insertMode) return false
  if (state.visualMode) Vim.handleKey(cm, '<Esc>', 'user')
  Vim.handleKey(cm, key, 'user')
  return true
}

// macOS's Control editing keys, which Vim leaves unmapped outside insert mode, would change the note.
const commandModeKeys = keymap.of([
  { key: 'Mod-z', run: vimHistoryKey('u') },
  { key: 'Mod-Shift-z', run: vimHistoryKey('<C-r>') },
  { key: 'Mod-y', run: vimHistoryKey('<C-r>') },
  ...['Ctrl-d', 'Ctrl-h', 'Ctrl-k', 'Ctrl-o', 'Ctrl-t', 'Ctrl-Alt-h'].map((key) => ({
    key,
    run: inCommandMode,
  })),
])

/**
 * Tab outside insert mode stays in the note. CodeMirror lets a Tab within two
 * seconds of an Escape move focus out of the editor before any keymap sees it,
 * and Escape is the key Vim users press most; so this stops Tab on its way in.
 */
const tabStaysInNote = ViewPlugin.define((view) => {
  const keep = (event: KeyboardEvent) => {
    if (event.key !== 'Tab' || event.metaKey || event.ctrlKey || event.altKey) return
    if (!inCommandMode(view)) return
    event.preventDefault()
    event.stopPropagation()
  }
  view.dom.addEventListener('keydown', keep, true)
  return { destroy: () => view.dom.removeEventListener('keydown', keep, true) }
})

/**
 * Outside insert mode, text an input method commits is a Vim key. A Chinese
 * input method passes letters on as keys but commits full-width punctuation
 * (U+FF0C, U+FF1A) itself, which would land in the note; its ASCII form is the
 * key meant. Any other single character goes to Vim as it is, for `r` or `f`.
 * Only typed text: a drop or a spelling correction is not a key.
 */
const imeTextIsKeys = ViewPlugin.define((view) => {
  const take = (event: InputEvent) => {
    if (event.inputType !== 'insertText' || !inCommandMode(view)) return
    event.preventDefault()
    event.stopPropagation()
    const cm = getCM(view)
    const text = event.data ?? ''
    const ascii = text.normalize('NFKC')
    const key = /^[!-~]$/.test(ascii) ? ascii : [...text].length === 1 ? text : null
    if (cm && key) Vim.handleKey(cm, key, 'user')
  }
  view.contentDOM.addEventListener('beforeinput', take, true)
  return { destroy: () => view.contentDOM.removeEventListener('beforeinput', take, true) }
})

type Register = ReturnType<ReturnType<typeof Vim.getRegisterController>['getRegister']>
/** The library's own actions, which an action is called on. */
interface VimActions {
  continuePaste(...args: [...Parameters<ActionFn>, text: string, register: Register]): void
}

// The library reads the + register through the page's clipboard API, for
// which WebKit shows its own Paste button; the app reads it instead. The
// clipboard comes back later: if the note or the caret changed meanwhile, the
// paste would land somewhere else, so it is dropped.
Vim.defineAction('paste', function (this: VimActions, cm, actionArgs, state) {
  const register = Vim.getRegisterController().getRegister(actionArgs.registerName)
  if (actionArgs.registerName !== '+') {
    this.continuePaste(cm, actionArgs, state, register.toString(), register)
    return
  }
  const before = cm.cm6.state
  readClipboardText().then(
    (text) => {
      const now = cm.cm6.state
      if (now.doc !== before.doc || !now.selection.eq(before.selection)) return
      this.continuePaste(cm, actionArgs, state, text, register)
    },
    () => {
      const message = document.createElement('div')
      message.className = 'cm-vim-message'
      message.textContent = t('editor.vimClipboardUnreadable')
      cm.openNotification(message, { bottom: true, duration: 15000 })
    },
  )
})

export function loadVim(): Extension {
  return [
    vimTheme,
    vim(),
    commandModeKeys,
    tabStaysInNote,
    imeTextIsKeys,
    ViewPlugin.define((view) => {
      const cm = getCM(view)!
      const scroller = view.dom.closest<HTMLElement>('.editor-scroll')
      const { getScrollInfo, scrollTo } = cm
      if (scroller) {
        // Vim's local coordinates start at the content, inside the note viewport's padding.
        const origin = () => {
          const content = view.contentDOM.getBoundingClientRect()
          const box = scroller.getBoundingClientRect()
          return {
            left: content.left - box.left + scroller.scrollLeft,
            top: content.top - box.top + scroller.scrollTop,
          }
        }
        cm.getScrollInfo = () => {
          const offset = origin()
          return {
            left: scroller.scrollLeft - offset.left,
            top: scroller.scrollTop - offset.top,
            height: scroller.scrollHeight,
            width: scroller.scrollWidth,
            clientHeight: scroller.clientHeight,
            clientWidth: scroller.clientWidth,
          }
        }
        cm.scrollTo = (x, y) => {
          const offset = origin()
          if (x != null) scroller.scrollLeft = x + offset.left
          if (y != null) scroller.scrollTop = y + offset.top
        }
      }
      const report = () => {
        const state = cm.state.vim
        const mode = state?.insertMode ? 'insert' : state?.visualMode ? 'visual' : 'normal'
        for (const listener of view.state.facet(vimModeReport)) listener(mode)
      }
      cm.on('vim-mode-change', report)
      report()
      return {
        destroy: () => {
          cm.getScrollInfo = getScrollInfo
          cm.scrollTo = scrollTo
          cm.off('vim-mode-change', report)
          for (const listener of view.state.facet(vimModeReport)) listener(null)
        },
      }
    }),
  ]
}
