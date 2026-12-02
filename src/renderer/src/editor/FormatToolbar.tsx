// The selection toolbar: a CodeMirror tooltip above the selection's start (below the selection only where the editor has no room above) whose
// buttons run the format commands, in three groups: inline formats and the
// link, code, then block formats; Revise ends it, and grows the bar into a field
// (ReviseField). CodeMirror positions it through the CSSOM
// and styles it with constructed sheets, so it works under the production
// CSP; React renders the buttons into the tooltip.
import { syntaxTree } from '@codemirror/language'
import { EditorSelection, Prec, type EditorState, type Extension } from '@codemirror/state'
import {
  EditorView,
  keymap,
  showTooltip,
  type Command,
  type KeyBinding,
  type Rect,
  type Tooltip,
  type TooltipView,
} from '@codemirror/view'
import { Fragment, useCallback, useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { t } from '../i18n'
import { formatKeyRan } from '../commands/formatMenu'
import { editorFormatKeys } from '../commands/registry'
import { registryKeys } from './registryKeys'
import type { ShowAlertMenu } from './alertMenu'
import {
  BAR_END,
  BAR_GAP,
  barContent,
  BUTTON_SIZE,
  FloatButton,
  FloatSeparator,
  floatTheme,
  NOTCH_X,
  SEPARATOR_WIDTH,
  useFloatTip,
} from './floating'
import { fadeIn } from './motion'
import { formatCommand, formatState, selectionHasLink, type ToolbarFormat } from './formats'
import { openLinkDialog } from './LinkDialog'
import { ReviseField, type Reviser } from './ReviseField'
import { TOOLBAR_GROUPS, toolbarTip } from './toolbarButtons'
import { anchorRect, notchOffset } from './toolbarPlacement'
import { breaksBefore, planRows } from './toolbarRows'
import { popupBox } from './theme'
import {
  barFocusIsFree,
  hideToolbar,
  releaseBarFocus,
  toolbarOff,
  toolbarState,
  toolbarStateExtension,
  toolbarVisible,
} from './toolbarState'

interface ToolbarProps {
  view: EditorView
  state: EditorState
  showAlertMenu: ShowAlertMenu
  reviser: Reviser | undefined
  /** The groups (counted from the second) that start a new row. */
  breaks: ReadonlySet<number>
  onRevising: (revising: boolean) => void
}

function headingFromToolbar(view: EditorView) {
  if (!formatCommand('heading')(view)) return
  const line = view.state.doc.lineAt(view.state.selection.main.head)
  view.dispatch({
    selection: EditorSelection.cursor(line.to),
    scrollIntoView: true,
  })
}

type ShowMenu = (view: EditorView, anchor: Element) => Promise<void>

/** Focus goes back to the editor after the menu, unless it is elsewhere now (the user may have gone to another field). */
function popUp(view: EditorView, button: HTMLElement, show: ShowMenu) {
  const bar = button.closest('.cm-float-bar')
  void show(view, button).finally(() => {
    if (view.dom.isConnected && barFocusIsFree(bar ?? button)) view.focus()
  })
}

function press(view: EditorView, id: ToolbarFormat, button: HTMLElement, props: ToolbarProps) {
  // Focus goes back to the editor: a screen reader's press focused the button.
  if (id === 'alert') popUp(view, button, props.showAlertMenu)
  else if (id === 'heading') headingFromToolbar(view)
  // A link already selected is removed; otherwise the dialog asks for its address
  // (and gives focus back to the editor when it closes).
  else if (id === 'link' && !selectionHasLink(view.state)) return openLinkDialog(view)
  else formatCommand(id)(view)
  if (id !== 'alert') view.focus()
}

function FormatToolbar(props: ToolbarProps) {
  const { view, state, reviser, onRevising } = props
  const active = formatState(state)
  const tip = useFloatTip(view)
  const [revising, setRevising] = useState(false)
  const revise = useCallback(
    (on: boolean) => {
      // Sized for the field before React draws it, so CodeMirror places the bar by its new size.
      onRevising(on)
      setRevising(on)
    },
    [onRevising],
  )
  // The field held focus: it goes back to the editor, or the bar would close with it.
  const closeField = useCallback(() => {
    revise(false)
    view.focus()
  }, [revise, view])
  if (revising && reviser) return <ReviseField view={view} reviser={reviser} onClose={closeField} />
  return (
    <>
      <div
        role="toolbar"
        aria-label={t('format.toolbar')}
        className="cm-float-buttons"
        data-devot-part="format-toolbar"
      >
        {TOOLBAR_GROUPS.map((group, n) => (
          <Fragment key={group[0]!.id}>
            {n > 0 && <FloatSeparator broken={props.breaks.has(n)} />}
            {group.map((b) => (
              <FloatButton
                key={b.id}
                label={t(b.label)}
                icon={b.icon}
                tip={toolbarTip(b)}
                pressed={active[b.id]}
                popup={b.id === 'alert'}
                onShowTip={tip.show}
                onHideTip={tip.hide}
                onPress={(el) => {
                  tip.hide()
                  press(view, b.id, el, props)
                }}
              />
            ))}
          </Fragment>
        ))}
        {reviser ? (
          <>
            <FloatSeparator broken={props.breaks.has(TOOLBAR_GROUPS.length)} />
            <FloatButton
              label={t('revise.button')}
              icon="format.revise"
              tip={{ title: t('revise.button') }}
              onShowTip={tip.show}
              onHideTip={tip.hide}
              onPress={() => {
                tip.hide()
                revise(true)
              }}
            />
          </>
        ) : null}
      </div>
      {tip.bubble}
    </>
  )
}

/** The editor's box: the visible area the selection's start must be in. */
function visibleArea(view: EditorView): Rect {
  const root = view.dom.getRootNode()
  return (root instanceof ShadowRoot ? root.host : view.dom).getBoundingClientRect()
}

function createToolbar(
  view: EditorView,
  showAlertMenu: ShowAlertMenu,
  reviser: Reviser | undefined,
): TooltipView {
  const dom = document.createElement('div')
  dom.className = 'cm-float-bar cm-format-toolbar'
  const root = createRoot(barContent(dom))
  let breaks: ReadonlySet<number> = new Set()
  const render = (state: EditorState) =>
    root.render(
      <FormatToolbar
        view={view}
        state={state}
        showAlertMenu={showAlertMenu}
        reviser={reviser}
        breaks={breaks}
        onRevising={setRevising}
      />,
    )
  const groupWidths = [
    ...TOOLBAR_GROUPS.map((group) => group.length * BUTTON_SIZE),
    ...(reviser ? [BUTTON_SIZE] : []),
  ]
  // Through the CSSOM (the production CSP allows no style attributes). The
  // buttons wrap between groups, never past the editor's width, and the bar is
  // as wide as its widest row; a bar that fits keeps one row at its own width.
  let layout = ''
  let rowsKey = ''
  let revising = false
  let room = 0
  const fit = (space: { left: number; right: number }) => {
    const width = Math.max(0, Math.floor(space.right - space.left))
    room = width
    if (revising) {
      dom.style.maxWidth = `${width}px`
      dom.style.width = `${Math.min(REVISE_WIDTH, width)}px`
      layout = ''
      return { resized: true, rewrapped: false }
    }
    const plan = planRows(groupWidths, SEPARATOR_WIDTH, width - 2 * BAR_END)
    const key = `${width} ${plan.rows.join()} ${plan.width}`
    if (key === layout) return { resized: false, rewrapped: false }
    layout = key
    const rewrapped = plan.rows.join() !== rowsKey
    rowsKey = plan.rows.join()
    const wrapped = plan.rows.length > 1
    breaks = breaksBefore(plan.rows)
    dom.style.maxWidth = `${width}px`
    dom.style.width = wrapped ? `${plan.width + 2 * BAR_END}px` : ''
    dom.toggleAttribute('data-wrapped', wrapped)
    if (wrapped) dom.style.setProperty('--float-rows', String(plan.rows.length))
    else dom.style.removeProperty('--float-rows')
    return { resized: true, rewrapped }
  }
  const setRevising = (on: boolean) => {
    revising = on
    dom.toggleAttribute('data-revising', on)
    layout = ''
    if (on) dom.toggleAttribute('data-wrapped', false)
    fit({ left: 0, right: room })
    view.requestMeasure()
  }
  let anchorX = 0
  const aimNotch = () => {
    const box = dom.getBoundingClientRect()
    const x = notchOffset(anchorX, box.left, box.width, NOTCH_X)
    dom.style.setProperty('--float-notch-x', `${x}px`)
  }
  return {
    dom,
    // Rendered and sized before CodeMirror measures it, so it is placed by its real size.
    mount: () => {
      fit(popupBox(view))
      flushSync(() => render(view.state))
    },
    // The editor's width changed (a resized window): wrap again and place it anew.
    positioned: (space) => {
      const { resized, rewrapped } = fit(space)
      if (rewrapped) flushSync(() => render(view.state))
      if (resized) view.requestMeasure()
      aimNotch()
    },
    update: (update) => {
      // A tree that reached further may settle buttons the parser had not
      // reached; rebound keys (a reconfigured editor) change the tooltips.
      if (
        update.docChanged ||
        update.selectionSet ||
        update.transactions.some((tr) => tr.reconfigured) ||
        syntaxTree(update.state) !== syntaxTree(update.startState)
      )
        render(update.state)
    },
    // The line box at the selection's start; null (scrolled out of the
    // editor's box) makes CodeMirror hide the bar until it scrolls back in.
    getCoords: (pos) => {
      const anchor = anchorRect(
        view.coordsAtPos(pos, 1),
        view.coordsAtPos(view.state.selection.main.to, -1),
        visibleArea(view),
      )
      anchorX = anchor?.left ?? anchorX
      return anchor as Rect
    },
    offset: { x: -NOTCH_X, y: BAR_GAP },
    resize: false,
    // Unmount outside CodeMirror's (and possibly React's) update.
    destroy: () => {
      releaseBarFocus(view, dom)
      queueMicrotask(() => root.unmount())
    },
  }
}

const toolbarTooltip = (showAlertMenu: ShowAlertMenu, reviser: Reviser | undefined) => {
  const create = (view: EditorView) => createToolbar(view, showAlertMenu, reviser)
  return showTooltip.compute(
    [toolbarState, toolbarOff, 'selection', 'doc'],
    (state): Tooltip | null =>
      toolbarVisible(state) ? { pos: state.selection.main.from, above: true, create } : null,
  )
}

const hide: Command = (view) => {
  if (!toolbarVisible(view.state)) return false
  view.dispatch({ effects: hideToolbar.of(null) })
  return true
}

// The format keys come from the command registry (the keys in effect). A
// key run here is noted, so the Format menu does not run it again (see
// commands/formatMenu.ts). Above the default keymap: Mod-i would otherwise
// select the parent syntax.
const formatKeys = registryKeys(() => {
  const bindings: KeyBinding[] = [
    ...editorFormatKeys().map(({ format, key }) => {
      const run = formatCommand(format)
      return {
        key,
        run: (view: EditorView) => {
          formatKeyRan(format)
          return run(view)
        },
        preventDefault: true,
      }
    }),
    { key: 'Escape', run: hide },
  ]
  return Prec.high(keymap.of(bindings))
})

/** The field's width at most; never wider than the editor. */
const REVISE_WIDTH = 400
const fieldRadius = 'calc(var(--radius-floating-bar) - var(--size-float-toolbar-end))'

const theme = EditorView.theme({
  '.cm-tooltip.cm-format-toolbar': {
    // Its own width, not what is left right of the selection; at most the
    // editor's (set when placed).
    width: 'max-content',
  },
  // Too many buttons for one row: the rows are `size.float-toolbar-height` each,
  // wrapped between groups, and a separator at a break stands across the bar as
  // the line break. Its width is set when placed.
  '.cm-tooltip.cm-float-bar.cm-format-toolbar[data-wrapped]': {
    height: 'auto',
    paddingBlock: '0',
  },
  '.cm-format-toolbar[data-wrapped] .cm-float-content': { display: 'block', width: '100%' },
  '.cm-format-toolbar[data-wrapped] .cm-float-buttons': { flexWrap: 'wrap', width: '100%' },
  '.cm-format-toolbar[data-wrapped] .cm-float-button': {
    marginBlock: 'var(--size-float-toolbar-end)',
  },
  // Revise grows the bar into a field: its own height, the field's width.
  '.cm-tooltip.cm-float-bar.cm-format-toolbar[data-revising]': {
    height: 'auto',
    padding: 'var(--size-float-toolbar-end)',
  },
  '.cm-format-toolbar[data-revising] .cm-float-content': {
    display: 'block',
    width: '100%',
  },
  '.cm-revise': {
    display: 'flex',
    flexDirection: 'column',
    gap: 'var(--space-2)',
    animation: fadeIn,
  },
  '.cm-revise-row': {
    display: 'flex',
    alignItems: 'center',
    gap: 'var(--space-3)',
  },
  '.cm-revise-input': {
    flex: '1',
    minWidth: '0',
    height: 'var(--size-float-button)',
    boxSizing: 'border-box',
    margin: '0',
    padding: '0 var(--space-4)',
    border: '0',
    borderRadius: fieldRadius,
    outline: 'none',
    backgroundColor: 'var(--color-fill-control)',
    color: 'var(--color-text-primary)',
    font: 'inherit',
    fontSize: 'var(--font-size-body)',
  },
  '.cm-revise-input::placeholder': { color: 'var(--color-text-tertiary)' },
  '.cm-revise-input:focus-visible': {
    boxShadow: 'inset 0 0 0 1px var(--color-focus-ring)',
  },
  '.cm-revise-send': {
    display: 'flex',
    flexShrink: '0',
    alignItems: 'center',
    justifyContent: 'center',
    width: 'var(--size-float-button)',
    height: 'var(--size-float-button)',
    padding: '0',
    border: '0',
    borderRadius: 'var(--radius-capsule)',
    backgroundColor: 'var(--color-accent-fill)',
    color: 'var(--color-accent-on-fill)',
    transition: 'background-color var(--motion-duration-color) var(--motion-easing-standard)',
  },
  '.cm-revise-send:disabled': {
    backgroundColor: 'var(--color-fill-track)',
    color: 'var(--color-text-tertiary)',
  },
  '.cm-revise-send:focus-visible, .cm-revise-route:focus-visible': {
    outline: '2px solid var(--color-focus-ring)',
    outlineOffset: '1px',
  },
  '.cm-revise-route': {
    display: 'flex',
    alignSelf: 'flex-start',
    alignItems: 'center',
    gap: 'var(--space-2)',
    height: 'var(--size-menu-row)',
    padding: '0 var(--space-3)',
    border: '0',
    borderRadius: 'var(--radius-button)',
    backgroundColor: 'transparent',
    color: 'var(--color-text-secondary)',
    font: 'inherit',
    fontSize: 'var(--font-size-footnote)',
    whiteSpace: 'nowrap',
  },
  '.cm-revise-route:hover': { backgroundColor: 'var(--color-fill-tool-hover)' },
  '.cm-revise-route[data-state="failed"]': {
    color: 'var(--color-text-destructive)',
  },
  '.cm-revise .icon': {
    display: 'block',
    flexShrink: '0',
    backgroundColor: 'currentColor',
  },
  '.cm-revise .icon-svg': { display: 'block', flexShrink: '0' },
  '.cm-revise .icon-sm': {
    width: 'var(--size-icon-sm)',
    height: 'var(--size-icon-sm)',
  },
  '.cm-revise .icon-xs': { width: 'var(--space-5)', height: 'var(--space-5)' },
  '.cm-format-toolbar .cm-float-separator[data-break]': {
    flexBasis: '100%',
    height: '0',
    margin: '0',
    border: '0',
  },
})

/** The selection toolbar and the format shortcuts; `showAlertMenu` opens the Alert button's pop-up, `reviser` revises the selection (Revise is left out without it). */
export function formatToolbar(showAlertMenu: ShowAlertMenu, reviser?: Reviser): Extension {
  return [
    toolbarStateExtension,
    toolbarTooltip(showAlertMenu, reviser),
    formatKeys(),
    floatTheme,
    theme,
  ]
}
