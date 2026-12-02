import { isolateHistory } from '@codemirror/commands'
import { EditorSelection, EditorState, type Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import * as Y from 'yjs'
import { readWrites, type AgentWrite } from '../../core/authorship'
import { BODY } from '../../core/notes'
import { undoneWrites } from './editor/authorshipUndo'
import { imageFiles, storeImages } from './attachments'
import { asBlockAt, type AttachContent } from './editor/attachContent'
import { DRAG_BOOK, DRAG_NOTE } from './dragData'
import { errorCode } from '../../core/errors'
import { anchorAt, insertAtAnchor, trackOpenEditor } from './editor/anchoredInsert'
import { linkOpener } from './editor/lineCommands'
import {
  EDITOR_MENU,
  editorMenuTarget,
  lookUpTarget,
  replaceWord,
  spellingWordAt,
  type WordRange,
  type EditorAction,
  type EditorMenuTarget,
} from './editor/editorMenu'
import { redo, undo } from '@codemirror/commands'
import { tauriMenus, useContextMenu, type MenuPoint } from './contextMenu'
import { copyText } from './noteMenu'
import { lookUp, startSpeaking, stopSpeaking } from './textServices'
import type { ShowAlertMenu } from './editor/alertMenu'
import { editorFindTarget } from './editor/find'
import { systemMenus, systemMenusAvailable } from './editor/systemMenu'
import type { Suggester } from '../../core/aiSuggest'
import { aiEditStart, type AiEditChoice, type StartAiEdit } from './editor/aiMenu'
import type { Reviser } from './editor/ReviseField'
import { copyRevision, ROUTE_MENU, type ReviseRoute } from './revise'
import {
  earlyKeysKeptForAnother,
  replayEarlyKeys,
  startEarlyKeys,
  takeEarlyKeys,
  type EarlyKeysTicket,
} from './editor/earlyKeys'
import { newFromSelection, pastePlain } from './editor/noteKeys'
import { editorScrollPane } from './editor/scrollPane'
import {
  editorHandle,
  makingPause,
  REMOTE,
  type EditorHandle,
  type MakingPause,
} from './editor/handle'
import { shadowContainer } from './editor/shadowFrame'
import { reconfigureSetup } from './editor/settings'
import { recount, type EditorCounts } from './editor/counts'
import type { VimEditingMode } from './editor/vim'
import { setToolbarFocus } from './editor/toolbarState'
import { releaseParsedNote } from './editor/markdown'
import { keepUndo, noteState } from './editor/undo'
import { catchUp } from './editor/catchUp'
import {
  authorshipSlot,
  editorTop,
  lockExtensions,
  lockedSlot,
  marksFor,
  noteExtensions,
  PAUSED,
  pausedSlot,
  scrollToTop,
  templateChip,
  templateSlot,
  writeFor,
  writeSlot,
  type EditorLock,
  type EditorPlace,
  type NoteEditorRefs,
} from './editor/noteExtensions'
import { refusedEdits } from './editor/refusedEdits'
import { reconfigureRegistryKeys } from './editor/registryKeys'
import { subscribeKeymap } from './commands/shortcutSettings'
import { FONT_SLOTS } from '../../core/editorSettings'
import { subscribeFontsLoaded } from './fonts'
import { useEditorSettings } from './editorSettings'
import type { FindTarget } from './find/target'
import { keyboardIsFree, typingElsewhere } from './focus'
import type { ShowImageMenu } from './imageMenu'
import type { ViewedImage } from './ImageViewer'
import type { LinkSources } from './linkCompletion'
import { setWriteFocus } from './editor/write'
import type { Core } from './core-client'
import type { ScrollPane } from './preview/scrollSync'
import { clampSelection, clampTop } from './lastState'
import { useLocale } from './liveLocale'

/** A restored version: the core made it, and undo takes it back (editor/undo.ts). */
const RESTORE = 'restore'

export type ApplyRestore = (update: Uint8Array) => void

/**
 * Stores pasted or dropped images and inserts their links at a position that follows edits made meanwhile; if the editor closed by then the link still goes into the note (editor/anchoredInsert.ts). Images that could not be stored go to `refused` with their codes.
 */
function attachImages(
  core: Core,
  noteId: string,
  text: Y.Text,
  refused: (codes: string[]) => void,
): {
  extension: Extension
  choose: (view: EditorView) => void
  attach: AttachContent
} {
  const insert = (view: EditorView, pos: number, files: File[]) => {
    const anchor = anchorAt(text, Math.min(pos, view.state.doc.length))
    void storeImages(noteId, files).then(async (stored) => {
      if (stored.refused.length > 0) refused(stored.refused)
      if (!stored.links) return
      await insertAtAnchor(core, noteId, anchor, stored.links).catch((e: unknown) => {
        // The note was deleted meanwhile; its files go with it.
        console.warn('W_IMAGE_LINK_NOT_INSERTED', noteId, errorCode(e))
      })
    })
  }
  const choose = (view: EditorView) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    input.multiple = true
    input.hidden = true
    const pos = view.state.selection.main.head
    input.addEventListener('change', () => {
      const files = [...(input.files ?? [])].filter((f) => f.type.startsWith('image/'))
      input.remove()
      if (files.length > 0) insert(view, pos, files)
    })
    input.addEventListener('cancel', () => input.remove())
    document.body.appendChild(input)
    input.click()
  }
  const attach: AttachContent = async (view, { images, text: typed }) => {
    const pos = Math.min(view.state.selection.main.head, view.state.doc.length)
    const anchor = anchorAt(text, pos)
    const stored = images.length > 0 ? await storeImages(noteId, images) : null
    const links = stored?.links ? asBlockAt(view.state.doc, pos, stored.links) : ''
    const markdown = links + typed
    if (markdown) await insertAtAnchor(core, noteId, anchor, markdown)
    return stored?.refused ?? []
  }
  const extension = EditorView.domEventHandlers({
    paste(event, view) {
      const files = imageFiles(event.clipboardData)
      if (files.length === 0) return false
      event.preventDefault()
      insert(view, view.state.selection.main.head, files)
      return true
    },
    drop(event, view) {
      const links = event.dataTransfer?.types.includes(DRAG_NOTE)
        ? event.dataTransfer.getData('text/plain')
        : ''
      if (links) {
        event.preventDefault()
        const at = view.posAtCoords({ x: event.clientX, y: event.clientY })
        const pos = at ?? view.state.selection.main.head
        view.dispatch({
          changes: { from: pos, insert: links },
          selection: { anchor: pos + links.length },
          annotations: isolateHistory.of('full'),
          userEvent: 'input.drop',
        })
        view.focus()
        return true
      }
      // A notebook dropped here: its text is not for the note.
      if (event.dataTransfer?.types.includes(DRAG_BOOK)) {
        event.preventDefault()
        return true
      }
      const files = imageFiles(event.dataTransfer)
      if (files.length === 0) return false
      event.preventDefault()
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
      insert(view, pos ?? view.state.selection.main.head, files)
      return true
    },
  })
  return { extension, choose, attach }
}

