// Editor settings: how the note editor looks and behaves on this device, plus the window's
// transparency and gradient (Settings > Appearance). A local preference, never note data: Rust
// keeps them in their own file (src-tauri/src/editor_settings.rs, which checks the same lists and
// ranges as this module) and they never sync.

import { DAILY_TITLE_FORMATS, type DailyTitleFormat } from './dailyTitleFormats'
import { clamp } from './clamp'

export type FontFamilyId =
  | 'system'
  | 'mono'
  | 'menlo'
  | 'monaco'
  | 'courierNew'
  | 'installed'
  | 'imported'
export type IndentUnitId = 'spaces2' | 'spaces4' | 'tab'
export type ListMarker = '-' | '*' | '+'
export type FontWeightId = 'normal' | '300' | '400' | '500' | '600' | '700'
export type PasteUrlStyle = 'plain' | 'autolink' | 'link' | 'choose'
export type LineWrappingMode = 'off' | 'all' | 'prose' | 'unwrapAtCursor'
export type AppearanceChoice = 'system' | 'light' | 'dark'
export type ThemeChoice = 'default' | 'ivory' | GradientTheme
export type IconStyleChoice = 'sfSymbols' | 'lucide' | 'kubai'
export type GradientTheme = 'dawn' | 'tide' | 'sage' | 'ember'

export type ListDatesStyle = 'relative' | 'absolute'
export type AnimationsChoice = 'always' | 'system' | 'off'

export type PagePaper = 'a4' | 'letter' | 'a4Landscape' | 'slide'
export type PageMargins = 'narrow' | 'normal' | 'wide'

export interface EditorSettings {
  lineNumbers: boolean
  lineWrapping: LineWrappingMode
  readableWidth: boolean
  fontSize: number
  fontFamily: FontFamilyId
  installedFont: string | null
  importedFont: string | null
  appFontFamily: FontFamilyId
  appInstalledFont: string | null
  appImportedFont: string | null
  codeFontFamily: FontFamilyId
  codeInstalledFont: string | null
  codeImportedFont: string | null
  lineHeight: number
  indentUnit: IndentUnitId
  tabWidth: number
  listMarker: ListMarker
  spellCheck: boolean
  vimMode: boolean
  highlightActiveLine: boolean
  /** How see-through the sheet is, from its design wash: 0 is the design, -100 opaque, 100 twice as see-through. */
  windowTransparency: number
  /** The same for the glass material over the sheet (Settings > Appearance > Material Transparency). */
  materialTransparency: number
  /** How much of a gradient theme's gradient shows, shared by every gradient theme: 0 is its middle colour alone, 100 the design gradient. */
  gradientStrength: number
  pasteUrl: PasteUrlStyle
  syncScroll: boolean
  inlineImages: boolean
  /** Off: an image from the web waits for Load (Settings > Preview). */
  loadRemoteImages: boolean
  appearance: AppearanceChoice
  /** The theme while the light appearance shows; `themeInEffect` picks between the two. */
  lightTheme: ThemeChoice
  darkTheme: ThemeChoice
  systemAccent: boolean
  iconStyle: IconStyleChoice
  toolbar: boolean
  scrollPastEnd: boolean
  /** The editor footer shows the words and characters of the note, or of the selection. */
  showCounts: boolean
  cursorScrollMargin: number
  fontWeight: FontWeightId
  showInvisibles: boolean
  highlightTrailingWhitespace: boolean
  previewFontSize: number
  defaultNotebook: string | null
  /** Today's note (dailyNotes.ts): its notebook, the template it is made from, and its title's format. */
  dailyNotebook: string | null
  dailyTemplate: string | null
  dailyTitleFormat: DailyTitleFormat
  listDates: ListDatesStyle
  /** Boards show a Dropped column; off, dropped notes are left off them. */
  boardDropped: boolean
  /** Each note list row shows the note's last 14 days of writing (buildStrips in activity.ts). */
  activityStrip: boolean
  /** View > Show History Bar: the open note's versions along the editor's bottom edge. */
  historyBar: boolean
  /** View > Show Authorship: marks beside the text agents wrote (ADR 0007). */
  authorship: boolean
  /** View > Show Outline: the note's headings in a column at the editor's right edge. */
  outline: boolean
  autoDownloadUpdates: boolean
  /** Keep in Menu Bar: closing the main window hides it, and quick capture is a click or a shortcut away. */
  menuBar: boolean
  animations: AnimationsChoice
  /** Until the user picks one, Rust starts it from the system's default paper. */
  pagePaper: PagePaper
  pageMargins: PageMargins
  /**
   * The header's and footer's slots, printed on every page: text with
   * `{title}`, `{page}`, `{total}` and `{date}` filled in (Rust draws them,
   * src-tauri/src/page_setup.rs).
   */
  pageHeaderLeft: string
  pageHeaderCenter: string
  pageHeaderRight: string
  pageFooterLeft: string
  pageFooterCenter: string
  pageFooterRight: string
  /** The first page goes without the header and footer. */
  pageSkipFirst: boolean
  pageRules: boolean
}

