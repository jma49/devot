// An HTML document's page (docs/specs/html-documents.md): Rust's page on `devot-plugin://localhost/__page/` in a sandboxed frame,
// an opaque origin, which shows the note's text in a frame of its own under a policy without network. The text goes over a port
// handed to that page once; the text the reader selects comes back over it.
import { useEffect, useRef, useState } from 'react'
import { revisionPrompt } from '../../../core/htmlDocument'
import { writeClipboardText } from '../clipboard'
import { format, t } from '../i18n'
import type { TextStore } from '../textStore'

/** The UI tests serve the same page under the test server (tests/ui/htmlPage.ts). */
export const PAGE_URL = DEVOT_UI_TEST
  ? `${location.origin}/__devot-page/`
  : 'devot-plugin://localhost/__page/'

/** Typing in Split redraws the page once it pauses, as the preview does for a long note. */
export const REDRAW_MS = 300
const COPIED_MS = 1500

type Copy = 'idle' | 'copied' | 'failed'

export function HtmlPage({
  text,
  noteId,
  title,
}: {
  text: TextStore
  noteId: string
  title: string
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  const selection = useRef('')
  const [copy, setCopy] = useState<Copy>('idle')

  useEffect(() => {
    const element = frame.current
    if (!element) return
    let port: MessagePort | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const send = () => port?.postMessage({ kind: 'page', html: text.get() })
    const connect = () => {
      port?.close()
      const channel = new MessageChannel()
      port = channel.port1
      port.onmessage = (event: MessageEvent<unknown>) => {
        const data = event.data as { kind?: unknown; text?: unknown } | null
        if (data?.kind === 'selection' && typeof data.text === 'string')
          selection.current = data.text
      }
      element.contentWindow?.postMessage({ devot: 1, kind: 'connect' }, '*', [channel.port2])
      send()
    }
    element.addEventListener('load', connect)
    const unsubscribe = text.subscribe(() => {
      clearTimeout(timer)
      timer = setTimeout(send, REDRAW_MS)
    })
    return () => {
      clearTimeout(timer)
      unsubscribe()
      element.removeEventListener('load', connect)
      port?.close()
    }
  }, [text])

  useEffect(() => {
    if (copy === 'idle') return
    const timer = setTimeout(() => setCopy('idle'), COPIED_MS)
    return () => clearTimeout(timer)
  }, [copy])

  const copyPrompt = () => {
    const prompt = revisionPrompt(
      { id: noteId, title },
      {
        intro: (name, id) => format(t('htmlPage.promptIntro'), { title: name, id }),
        selection: t('htmlPage.promptSelection'),
        ask: t('htmlPage.promptAsk'),
      },
      selection.current,
    )
    writeClipboardText(prompt).then(
      () => setCopy('copied'),
      () => setCopy('failed'),
    )
  }

  return (
    <section className="html-page" data-devot-part="html-page" aria-label={t('htmlPage.label')}>
      <div className="html-page-bar">
        <span className="caption">{t('htmlPage.label')}</span>
        <button
          type="button"
          className="button html-page-copy"
          title={t('htmlPage.copyPromptTitle')}
          onClick={copyPrompt}
        >
          {copy === 'copied'
            ? t('htmlPage.copied')
            : copy === 'failed'
              ? t('htmlPage.copyFailed')
              : t('htmlPage.copyPrompt')}
        </button>
      </div>
      <iframe
        ref={frame}
        className="html-page-frame"
        sandbox="allow-scripts"
        allow=""
        referrerPolicy="no-referrer"
        title={title || t('htmlPage.label')}
        src={PAGE_URL}
      />
    </section>
  )
}