interface Shown {
  core: Core
  noteId: string
  doc: Y.Doc
  place: EditorPlace
  handle: EditorHandle
  making: MakingPause
  applyStep: ApplyRestore
  /** Lets the note go; `left` is the editor state it was left with. */
  close: (left: EditorState) => void
}

interface EditorBox {
  view: EditorView
  settings: ReturnType<typeof useEditorSettings>
}

interface Props {
  core: Core
  /** Changing it keeps the note shown until the next one has loaded, then swaps the view's state. */
  noteId: string
  /** A body the window opened and holds (`core.hold`) for this note, if any: the editor takes it and the hold. */
  takePreopened?: (core: Core, noteId: string) => Uint8Array | undefined
  /** Whether a note is loading while the previous one stays on screen. */
  onLoading?: (loading: boolean) => void
  /** Focus the body once it loads (a note just created, or Cmd+Return on its row). */
  autoFocus: boolean
  /** With `autoFocus`: only if nothing has the keyboard when the body has loaded (a restore). */
  autoFocusIfFree?: boolean
  /** Kept mounted but out of sight in preview mode, so the text stays live. */
  hidden: boolean
  /** Write mode: the marks of the lines without the caret hidden. */
  write?: boolean
  /** The body changed: `read` gives it, so only a reader that shows it pays for it. */
  onText: (read: () => string) => void
  /** Once this editor has its note's body; never for an editor being left, unlike `onText`, which then reports an empty body. */
  onLoaded?: (text: string) => void
  links: LinkSources
  /** Set while the note is open: applies a restored version (see ApplyRestore). */
  restoreRef?: RefObject<ApplyRestore | null>
  onFind?: (target: FindTarget | null) => void
  showAlertMenu: ShowAlertMenu
  handleRef?: RefObject<EditorHandle | null>
  /** Hears the handle `handleRef` holds as it is published and withdrawn. */
  onHandle?: (handle: EditorHandle | null) => void
  onScrollPane?: (pane: ScrollPane | null) => void
  onOpenImage?: (image: ViewedImage) => void
  showImageMenu?: ShowImageMenu
  /** Where to put the user when the note has loaded, asked once; positions past the end go to the end. */
  initialPlace?: () => Partial<EditorPlace> | undefined
  /** The selection changed or the editor scrolled. The top line is measured only on a scroll, never on a keystroke, and follows edits above it. */
  onPlace?: (noteId: string, place: EditorPlace) => void
  /** Words and characters of the note and the selection, once typing pauses; nothing is counted without it. */
  onCounts?: ((counts: EditorCounts) => void) | undefined
  onVimMode?: ((mode: VimEditingMode) => void) | undefined
  /** The line the caret is on, when it moves to another or the note changes under it. */
  onCaretLine?: ((line: number) => void) | undefined
  onNewFromSelection?: (() => void) | undefined
  /** Edit with AI on the selection (the toolbar's AI button and the editor menu); left out where AI may not edit. */
  onAiEdit?: StartAiEdit | undefined
  /** Next edit suggestions (ghost text); left out where AI may not edit, and the suggestion keys then answer that it may not. */
  suggester?: Suggester | undefined
  /** The user asked for a suggestion and got none; the code says why. */
  onSuggestFailed?: ((code: string) => void) | undefined
  onNewFromLink?: (() => void) | undefined
  onImagesRefused?: (codes: string[]) => void
  onOpenFailed?: (noteId: string, code: string) => void
  /** The core refused typing (the note purged elsewhere, a body over the limit); it is logged either way. */
  onEditRefused?: (noteId: string, code: string) => void
  onChooseTemplate?: (() => void) | undefined
  onOpenNote?: (noteId: string) => void
  /** Shown but not changed: the trial is over without a licence. */
  readOnly?: boolean
  /** While read-only, the text takes no caret either, so a tap raises no keyboard. */
  noKeyboard?: boolean
}