/** A default applies to a setting the user never set: Rust keeps only the values the user set. */
export const DEFAULT_EDITOR_SETTINGS: Readonly<EditorSettings> = Object.freeze({
  lineNumbers: false,
  lineWrapping: 'unwrapAtCursor',
  readableWidth: false,
  fontSize: 13,
  fontFamily: 'mono',
  installedFont: null,
  importedFont: null,
  appFontFamily: 'system',
  appInstalledFont: null,
  appImportedFont: null,
  codeFontFamily: 'mono',
  codeInstalledFont: null,
  codeImportedFont: null,
  lineHeight: 1.5,
  indentUnit: 'spaces2',
  tabWidth: 2,
  listMarker: '*',
  spellCheck: true,
  vimMode: false,
  highlightActiveLine: false,
  windowTransparency: 0,
  materialTransparency: 0,
  gradientStrength: 0,
  pasteUrl: 'link',
  syncScroll: true,
  inlineImages: true,
  loadRemoteImages: true,
  appearance: 'system',
  lightTheme: 'default',
  darkTheme: 'default',
  systemAccent: false,
  iconStyle: 'lucide',
  toolbar: true,
  scrollPastEnd: true,
  showCounts: true,
  cursorScrollMargin: 0,
  fontWeight: 'normal',
  showInvisibles: false,
  highlightTrailingWhitespace: false,
  previewFontSize: 15,
  defaultNotebook: null,
  dailyNotebook: null,
  dailyTemplate: null,
  dailyTitleFormat: 'iso',
  listDates: 'relative',
  boardDropped: true,
  activityStrip: true,
  historyBar: false,
  authorship: true,
  outline: false,
  autoDownloadUpdates: true,
  menuBar: false,
  animations: 'system',
  pagePaper: 'a4',
  pageMargins: 'normal',
  pageHeaderLeft: '',
  pageHeaderCenter: '',
  pageHeaderRight: '',
  pageFooterLeft: '',
  pageFooterCenter: '{page} / {total}',
  pageFooterRight: '',
  pageSkipFirst: false,
  pageRules: false,
})

export const FONT_FAMILIES: readonly FontFamilyId[] = [
  'system',
  'mono',
  'menlo',
  'monaco',
  'courierNew',
  'installed',
  'imported',
]
export type FontSlot = 'app' | 'note' | 'code'
export const FONT_SLOTS = {
  app: { family: 'appFontFamily', installed: 'appInstalledFont', imported: 'appImportedFont' },
  note: { family: 'fontFamily', installed: 'installedFont', imported: 'importedFont' },
  code: { family: 'codeFontFamily', installed: 'codeInstalledFont', imported: 'codeImportedFont' },
} as const satisfies Record<
  FontSlot,
  { family: keyof EditorSettings; installed: keyof EditorSettings; imported: keyof EditorSettings }
>
export const FONT_SLOT_ORDER: readonly FontSlot[] = ['app', 'note', 'code']

export interface SlotFont {
  family: FontFamilyId
  installed: string | null
  imported: string | null
}

export function slotFont(settings: EditorSettings, slot: FontSlot): SlotFont {
  const keys = FONT_SLOTS[slot]
  return {
    family: settings[keys.family],
    installed: settings[keys.installed],
    imported: settings[keys.imported],
  }
}

export const INDENT_UNITS: readonly IndentUnitId[] = ['spaces2', 'spaces4', 'tab']
export const LIST_MARKERS: readonly ListMarker[] = ['*', '-', '+']
export const FONT_WEIGHTS: readonly FontWeightId[] = ['normal', '300', '400', '500', '600', '700']
export const LINE_WRAPPING_MODES: readonly LineWrappingMode[] = [
  'off',
  'all',
  'prose',
  'unwrapAtCursor',
]

