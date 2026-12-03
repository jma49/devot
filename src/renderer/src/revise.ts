// Revising a selected part of a note or an HTML document (docs/specs/revising.md): where the request can go, and the prompt
// Copy as Prompt puts on the clipboard.
import { useCallback, useRef } from 'react'
import { revisionPrompt, type RevisionRequest } from '../../core/revision'
import { writeClipboardText } from './clipboard'
import { useContextMenu, type MenuGroups } from './contextMenu'
import { format, t, type MessageKey } from './i18n'

export type ReviseRoute = 'ai' | 'copy'

export const routeLabel = (route: ReviseRoute): MessageKey => `revise.route.${route}`

export interface RouteMenuTarget {
  current: ReviseRoute
  routes: readonly ReviseRoute[]
}

const ROUTE_MENU: MenuGroups<ReviseRoute, RouteMenuTarget> = [
  (['ai', 'copy'] as const).map((route) => ({
    action: route,
    label: routeLabel(route),
    shown: (target: RouteMenuTarget) => target.routes.includes(route),
    checked: (target: RouteMenuTarget) => target.current === route,
  })),
]

/** Opens the route menu under `anchor`; `pick` hears the route chosen. */
export type ShowRoutes = (
  anchor: Element,
  target: RouteMenuTarget,
  pick: (route: ReviseRoute) => void,
) => Promise<void>

export function useRouteMenu(): ShowRoutes {
  const picked = useRef<((route: ReviseRoute) => void) | undefined>(undefined)
  const show = useContextMenu('reviseRoute', ROUTE_MENU, (route) => picked.current?.(route))
  return useCallback(
    (anchor, target, pick) => {
      picked.current = pick
      const at = anchor.getBoundingClientRect()
      return show(target, { x: at.left, y: at.bottom })
    },
    [show],
  )
}

export function revisionText(ask: RevisionRequest, html: boolean): string {
  return revisionPrompt(ask, {
    intro: (id) => format(t(html ? 'revise.promptIntroHtml' : 'revise.promptIntro'), { id }),
    selection: t('revise.promptSelection'),
    request: t('revise.promptRequest'),
    tools: t(html ? 'revise.promptToolsHtml' : 'revise.promptTools'),
  })
}

export function copyRevision(ask: RevisionRequest, html: boolean): Promise<void> {
  return writeClipboardText(revisionText(ask, html))
}
