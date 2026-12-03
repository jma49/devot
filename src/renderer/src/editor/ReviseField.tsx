// The selection toolbar grown into a field (docs/specs/revising.md): the change asked for, a Send button and where the
// request goes. Enter sends, Escape goes back to the buttons, and the selection stays as it was. A note's toolbar and an
// HTML page's bar both show it: its sheet is adopted by the root it is drawn in, the editor's shadow root or the document.
import type { EditorView } from '@codemirror/view'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { errorCode } from '../../../core/errors'
import { logFailure } from '../failure'
import { t } from '../i18n'
import { Icon } from '../icons/Icon'
import { isImeKey } from '../ime'
import { routeLabel, type ReviseRoute, type ShowRoutes } from '../revise'

/** How the editor's owner revises a selection; `send` resolves once the request has gone its way. */
export interface Reviser {
  routes: () => readonly ReviseRoute[]
  /** Whether the agent that wrote the note can take the change; it becomes the route when it can. */
  findAgent: () => Promise<boolean>
  showRoutes: ShowRoutes
  send: (view: EditorView, route: ReviseRoute, request: string) => Promise<void>
}

/** How long Copied shows before the bar goes back to its buttons. */
export const COPIED_MS = 1200

/** The route last used, for the next field this session. */
let lastRoute: ReviseRoute | undefined

type State = { kind: 'typing' } | { kind: 'sending' } | { kind: 'copied' } | { kind: 'failed' }

const fieldRadius = 'calc(var(--radius-floating-bar) - var(--size-float-toolbar-end))'

const CSS = `
@keyframes revise-in { from { opacity: 0 } }
.revise { display: flex; flex-direction: column; gap: var(--space-2); animation: revise-in var(--motion-duration-fade) var(--motion-easing-standard); }
.revise-row { display: flex; align-items: center; gap: var(--space-3); }
.revise-input { flex: 1; min-width: 0; height: var(--size-float-button); box-sizing: border-box; margin: 0; padding: 0 var(--space-4); border: 0; border-radius: ${fieldRadius}; outline: none; background-color: var(--color-fill-control); color: var(--color-text-primary); font: inherit; font-size: var(--font-size-body); }
.revise-input::placeholder { color: var(--color-text-tertiary); }
.revise-input:focus-visible { box-shadow: inset 0 0 0 1px var(--color-focus-ring); }
.revise-send { display: flex; flex-shrink: 0; align-items: center; justify-content: center; width: var(--size-float-button); height: var(--size-float-button); padding: 0; border: 0; border-radius: var(--radius-capsule); background-color: var(--color-accent-fill); color: var(--color-accent-on-fill); transition: background-color var(--motion-duration-color) var(--motion-easing-standard); }
.revise-send:disabled { background-color: var(--color-fill-track); color: var(--color-text-tertiary); }
.revise-send:focus-visible, .revise-route:focus-visible { outline: var(--size-focus-ring) solid var(--color-focus-ring); outline-offset: var(--size-focus-ring); }
.revise-route { display: flex; align-self: flex-start; align-items: center; gap: var(--space-2); height: var(--size-menu-row); padding: 0 var(--space-3); border: 0; border-radius: var(--radius-button); background-color: transparent; color: var(--color-text-secondary); font: inherit; font-size: var(--font-size-footnote); white-space: nowrap; }
.revise-route:hover { background-color: var(--color-fill-tool-hover); }
.revise-route[data-state="failed"] { color: var(--color-text-destructive); }
.revise .icon { display: block; flex-shrink: 0; background-color: currentColor; }
.revise .icon-svg { display: block; flex-shrink: 0; }
.revise .icon-sm { width: var(--size-icon-sm); height: var(--size-icon-sm); }
.revise .icon-xs { width: var(--space-5); height: var(--space-5); }
`

let sheet: CSSStyleSheet | undefined

function adoptSheet(root: Node) {
  if (!(root instanceof Document || root instanceof ShadowRoot)) return
  if (!sheet) {
    sheet = new CSSStyleSheet()
    sheet.replaceSync(CSS)
  }
  if (!root.adoptedStyleSheets.includes(sheet))
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet]
}