export const LIST_DATES_STYLES: readonly ListDatesStyle[] = ['relative', 'absolute']
export const ANIMATIONS: readonly AnimationsChoice[] = ['always', 'system', 'off']
export const PAGE_PAPERS: readonly PagePaper[] = ['a4', 'letter', 'a4Landscape', 'slide']
export const PAGE_MARGINS: readonly PageMargins[] = ['narrow', 'normal', 'wide']
export const PAGE_SLOT_MAX_CHARS = 100
/**
 * A header or footer slot: up to 100 characters, no control characters.
 * The same check runs in Rust (src-tauri/src/page_setup.rs).
 */
const isPageSlot = (v: unknown): v is string =>
  typeof v === 'string' && [...v].length <= PAGE_SLOT_MAX_CHARS && !/\p{Cc}/u.test(v)
export const PASTE_URL_STYLES: readonly PasteUrlStyle[] = ['plain', 'autolink', 'link', 'choose']
export const APPEARANCES: readonly AppearanceChoice[] = ['light', 'dark', 'system']
export const GRADIENT_THEMES: readonly GradientTheme[] = ['dawn', 'tide', 'sage', 'ember']
export const THEMES: readonly ThemeChoice[] = ['default', 'ivory', ...GRADIENT_THEMES]
export const ICON_STYLES: readonly IconStyleChoice[] = ['sfSymbols', 'lucide', 'kubai']
/** The gradient themes keep the default palette, accent included. */
export const themeFollowsSystemAccent = (theme: ThemeChoice): boolean => theme !== 'ivory'
export const gradientThemeChosen = (
  settings: Pick<EditorSettings, 'lightTheme' | 'darkTheme'>,
): boolean =>
  [settings.lightTheme, settings.darkTheme].some((theme) =>
    GRADIENT_THEMES.includes(theme as GradientTheme),
  )
export const themeInEffect = (
  settings: Pick<EditorSettings, 'lightTheme' | 'darkTheme'>,
  appearance: 'light' | 'dark',
): ThemeChoice => (appearance === 'dark' ? settings.darkTheme : settings.lightTheme)
export const FONT_SIZE_MIN = 10
export const FONT_SIZE_MAX = 32
const LINE_HEIGHT_MIN = 1
const LINE_HEIGHT_MAX = 2.5
const TAB_WIDTH_MIN = 1
const TAB_WIDTH_MAX = 8
export const CURSOR_SCROLL_MARGIN_MAX = 200
export const WINDOW_TRANSPARENCY_MAX = 100
export const WINDOW_TRANSPARENCY_STEP = 5
export const GRADIENT_STRENGTH_MAX = 100
export const LINE_HEIGHTS: readonly number[] = [1.2, 1.4, 1.5, 1.6, 1.8, 2]
export const TAB_WIDTHS: readonly number[] = [2, 4, 8]

const INVALID = 'E_EDITOR_SETTINGS_INVALID'

const wholeIn = (min: number, max: number) => (v: unknown) =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max
const oneOf =
  <T>(list: readonly T[]) =>
  (v: unknown) =>
    list.includes(v as T)
const isFlag = (v: unknown) => typeof v === 'boolean'
const isNotebookId = (v: unknown) =>
  v === null || (typeof v === 'string' && /^[\w-]{1,64}$/.test(v))

const isFontFamilyName = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[\p{Alphabetic}\p{N}\-_&+()][\p{Alphabetic}\p{N} \-_.&+()]{0,127}$/u.test(v)

const isFontFileName = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[\p{Alphabetic}\p{N}\-_][\p{Alphabetic}\p{N} \-_]{0,63}\.(ttf|otf|woff|woff2)$/u.test(v)

const orNull = (check: (v: unknown) => boolean) => (v: unknown) => v === null || check(v)

