// An HTML document's page (docs/specs/html-documents.md): Rust's page on `devot-plugin://localhost/__page/` in a sandboxed frame,
// an opaque origin, which shows the note's text in a frame of its own under a policy without network. The text goes over a port
// handed to that page once; the text the reader selects, and its box, come back over it and bring up the Revise bar.
import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { preloadReviseField, ReviseField } from '../editor/lazyReviseField'
import { t } from '../i18n'
import { Icon } from '../icons/Icon'
import {
  copyRevision,
  hasAgentSession,
  sendToAgent,
  useRouteMenu,
  type ReviseRoute,
} from '../revise'
import { useEditorSetting } from '../editorSettings'
import { useStable } from '../stable'
import type { TextStore } from '../textStore'
import { placeReviseBar, type Box } from './placeBar'

/** The UI tests serve the same page under the test server (tests/ui/htmlPage.ts). */
export const PAGE_URL = DEVOT_UI_TEST
  ? `${location.origin}/__devot-page/`
  : 'devot-plugin://localhost/__page/'

/** Typing in Split redraws the page once it pauses, as the preview does for a long note. */
export const REDRAW_MS = 300

/** The field's width at most; never wider than the page. */
const REVISE_WIDTH = 400
const ROUTES: readonly ReviseRoute[] = ['copy']

interface Selection {
  text: string
  box: Box
}

const isBox = (box: unknown): box is Box =>
  typeof box === 'object' &&
  box !== null &&
  (['x', 'y', 'width', 'height'] as const).every((key) =>
    Number.isFinite((box as Record<string, unknown>)[key]),
  )

export function HtmlPage({
  text,
  noteId,
  title,
}: {
  text: TextStore
  noteId: string
  title: string
}) {
  const section = useRef<HTMLElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [revising, setRevising] = useState(false)
  const isRevising = useStable(() => revising)
  const showRoutes = useRouteMenu()
  const webImages = useEditorSetting('loadRemoteImages')

  useEffect(() => {
    const element = frame.current
    if (!element) return
    let port: MessagePort | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let shown: string | undefined
    const send = () => {
      shown = text.get()
      port?.postMessage({ kind: 'page', html: shown })
    }
    const connect = () => {
      port?.close()
      setSelection(null)
      const channel = new MessageChannel()
      port = channel.port1
      port.onmessage = (event: MessageEvent<unknown>) => {
        const data = event.data as { kind?: unknown; text?: unknown; box?: unknown } | null
        if (data?.kind !== 'selection' || typeof data.text !== 'string') return
        const selected = data.text
        if (selected.trim() === '' || !isBox(data.box)) {
          setSelection(null)
          setRevising(false)
        } else {
          preloadReviseField()
          setSelection({ text: selected, box: data.box })
        }
      }
      element.contentWindow?.postMessage({ devot: 1, kind: 'connect' }, '*', [channel.port2])
      send()
    }
    element.addEventListener('load', connect)
    // A redraw replaces the document, and the selection with it; an open field keeps its request and its answer.
    const redraw = () => {
      if (text.get() === shown) return
      send()
      if (!isRevising()) setSelection(null)
    }
    const unsubscribe = text.subscribe(() => {
      clearTimeout(timer)
      timer = setTimeout(redraw, REDRAW_MS)
    })
    return () => {
      clearTimeout(timer)
      unsubscribe()
      element.removeEventListener('load', connect)
      port?.close()
    }
  }, [text, isRevising])

  // The bar is placed again, and the field sized again, when the pane resizes.
  const [room, setRoom] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const page = section.current
    if (!page) return
    const observer = new ResizeObserver(() =>
      setRoom((was) =>
        was.width === page.clientWidth && was.height === page.clientHeight
          ? was
          : { width: page.clientWidth, height: page.clientHeight },
      ),
    )
    observer.observe(page)
    return () => observer.disconnect()
  }, [])

  // The field loads after the bar opens and grows it, so the bar is placed again at its new size.
  const [barSize, setBarSize] = useState({ width: 0, height: 0 })
  const observeBar = useCallback((element: HTMLDivElement | null) => {
    bar.current = element
    if (!element) return
    const observer = new ResizeObserver(() =>
      setBarSize((was) =>
        was.width === element.offsetWidth && was.height === element.offsetHeight
          ? was
          : { width: element.offsetWidth, height: element.offsetHeight },
      ),
    )
    observer.observe(element)
    return () => {
      observer.disconnect()
      bar.current = null
    }
  }, [])

  useLayoutEffect(() => {
    const placed = bar.current
    const page = section.current
    const shown = frame.current
    if (!placed || !page || !shown || !selection || room.width === 0 || barSize.height === 0) return
    const css = getComputedStyle(page)
    const px = (name: string) => Number.parseFloat(css.getPropertyValue(name)) || 0
    const margin = px('--space-4')
    if (revising) placed.style.width = `${Math.min(REVISE_WIDTH, room.width - 2 * margin)}px`
    else placed.style.removeProperty('width')
    const box = selection.box
    const at = placeReviseBar(
      { ...box, x: box.x + shown.offsetLeft, y: box.y + shown.offsetTop },
      { width: placed.offsetWidth, height: placed.offsetHeight },
      room,
      { gap: px('--space-3'), margin },
    )
    placed.style.left = `${at.left}px`
    placed.style.top = `${at.top}px`
  }, [selection, revising, room, barSize])

  const findAgent = useCallback(() => hasAgentSession(noteId), [noteId])
  const send = (route: ReviseRoute, request: string) => {
    const ask = { noteId, selection: selection?.text ?? '', request }
    if (route === 'copy') return copyRevision(ask, true)
    if (route === 'agent') return sendToAgent(ask, true)
    return Promise.reject(new Error(`E_REVISE_ROUTE ${route}`))
  }

  return (
    <section
      ref={section}
      className="html-page"
      data-devot-part="html-page"
      aria-label={t('htmlPage.label')}
    >
      <iframe
        ref={frame}
        className="html-page-frame"
        sandbox="allow-scripts"
        allow=""
        referrerPolicy="no-referrer"
        title={title || t('htmlPage.label')}
        src={webImages ? PAGE_URL : `${PAGE_URL}local`}
      />
      {selection ? (
        <div
          ref={observeBar}
          className="html-page-revise"
          data-revising={revising ? '' : undefined}
        >
          {revising ? (
            <Suspense fallback={null}>
              <ReviseField
                routes={ROUTES}
                findAgent={findAgent}
                showRoutes={showRoutes}
                send={send}
                onClose={() => setRevising(false)}
              />
            </Suspense>
          ) : (
            <button
              type="button"
              className="html-page-revise-button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setRevising(true)}
            >
              <Icon name="format.revise" size="sm" />
              {t('revise.button')}
            </button>
          )}
        </div>
      ) : null}
    </section>
  )
}