export function NoteEditor({
  core,
  noteId,
  takePreopened,
  onLoading,
  autoFocus,
  autoFocusIfFree = false,
  hidden,
  write = false,
  onText,
  onLoaded,
  links,
  restoreRef,
  onFind,
  showAlertMenu,
  handleRef,
  onHandle,
  onScrollPane,
  onOpenImage,
  showImageMenu,
  initialPlace,
  onPlace,
  onCounts,
  onVimMode,
  onCaretLine,
  onNewFromSelection,
  onAiEdit,
  suggester,
  onSuggestFailed,
  onNewFromLink,
  onImagesRefused,
  onOpenFailed,
  onEditRefused,
  onChooseTemplate,
  onOpenNote,
  readOnly = false,
  noKeyboard = false,
}: Props) {
  const host = useRef<HTMLDivElement>(null)
  const lock = readOnly ? (noKeyboard ? 'noKeyboard' : 'readOnly') : 'none'
  const locked = useRef<EditorLock>(lock)
  // Read once, when the note has loaded.
  const focusOnOpen = useRef(autoFocus)
  const focusOnlyIfFree = useRef(autoFocusIfFree)
  const settings = useEditorSettings()
  const latestSettings = useRef(settings)
  const box = useRef<ReturnType<typeof shadowContainer> | null>(null)
  const editor = useRef<EditorBox | null>(null)
  const shown = useRef<Shown | null>(null)
  const loading = useRef(onLoading)
  const preopened = useRef(takePreopened)
  const alertMenu = useRef(showAlertMenu)
  const report = useRef(onText)
  const loaded = useRef(onLoaded)
  const linkSources = useRef(links)
  const findHandle = useRef(onFind)
  const scrollHandle = useRef(onScrollPane)
  const imageHandlers = useRef({ open: onOpenImage, menu: showImageMenu })
  const placeAsked = useRef(initialPlace)
  const placeReport = useRef(onPlace)
  const countsReport = useRef(onCounts)
  const vimModeReport = useRef(onVimMode)
  const caretLineReport = useRef(onCaretLine)
  const fromSelection = useRef(onNewFromSelection)
  const aiEdit = useRef(onAiEdit)
  const suggestions = useRef(suggester)
  const suggestFailed = useRef(onSuggestFailed)
  const revisedNote = useRef(noteId)
  const routePicked = useRef<((route: ReviseRoute) => void) | undefined>(undefined)
  const showRouteMenu = useContextMenu('reviseRoute', ROUTE_MENU, (route) =>
    routePicked.current?.(route),
  )
  const reviser = useRef<Reviser>({
    routes: () => (aiEdit.current ? ['ai', 'copy'] : ['copy']),
    showRoutes: (anchor, target, pick) => {
      routePicked.current = pick
      const at = anchor.getBoundingClientRect()
      return showRouteMenu(target, { x: at.left, y: at.bottom })
    },
    send: async (view, route, request) => {
      const start = aiEditStart(view.state, 'prompt')
      if (!start) throw new Error('E_REVISE_NO_SELECTION')
      if (route === 'ai') aiEdit.current?.({ ...start, prompt: request })
      else
        await copyRevision({ noteId: revisedNote.current, selection: start.text, request }, false)
    },
  })
  const fromLink = useRef(onNewFromLink)
  const imagesRefused = useRef(onImagesRefused)
  const openFailed = useRef(onOpenFailed)
  const editRefused = useRef(onEditRefused)
  const chooseTemplateRef = useRef(onChooseTemplate)
  const templateOffered = onChooseTemplate !== undefined && !readOnly
  const templateShown = useRef(templateOffered)
  const writing = useRef(write)
  const noteOpener = useRef(onOpenNote)
  const menuAt = useRef<MenuPoint>({ x: 0, y: 0 })
  const pickMenuAction = useCallback((action: EditorAction, target: EditorMenuTarget) => {
    const view = editor.current?.view
    if (!view) return
    switch (action) {
      case 'openLink':
        if (target.link !== null) view.state.facet(linkOpener)?.(target.link)
        return
      case 'copyLink': {
        const link = target.link
        if (link !== null) void copyText(link).catch(() => console.warn('W_LINK_COPY_FAILED'))
        return
      }
      case 'lookUp':
        // From the selection's first character, in its font, so the highlight covers the word.
        if (target.selection !== null) {
          const look = lookUpTarget(view)
          void lookUp(target.selection, look?.at ?? menuAt.current, look?.font)
        }
        return
      case 'newNote':
        view.state.facet(newFromSelection)?.()
        return
      case 'undo':
        undo(view)
        view.focus()
        return
      case 'redo':
        redo(view)
        view.focus()
        return
      case 'pastePlain':
        view.focus()
        void pastePlain(view)
        return
      case 'startSpeaking':
        void startSpeaking(target.selection)
        return
      case 'stopSpeaking':
        void stopSpeaking()
        return
      default:
        // The system's own items act on the web view; the submenus only hold items.
        if (action.startsWith('ai.')) {
          const start = aiEditStart(view.state, action.slice(3) as AiEditChoice)
          if (start) aiEdit.current?.(start)
        }
    }
  }, [])
  const menuWord = useRef<{ view: EditorView; word: WordRange } | null>(null)
  const showEditorMenu = useContextMenu('editor', EDITOR_MENU, pickMenuAction, async () =>
    systemMenusAvailable()
      ? systemMenus({
          word: () => menuWord.current?.word.text ?? null,
          replace: (guess) => {
            const at = menuWord.current
            if (at && !replaceWord(at.view, at.word, guess)) console.warn('W_SPELLING_WORD_CHANGED')
          },
        })
      : tauriMenus(),
  )
  const menuOpener = useRef<(view: EditorView, at: MenuPoint, pos: number | null) => void>(() => {})
  // Before the effect that shows a note, which reads them in the same commit.
  useLayoutEffect(() => {
    menuOpener.current = (view, at, pos) => {
      // The note being left, still on screen while the next one loads: its menu would act on the next.
      if (shown.current?.noteId !== noteId) return
      menuAt.current = at
      const target = editorMenuTarget(
        view.state,
        pos,
        fromSelection.current !== undefined,
        aiEdit.current !== undefined,
      )
      const word = spellingWordAt(view.state, pos)
      menuWord.current = word ? { view, word } : null
      void showEditorMenu(target, at)
    }
    chooseTemplateRef.current = onChooseTemplate
    aiEdit.current = onAiEdit
    suggestions.current = suggester
    suggestFailed.current = onSuggestFailed
    revisedNote.current = noteId
    placeAsked.current = initialPlace
    placeReport.current = onPlace
    countsReport.current = onCounts
    vimModeReport.current = onVimMode
    caretLineReport.current = onCaretLine
    focusOnOpen.current = autoFocus
    focusOnlyIfFree.current = autoFocusIfFree
    report.current = onText
    loaded.current = onLoaded
    linkSources.current = links
    findHandle.current = onFind
    scrollHandle.current = onScrollPane
    fromSelection.current = onNewFromSelection
    fromLink.current = onNewFromLink
    imagesRefused.current = onImagesRefused
    openFailed.current = onOpenFailed
    editRefused.current = onEditRefused
    noteOpener.current = onOpenNote
    loading.current = onLoading
    preopened.current = takePreopened
    alertMenu.current = showAlertMenu
    latestSettings.current = settings
    imageHandlers.current = { open: onOpenImage, menu: showImageMenu }
  })

  useEffect(
    () =>
      subscribeKeymap(() => editor.current?.view.dispatch({ effects: reconfigureRegistryKeys() })),
    [],
  )

  // An imported font face that has loaded changes the text's size: measure again.
  useEffect(() => subscribeFontsLoaded(() => editor.current?.view.requestMeasure()), [])

  const counting = onCounts !== undefined
  useEffect(() => {
    if (counting) editor.current?.view.dispatch({ effects: recount.of(null) })
  }, [counting])

  useEffect(() => {
    if (templateShown.current === templateOffered) return
    templateShown.current = templateOffered
    editor.current?.view.dispatch({
      effects: templateSlot.reconfigure(templateChip(templateOffered, chooseTemplateRef)),
    })
  }, [templateOffered])

  useEffect(() => {
    const view = editor.current?.view
    if (writing.current === write) return
    writing.current = write
    if (!view) return
    // The line at the top stays there: hidden marks and a folded front matter change line heights above it.
    const scroller = box.current?.scroller
    const top = scroller && !hidden ? editorTop(view, scroller) : undefined
    view.dispatch({ effects: writeSlot.reconfigure(writeFor(write, core)) })
    if (scroller && top) scrollToTop(view, scroller, top)
  }, [write, core, hidden])

  // Widgets, hints and tooltips made their text when drawn: a new locale draws the note again, keeping
  // its state (text, selection, undo) and the line at the top.
  const locale = useLocale()
  const drawnIn = useRef(locale)
  useEffect(() => {
    const view = editor.current?.view
    if (drawnIn.current === locale) return
    drawnIn.current = locale
    if (!view) return
    const scroller = box.current?.scroller
    const top = scroller && !hidden ? editorTop(view, scroller) : undefined
    view.setState(view.state)
    if (scroller && top) scrollToTop(view, scroller, top)
  }, [locale, hidden])

  useEffect(() => {
    if (locked.current === lock) return
    locked.current = lock
    editor.current?.view.dispatch({ effects: lockedSlot.reconfigure(lockExtensions(lock)) })
  }, [lock])

  useEffect(() => {
    const now = editor.current
    const s = shown.current
    if (!now || !s || now.settings.authorship === settings.authorship) return
    now.view.dispatch({
      effects: authorshipSlot.reconfigure(marksFor(settings.authorship, s.doc, s.noteId)),
    })
  }, [settings])

  useEffect(() => {
    const now = editor.current
    if (!now || now.settings === settings) return
    const effects = reconfigureSetup(now.settings, settings)
    // The note or code font, its size or the line height change the line heights.
    const remeasure = (
      [
        ...Object.values(FONT_SLOTS.note),
        ...Object.values(FONT_SLOTS.code),
        'fontSize',
        'lineHeight',
      ] as const
    ).some((key) => now.settings[key] !== settings[key])
    now.settings = settings
    if (effects.length > 0) now.view.dispatch({ effects })
    // A setting outside the editor (Glass Transparency) leaves it alone.
    if (effects.length > 0 || remeasure) now.view.requestMeasure()
  }, [settings])

  // Shown again after preview mode: a hidden box can lose its scroll position, and a place restored while hidden is not applied yet.
  useEffect(() => {
    const view = editor.current?.view
    const top = shown.current?.place.top
    const scroller = box.current?.scroller
    if (hidden || !view || !top || !scroller) return
    scrollToTop(view, scroller, top)
  }, [hidden])

  // Keys kept for a note whose switch was called off before its body showed: the note shown next takes them.
  const carriedKeys = useRef<EarlyKeysTicket | undefined>(undefined)
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      // StrictMode mounts again at once; the note stays shown for it.
      queueMicrotask(() => {
        if (mounted.current) return
        carriedKeys.current?.fail()
        carriedKeys.current = undefined
        const view = editor.current?.view
        if (view) shown.current?.close(view.state)
        shown.current = null
        view?.destroy()
        editor.current = null
        box.current = null
        report.current(() => '')
      })
    }
  }, [])

  useLayoutEffect(() => {
    let cancelled = false
    let held = false
    let keys = carriedKeys.current
    carriedKeys.current = undefined
    keys?.claim(noteId)
    const unpublish = () => {
      if (restoreRef) restoreRef.current = null
      if (handleRef) handleRef.current = null
      onHandle?.(null)
      findHandle.current?.(null)
      scrollHandle.current?.(null)
    }
    const publish = (s: Shown) => {
      const view = editor.current?.view
      const scroller = box.current?.scroller
      if (!view || !scroller) return
      if (restoreRef) restoreRef.current = s.applyStep
      if (handleRef) handleRef.current = s.handle
      onHandle?.(s.handle)
      findHandle.current?.(editorFindTarget(view))
      scrollHandle.current?.(editorScrollPane(view, scroller))
    }

    const extensionRefs: NoteEditorRefs = {
      writing,
      menuOpener,
      noteOpener,
      fromSelection,
      fromLink,
      linkSources,
      templateShown,
      chooseTemplate: chooseTemplateRef,
      suggestions,
      suggestFailed,
      alertMenu,
      aiEdit,
      reviser,
      imageHandlers,
      locked,
      countsReport,
      vimModeReport,
      caretLineReport,
    }
    const show = (state: Uint8Array, handedOver = false) => {
      const el = host.current
      if (!el) {
        void core.unhold(noteId)
        return
      }
      const { root, frame, scroller, parent } = (box.current ??= shadowContainer(el))
      const doc = new Y.Doc()
      const refused = refusedEdits(noteId, (id, code) => editRefused.current?.(id, code))
      const forward = (update: Uint8Array, origin: unknown) => {
        if (origin !== REMOTE && origin !== RESTORE) core.applyUpdate(noteId, update).catch(refused)
      }
      Y.applyUpdate(doc, state, REMOTE)
      doc.on('update', forward)
      const text = doc.getText(BODY)
      const readText = () => text.toString()
      const reportText = () => report.current(readText)
      text.observe(reportText)
      // True while a restored version is applied: an undo step of its own,
      // where every other change from the Yjs document is none (editor/undo.ts).
      let restoring = false
      let writesBefore: readonly AgentWrite[] = []
      const applyStep: ApplyRestore = (update) => {
        restoring = true
        writesBefore = readWrites(doc, noteId)
        try {
          Y.applyUpdate(doc, update, RESTORE)
        } finally {
          restoring = false
          writesBefore = []
        }
      }
      const setupFor = latestSettings.current
      const images = attachImages(core, noteId, text, (codes) => imagesRefused.current?.(codes))
      const body = text.toString()
      const restored = placeAsked.current?.()
      const selection = restored?.selection && clampSelection(restored.selection, body.length)
      const place: EditorPlace = {
        selection: selection ?? { anchor: 0, head: 0 },
      }
      // Kept inside the note, as the selection is: the note can be shorter
      // than when it was stored, and edits map the top line through changes.
      if (restored?.top) place.top = clampTop(restored.top, body.length)
      const placeChanged = () => placeReport.current?.(noteId, { ...place })
      const initial = noteState(
        noteId,
        {
          doc: body,
          ...(selection
            ? {
                selection: EditorSelection.single(selection.anchor, selection.head),
              }
            : {}),
          extensions: noteExtensions(
            {
              core,
              noteId,
              doc,
              text,
              settings: setupFor,
              frame,
              scroller,
              images,
              place,
              placeChanged,
              restoring: () => restoring,
              restoredWrites: () => undoneWrites(writesBefore, doc),
            },
            extensionRefs,
          ),
        },
        doc,
      )
      // With no scroll position, the selection shows in the middle.
      const scrollTo =
        selection && !restored?.top
          ? EditorView.scrollIntoView(selection.head, { y: 'center' })
          : undefined
      const before = editor.current
      const left = shown.current
      let view: EditorView
      if (before) {
        view = before.view
        const leftState = view.state
        scroller.scrollTop = 0
        left?.making.end()
        view.setState(initial)
        // setState keeps the DOM focus but sends no focus change, so the new state is told.
        const effects = [
          ...(scrollTo ? [scrollTo] : []),
          setToolbarFocus.of(view.hasFocus),
          setWriteFocus.of(view.hasFocus),
        ]
        view.dispatch({ effects })
        before.settings = setupFor
        left?.close(leftState)
      } else {
        view = new EditorView({ root, state: initial, ...(scrollTo ? { scrollTo } : {}), parent })
        editor.current = { view, settings: setupFor }
      }
      const untrackEditor = trackOpenEditor(noteId, view, doc, text)
      caretLineReport.current?.(view.state.doc.lineAt(view.state.selection.main.head).number)
      const ready = view
      const isShown = () => shown.current === s
      const making = makingPause(ready, isShown)
      const s: Shown = {
        core,
        noteId,
        doc,
        place,
        applyStep,
        close: (leftWith) => {
          keepUndo(noteId, leftWith, doc)
          releaseParsedNote()
          untrackEditor()
          text.unobserve(reportText)
          doc.off('update', forward)
          doc.destroy()
          void core.unhold(noteId)
        },
        handle: editorHandle(ready, doc, noteId, applyStep, isShown, making),
        making,
      }
      shown.current = s
      loaded.current?.(body)
      reportText()
      publish(s)
      // Opened before this editor was published: changes sent in between reached no editor.
      if (handedOver) {
        void catchUp(doc, (known) => core.open(noteId, known), isShown, REMOTE)
      }
      const settle = () => {
        if (shown.current !== s) return
        takeKeyboard(view, el)
        if (place.top && scroller.clientHeight > 0) scrollToTop(view, scroller, place.top)
      }
      // Focus and typing taken in the commit's layout effects are lost: the caret goes back to the start.
      queueMicrotask(settle)
    }

    // The body took a while to load: a title or palette field the user
    // went to meanwhile keeps the keyboard.
    const takeKeyboard = (view: EditorView, el: HTMLElement) => {
      const take = focusOnlyIfFree.current
        ? keyboardIsFree()
        : !typingElsewhere(document.activeElement, el)
      if ((focusOnOpen.current || keys !== undefined) && take && !earlyKeysKeptForAnother(noteId)) {
        view.focus()
      }
      const typed = takeEarlyKeys(noteId)
      if (typed.length) replayEarlyKeys(view, typed)
    }

    // A note that cannot open leaves an empty body, never the paused one before it.
    const dropLeftNote = () => {
      const view = editor.current?.view
      const left = shown.current
      if (!view || !left) return
      const leftState = view.state
      left.making.end()
      shown.current = null
      view.setState(EditorState.create({ extensions: PAUSED }))
      left.close(leftState)
    }

    const given = preopened.current?.(core, noteId)
    const now = shown.current
    if (now?.noteId === noteId && now.core === core) {
      // Already shown and held: the window's hold is one too many.
      if (given) void core.unhold(noteId)
      const view = editor.current?.view
      view?.dispatch({ effects: pausedSlot.reconfigure([]) })
      now.making.end()
      publish(now)
      // Back to the note still on screen: it takes the keyboard the switch took away.
      const el = host.current
      if (view && el && keys) {
        queueMicrotask(() => {
          if (shown.current === now) takeKeyboard(view, el)
        })
      }
    } else if (given) {
      show(given, true)
    } else {
      held = true
      loading.current?.(true)
      const leaving = editor.current?.view
      if (leaving) {
        // Keys typed into the note being left are kept for this one instead.
        if (!keys && leaving.hasFocus) {
          leaving.contentDOM.blur()
          keys = startEarlyKeys()
          keys.claim(noteId)
        }
        leaving.dispatch({ effects: pausedSlot.reconfigure(PAUSED) })
        // The switch's pause takes over from New Note's.
        now?.making.end()
      }
      // The core keeps the note in memory while the editor shows it, so its
      // replica and the core's document never part (see NoteService.hold).
      void core.hold(noteId)
      void core.open(noteId).then(
        (opened) => {
          if (cancelled) return
          held = false
          show(opened.state)
          // In the frame that shows the note, or it would show faded first.
          flushSync(() => loading.current?.(false))
        },
        (e: unknown) => {
          if (cancelled) return
          keys?.fail()
          keys = undefined
          dropLeftNote()
          loading.current?.(false)
          openFailed.current?.(noteId, errorCode(e))
        },
      )
    }

    return () => {
      cancelled = true
      if (held) {
        void core.unhold(noteId)
        loading.current?.(false)
        carriedKeys.current = keys
      }
      unpublish()
    }
  }, [core, noteId, restoreRef, handleRef, onHandle])

  return <div className="editor" data-devot-part="editor-body" ref={host} hidden={hidden} />
}