const VALID: { readonly [K in keyof EditorSettings]: (v: unknown) => boolean } = {
  lineNumbers: isFlag,
  lineWrapping: oneOf(LINE_WRAPPING_MODES),
  readableWidth: isFlag,
  fontSize: wholeIn(FONT_SIZE_MIN, FONT_SIZE_MAX),
  fontFamily: oneOf(FONT_FAMILIES),
  installedFont: orNull(isFontFamilyName),
  importedFont: orNull(isFontFileName),
  appFontFamily: oneOf(FONT_FAMILIES),
  appInstalledFont: orNull(isFontFamilyName),
  appImportedFont: orNull(isFontFileName),
  codeFontFamily: oneOf(FONT_FAMILIES),
  codeInstalledFont: orNull(isFontFamilyName),
  codeImportedFont: orNull(isFontFileName),
  lineHeight: (v) =>
    typeof v === 'number' && Number.isFinite(v) && v >= LINE_HEIGHT_MIN && v <= LINE_HEIGHT_MAX,
  indentUnit: oneOf(INDENT_UNITS),
  tabWidth: wholeIn(TAB_WIDTH_MIN, TAB_WIDTH_MAX),
  listMarker: oneOf(LIST_MARKERS),
  spellCheck: isFlag,
  vimMode: isFlag,
  highlightActiveLine: isFlag,
  windowTransparency: wholeIn(-WINDOW_TRANSPARENCY_MAX, WINDOW_TRANSPARENCY_MAX),
  materialTransparency: wholeIn(-WINDOW_TRANSPARENCY_MAX, WINDOW_TRANSPARENCY_MAX),
  gradientStrength: wholeIn(0, GRADIENT_STRENGTH_MAX),
  pasteUrl: oneOf(PASTE_URL_STYLES),
  syncScroll: isFlag,
  inlineImages: isFlag,
  loadRemoteImages: isFlag,
  appearance: oneOf(APPEARANCES),
  lightTheme: oneOf(THEMES),
  darkTheme: oneOf(THEMES),
  systemAccent: isFlag,
  iconStyle: oneOf(ICON_STYLES),
  toolbar: isFlag,
  scrollPastEnd: isFlag,
  showCounts: isFlag,
  cursorScrollMargin: wholeIn(0, CURSOR_SCROLL_MARGIN_MAX),
  fontWeight: oneOf(FONT_WEIGHTS),
  showInvisibles: isFlag,
  highlightTrailingWhitespace: isFlag,
  previewFontSize: wholeIn(FONT_SIZE_MIN, FONT_SIZE_MAX),
  defaultNotebook: isNotebookId,
  dailyNotebook: isNotebookId,
  dailyTemplate: isNotebookId,
  dailyTitleFormat: oneOf(DAILY_TITLE_FORMATS),
  listDates: oneOf(LIST_DATES_STYLES),
  boardDropped: isFlag,
  activityStrip: isFlag,
  historyBar: isFlag,
  authorship: isFlag,
  outline: isFlag,
  autoDownloadUpdates: isFlag,
  menuBar: isFlag,
  animations: oneOf(ANIMATIONS),
  pagePaper: oneOf(PAGE_PAPERS),
  pageMargins: oneOf(PAGE_MARGINS),
  pageHeaderLeft: isPageSlot,
  pageHeaderCenter: isPageSlot,
  pageHeaderRight: isPageSlot,
  pageFooterLeft: isPageSlot,
  pageFooterCenter: isPageSlot,
  pageFooterRight: isPageSlot,
  pageSkipFirst: isFlag,
  pageRules: isFlag,
}

const KEYS = Object.keys(VALID) as (keyof EditorSettings)[]

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}

/**
 * Line wrapping was on/off before it became a mode: on is unwrap at cursor.
 * One `theme` came before a theme per appearance: it fills whichever of the two is unset.
 */
function migrate(from: Record<string, unknown>): Record<string, unknown> {
  const old = from.lineWrapping
  const out =
    typeof old === 'boolean' ? { ...from, lineWrapping: old ? 'unwrapAtCursor' : 'off' } : from
  const { theme, ...rest } = out
  if (VALID.lightTheme(theme)) {
    if (!VALID.lightTheme(rest.lightTheme)) rest.lightTheme = theme
    if (!VALID.darkTheme(rest.darkTheme)) rest.darkTheme = theme
  }
  return rest
}

export function parseEditorSettings(value: unknown): EditorSettings {
  const from = migrate(record(value))
  const out: Record<string, unknown> = { ...DEFAULT_EDITOR_SETTINGS }
  for (const key of KEYS) {
    if (Object.hasOwn(from, key) && VALID[key](from[key])) out[key] = from[key]
  }
  return out as unknown as EditorSettings
}

/** Throws `E_EDITOR_SETTINGS_INVALID` for an unknown key or a bad value. */
export function checkEditorSettingsPatch(patch: unknown): Partial<EditorSettings> {
  const from = record(patch)
  for (const [key, value] of Object.entries(from)) {
    if (!Object.hasOwn(VALID, key) || !VALID[key as keyof EditorSettings](value))
      throw new Error(INVALID)
  }
  return { ...from } as Partial<EditorSettings>
}

export function stepFontSize(size: number, delta: 1 | -1): number {
  return clamp(size + delta, FONT_SIZE_MIN, FONT_SIZE_MAX)
}

export function indentText(unit: IndentUnitId): string {
  return unit === 'tab' ? '\t' : unit === 'spaces4' ? '    ' : '  '
}
