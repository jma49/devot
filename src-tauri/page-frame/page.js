// The page between the main window and an HTML document (docs/specs/html-documents.md). Its one frame is sandboxed (an opaque
// origin) and shows the document as `srcdoc`, which inherits this page's policy: the document's own scripts and styles run, it
// loads nothing from the network but https images, and it cannot navigate. The main window hands in a port once and sends the
// text over it; the only thing that goes back is the text the reader selects.
'use strict'
;(() => {
  const frame = document.querySelector('iframe')
  const DOCTYPE = /^﻿?\s*<!doctype[^>]*>/i
  const MAX_SELECTION_CHARS = 20000
  // Runs first in the document, after its doctype so the page keeps standards mode.
  const BRIDGE =
    '<script>(()=>{let t;document.addEventListener("selectionchange",()=>{clearTimeout(t);t=setTimeout(()=>{' +
    'parent.postMessage({devot:1,kind:"selection",text:String(getSelection())},"*")},150)})})()</' +
    'script>'
  let port = null
  let shown = null

  const show = (html) => {
    if (html === shown) return
    shown = html
    const head = DOCTYPE.exec(html)
    frame.srcdoc = head ? head[0] + BRIDGE + html.slice(head[0].length) : BRIDGE + html
  }

  addEventListener('message', (event) => {
    const message = event.data
    if (event.source === frame.contentWindow) {
      if (
        port &&
        message &&
        message.devot === 1 &&
        message.kind === 'selection' &&
        typeof message.text === 'string'
      )
        port.postMessage({ kind: 'selection', text: message.text.slice(0, MAX_SELECTION_CHARS) })
      return
    }
    if (port || event.source !== parent || event.ports.length !== 1) return
    if (!message || message.devot !== 1 || message.kind !== 'connect') return
    port = event.ports[0]
    port.onmessage = (sent) => {
      const data = sent.data
      if (data && data.kind === 'page' && typeof data.html === 'string') show(data.html)
    }
  })
})()