function statusText(state: State, route: ReviseRoute): string {
  if (state.kind === 'copied') return t('revise.copied')
  if (state.kind === 'sending' && route === 'agent') return t('revise.sendingAgent')
  if (state.kind === 'failed' && route === 'agent') return t('revise.agentFailed')
  if (state.kind === 'failed' && route === 'copy') return t('revise.copyFailed')
  return t(routeLabel(route))
}

export function ReviseField({
  routes: given,
  findAgent,
  showRoutes,
  send: sendRequest,
  onClose,
}: {
  routes: readonly ReviseRoute[]
  findAgent: () => Promise<boolean>
  showRoutes: ShowRoutes
  send: (route: ReviseRoute, request: string) => Promise<void>
  onClose: () => void
}) {
  const [agent, setAgent] = useState(false)
  const routes: readonly ReviseRoute[] = agent ? ['agent', ...given] : given
  const [route, setRoute] = useState<ReviseRoute>(
    lastRoute && given.includes(lastRoute) ? lastRoute : (given[0] ?? 'copy'),
  )
  const [request, setRequest] = useState('')
  const [state, setState] = useState<State>({ kind: 'typing' })
  const field = useRef<HTMLInputElement>(null)
  const open = useRef(true)
  const picked = useRef(false)

  useEffect(() => {
    open.current = true
    let current = true
    void findAgent().then((found) => {
      if (!current || !found) return
      setAgent(true)
      if (!picked.current && (lastRoute === undefined || lastRoute === 'agent')) setRoute('agent')
    })
    return () => {
      current = false
      open.current = false
    }
  }, [findAgent])

  useLayoutEffect(() => {
    if (field.current) adoptSheet(field.current.getRootNode())
  }, [])
  useEffect(() => field.current?.focus(), [])
  useEffect(() => {
    if (state.kind !== 'copied') return
    const timer = setTimeout(onClose, COPIED_MS)
    return () => clearTimeout(timer)
  }, [state, onClose])

  const send = () => {
    if (request.trim() === '' || state.kind === 'sending') return
    lastRoute = route
    setState({ kind: 'sending' })
    sendRequest(route, request.trim()).then(
      () => {
        if (!open.current) return
        if (route === 'copy') setState({ kind: 'copied' })
        else onClose()
      },
      (e: unknown) => {
        logFailure(errorCode(e), 'W_REVISE_FAILED')
        if (open.current) setState({ kind: 'failed' })
      },
    )
  }

  const pickRoute = (anchor: HTMLElement) =>
    void showRoutes(anchor, { current: route, routes }, (chosen) => {
      picked.current = true
      setRoute(chosen)
      lastRoute = chosen
    }).finally(() => field.current?.focus())

  const status = statusText(state, route)

  return (
    <div
      className="revise"
      role="group"
      aria-label={t('revise.button')}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || isImeKey(e.nativeEvent)) return
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }}
    >
      <div className="revise-row">
        <input
          ref={field}
          className="revise-input"
          type="text"
          enterKeyHint="send"
          aria-label={t('revise.field')}
          placeholder={t('revise.field')}
          value={request}
          onChange={(e) => {
            setRequest(e.target.value)
            if (state.kind === 'failed') setState({ kind: 'typing' })
          }}
          onKeyDown={(e) => {
            if (isImeKey(e.nativeEvent)) return
            if (e.key === 'Enter') {
              e.preventDefault()
              send()
            }
          }}
        />
        <button
          type="button"
          className="revise-send"
          aria-label={t('revise.send')}
          disabled={request.trim() === '' || state.kind === 'sending'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={send}
        >
          <Icon name="revise.send" size="sm" weight="semibold" />
        </button>
      </div>
      <button
        type="button"
        className="revise-route"
        aria-haspopup="menu"
        title={t('revise.routes')}
        data-state={state.kind}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => pickRoute(e.currentTarget)}
      >
        <Icon name={`revise.route.${route}`} size="sm" />
        <span role="status">{status}</span>
        <Icon name="popup.chevron" size="xs" />
      </button>
    </div>
  )
}
