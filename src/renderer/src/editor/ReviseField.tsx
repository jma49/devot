// The selection toolbar grown into a field (docs/specs/revising.md): the change asked for, a Send button and where the
// request goes. Enter sends, Escape goes back to the buttons, and the selection stays as it was.
import type { EditorView } from '@codemirror/view'
import { useEffect, useRef, useState } from 'react'
import { errorCode } from '../../../core/errors'
import { logFailure } from '../failure'
import { t } from '../i18n'
import { Icon } from '../icons/Icon'
import { isImeKey } from '../ime'
import { routeLabel, type ReviseRoute, type RouteMenuTarget } from '../revise'

/** How the editor's owner revises a selection; `send` resolves once the request has gone its way. */
export interface Reviser {
  routes: () => readonly ReviseRoute[]
  showRoutes: (
    anchor: Element,
    target: RouteMenuTarget,
    pick: (route: ReviseRoute) => void,
  ) => Promise<void>
  send: (view: EditorView, route: ReviseRoute, request: string) => Promise<void>
}

/** How long Copied shows before the bar goes back to its buttons. */
export const COPIED_MS = 1200

/** The route last used, for the next field this session. */
let lastRoute: ReviseRoute | undefined

type State = { kind: 'typing' } | { kind: 'sending' } | { kind: 'copied' } | { kind: 'failed' }

export function ReviseField({
  view,
  reviser,
  onClose,
}: {
  view: EditorView
  reviser: Reviser
  onClose: () => void
}) {
  const routes = reviser.routes()
  const [route, setRoute] = useState<ReviseRoute>(
    lastRoute && routes.includes(lastRoute) ? lastRoute : (routes[0] ?? 'copy'),
  )
  const [request, setRequest] = useState('')
  const [state, setState] = useState<State>({ kind: 'typing' })
  const field = useRef<HTMLInputElement>(null)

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
    reviser.send(view, route, request.trim()).then(
      () => (route === 'copy' ? setState({ kind: 'copied' }) : onClose()),
      (e: unknown) => {
        logFailure(errorCode(e), 'W_REVISE_FAILED')
        setState({ kind: 'failed' })
      },
    )
  }

  const pickRoute = (anchor: HTMLElement) =>
    void reviser
      .showRoutes(anchor, { current: route, routes }, (picked) => {
        setRoute(picked)
        lastRoute = picked
      })
      .finally(() => field.current?.focus())

  const status =
    state.kind === 'copied'
      ? t('revise.copied')
      : state.kind === 'failed' && route === 'copy'
        ? t('revise.copyFailed')
        : t(routeLabel(route))

  return (
    <div className="cm-revise" role="group" aria-label={t('revise.button')}>
      <div className="cm-revise-row">
        <input
          ref={field}
          className="cm-revise-input"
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
            } else if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              onClose()
            }
          }}
        />
        <button
          type="button"
          className="cm-revise-send"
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
        className="cm-revise-route"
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
