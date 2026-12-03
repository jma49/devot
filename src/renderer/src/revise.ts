// Revising a selected part of a note or an HTML document (docs/specs/revising.md): where the request can go, and the prompt
// Copy as Prompt puts on the clipboard.
import { useCallback, useRef } from 'react'
import { revisionPrompt, type RevisionRequest } from '../../core/revision'
import { writeClipboardText } from './clipboard'
import { invoke } from './ipc'
import { useContextMenu, type MenuGroups } from './contextMenu'
import { format, t, type MessageKey } from './i18n'

export type ReviseRoute = 'agent' | 'ai' | 'copy'

export const routeLabel = (route: ReviseRoute): MessageKey => `revise.route.${route}`

export interface RouteMenuTarget {
  current: ReviseRoute
  routes: readonly ReviseRoute[]
}

const ROUTE_MENU: MenuGroups<ReviseRoute, RouteMenuTarget> = [
  (['agent', 'ai', 'copy'] as const).map((route) => ({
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

/** Whether the Claude Code conversation that wrote the note can be found (src-tauri/src/revise_session.rs). */
export async function hasAgentSession(noteId: string): Promise<boolean> {
  try {
    return (await invoke<unknown>('revise_session_find', { noteId })) === true
  } catch {
    return false
  }
}

/** Hands the change to that conversation; it resolves once the conversation's turn has ended. */
export function sendToAgent(ask: RevisionRequest, html: boolean): Promise<void> {
  return invoke('revise_session_send', { noteId: ask.noteId, prompt: revisionText(ask, html) })
}
