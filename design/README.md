# Devot design system

Devot looks and behaves like a native macOS app: a translucent sidebar, a unified toolbar, the macOS type scale, native menus and the system's SF Symbols. Its colours are cool neutrals with a blue accent, a violet caret and selection, and distinct Markdown colours in the editor.

Everything in this folder is published with the repository (`LICENSE`) and may one day be published on its own. Only add assets whose license allows that.

## Contents

| Path                                     | What it holds                                                       |
| ---------------------------------------- | ------------------------------------------------------------------- |
| `tokens/base.tokens.json`                | Primitives: palette, brand colours, type, spacing, radii, sizes     |
| `tokens/themes/system.light.tokens.json` | The default theme, light appearance                                 |
| `tokens/themes/system.dark.tokens.json`  | The default theme, dark appearance                                  |
| `tokens/themes/ivory.light.tokens.json`  | The Ivory theme, light appearance                                   |
| `tokens/themes/ivory.dark.tokens.json`   | The Ivory theme, dark appearance                                    |
| `tokens/backdrops.tokens.json`           | The gradient themes: one gradient per theme and appearance          |
| `icons/symbols.json`                     | Devot icon names mapped to SF Symbol names                          |
| `icons/languages.json`                   | Language marks for code block headers (third party, see below)      |
| `app-icon/dove.svg`                      | The Devot dove: the logo mark, one vector path in the teal gradient |
| `app-icon/dove-small.svg`                | The optical small mark: larger eye, one notch and no inner wing cut |
| `app-icon/source.svg`                    | The flat macOS app icon: the dove on a light tile, 1024 canvas      |
| `app-icon/source.png`                    | `source.svg` rendered at 2048 px, for tools that take no SVG        |
| `app-icon/source-dark.svg`               | The macOS app icon in the dark appearance                           |
| `app-icon/source-small.svg`              | The small cut, for the 16 and 32 px images                          |
| `app-icon/source-ios.svg`                | The iOS app icon: the same artwork, square and full bleed           |
| `app-icon/AppIcon.icon/`                 | Icon Composer document: the layered icon macOS 26 shows             |
| `app-icon/menu-bar.svg`                  | The menu bar icon: the dove alone in black, drawn as a template     |
| `app-icon/lockup.svg`                    | The dove and the wordmark, in the current colour                    |
| `app-icon/lockup-color.svg`              | The lockup in colour, for light grounds                             |
| `app-icon/lockup-dark.svg`               | The lockup in colour, for dark grounds                              |

Tokens use the [W3C Design Tokens (DTCG)](https://www.designtokens.org/) format. `pnpm tokens` compiles them into `src/renderer/src/theme/tokens.css` (CSS custom properties) and `tokens.ts` (TypeScript constants); CI fails when those are stale. Components use theme tokens only, never the palette's colour primitives (`color.teal.*` and the like) and never colour literals (hex, rgb or named colours).

### Swift tokens

`pnpm tokens` also writes `src-tauri/apple/DevotScreens/Sources/DevotScreens/Generated/Tokens.swift` for the iPhone's native screens (`scripts/tokens/swift.ts`), and CI fails when it is stale too.
CI also type-checks it against the iPhone SDK in Swift 6 mode, with warnings as errors.
Every theme is a `Tokens.Theme`, found by the id the `theme` editor setting stores (`Tokens.Theme("ivory")`); the gradient themes keep the default palette and carry their gradient as a `Backdrop`.
A theme's colours are `UIColor(dynamicProvider:)` values that resolve to its light or dark palette with the trait collection.
`Tokens.Color.<name>` is a colour of `Tokens.Theme.current`, named after its path without `color.` (`color.phone.text-faint` is `Tokens.Color.phoneTextFaint`).
Every other base token is a constant in the enum of its group, and a motion token in the enum of its kind: `Tokens.Size.phoneTarget`, `Tokens.Duration.phoneEnter` (in seconds), `Tokens.Easing.phoneEnter` (control points), `Tokens.Ratio.phoneToastDismiss`.
A spring is one `Tokens.Spring` value in both forms: its damping ratio and response, for `UIView.animate(springDuration:bounce:)` and SwiftUI, and its mass, stiffness and damping, for `UISpringTimingParameters`.
Stiffness is m (2π / response)² and damping m 4π ζ / response; the mass is 1 unless the spring has a `-mass` token, as `motion.spring.phone-settle-mass` (0.7) gives `phone-settle`.
The default theme's accent tokens keep their own values in Swift: on the iPhone there is no system accent to follow.
Swift code never spells a colour: `pnpm lint` fails on `UIColor(red:`, `UIColor(white:`, `Color(red:`, `Color(white:`, `Color(hex` and `#colorLiteral(` outside a `Generated/` folder (`scripts/tokens/swift-literals.ts`).

Two token groups exist for the native screens' gestures: `motion.ratio.*` is a distance as a share of the size of what moves, and `motion.velocity.*` a speed in points per second.

## Look

- **Window:** the window is transparent with the system under-window background material behind all of it, always active; each region shows it through its own wash: the note list `color.surface.list-wash`, the editor pane `color.surface.editor-wash` (the editor itself is transparent), and the sidebar the glass material (`color.surface.glass`, see Glass interface). The toolbar has no wash of its own; pop-ups and menus are the glass material too. Settings > Appearance > Glass Transparency, a slider that starts at these washes (0), adjusts the sheet's alpha a (the list and editor washes and `color.surface.sheet`) to 1 - (1 - a) x (1 + level / 100), clamped, for a level from -100 (opaque) through 0 (as designed) to 100 (twice as clear). Material Transparency, the slider under it, adjusts the glass material's alpha by the same formula and leaves the sheet alone. Gradient, a card under the Light and Dark Mode themes while either is a gradient theme, runs that theme's gradient from a solid colour (0) to the design (100) (see Gradient themes). The traffic lights sit in the sidebar's top bar, and the sidebar toggle at the start of the note list's header (after `size.window-controls-inset` of room for the traffic lights while the sidebar is hidden); a unified 52 px toolbar runs over the list and editor, and the traffic lights sit on its centre line.
- **Glass interface:** the window has two materials only. The note list and the editor share one sheet (`color.surface.sheet`, adjusted by Glass Transparency like the washes), with a hairline between them that starts under the toolbar. The sidebar floats over it, `size.sidebar-inset` in from the window's edges and the list, its corners `radius.sidebar`, concentric with the window's; one continuous sheet covers the window with a rounded cutout for the sidebar, so all four outer corners join the content without a compositing seam. Everything that floats over the sheet is one glass material, painted in three layers, top to bottom: a sheen (`color.surface.glass-sheen`, fading out over `size.glass-sheen` from the top edge), the theme's backdrop gradient aligned to the window (at the Gradient setting's strength), and the tint `color.surface.glass` (80% alpha, adjusted by Material Transparency). It lies over a blur of what is under it, with the glass rim: a light top edge (`color.line.glass-highlight`) and a thin edge (`color.line.glass-edge`); a notch or arrow takes a 0.5 px `color.line.glass-edge` along its slanted sides. A notch is a triangle outside its surface's edge, never turned, so the gradient in its fill lines up with the window; on a top edge the rim's highlight stops either side of its base. The sidebar is this material, with `color.shadow.glass`, so it shows the app's own theme colour rather than the desktop behind the window. Toolbar buttons and the view-mode segments are round `size.toolbar-control` capsules of the material and shrink to `motion.scale.press` while pressed; Back and Forward share one capsule, and the selected segment is `color.fill.row-selected` with the rim and a small shadow. No glass sits on glass: a control inside the material (the palette's field, Settings search) is `color.fill.track` at rest and `color.fill.tool-hover` under the pointer. Note rows sit `size.list-keyline-outer` in from the list's edges with `radius.list-row` corners and no separators; sidebar rows take `radius.sidebar-row`. Popovers, tooltips, pickers, menus, the palette, the slash menu and completions, dialogs and the editor's floating bars are the material with larger corners (`radius.glass-*`); a highlighted menu row is the accent wash (`color.accent.fill` at `opacity.list-selected`). Sheets, alerts and the link dialog take `radius.glass-dialog`, `size.glass-dialog-inset` where groups and buttons meet the edge, `size.glass-dialog-button` capsule buttons, and `color.fill.glass-backdrop` as the dim behind them; a list in a sheet is an inset group of `size.glass-dialog-row` rows that scrolls inside itself.
- **Glass radii:** curves share a centre: inner radius = outer radius - inset, and a capsule counts as radius = height / 2, so it is concentric when outer radius = inset + height / 2. What sits inside a capsule follows `design/layout.md` (Capsules). `tests/policy/glass-radii.test.ts` checks the pairs below. Content blocks that stand alone (tables, code blocks, callouts) keep `radius.list-row`.

| Surface                          | Radius                         | Inset                         | Children                                                                              |
| -------------------------------- | ------------------------------ | ----------------------------- | ------------------------------------------------------------------------------------- |
| Window                           | `radius.window` 26             | `size.sidebar-inset` 8        | Sidebar 18                                                                            |
| Sidebar                          | `radius.sidebar` 18            | `size.sidebar-row-inset` 8    | Rows and footer `radius.sidebar-row` 10                                               |
| Sheet, alert, link dialog        | `radius.glass-dialog` 26       | `size.glass-dialog-inset` 12  | Group `radius.glass-group` 14, 28 px capsule buttons                                  |
| Palette                          | `radius.glass-dialog` 26       | `size.glass-palette-inset` 6  | Capsule field `size.glass-palette-field` 40, capsule rows `size.glass-palette-row` 38 |
| Popover, picker, page-drawn menu | `radius.glass-popover` 18      | `size.glass-popover-inset` 6  | Rows and search `radius.glass-menu-row` 12                                            |
| Tooltip                          | `radius.glass-tooltip` 12      | `space.3` 6 at a keycap       | Keycap `radius.button` 6                                                              |
| Alert                            | `radius.glass-dialog` 26       | `size.glass-alert-inset` 10   | 32 px capsule buttons (`size.glass-alert-button`)                                     |
| Floating bar                     | `radius.glass-floating-bar` 19 | `size.float-toolbar-end` 5    | 28 px capsule buttons (`size.float-button`)                                           |
| Find bar                         | `radius.glass-find-bar` 15     | `size.glass-find-bar-inset` 4 | 22 px capsule field, toggles and buttons                                              |

- **Glass sidebar:** rows of every kind sit `size.sidebar-row-inset` from the sidebar's edges with `radius.sidebar-row` corners, and a nested row's highlight starts at the same left edge as a top-level one. Each level indents 16 px (`space.7`), a parent's chevron stays inside the row in the room before its icon, and a 1 px `color.line.separator` guide runs from an open notebook's icon down its children. The list between the pinned rows and Trash fades over `size.sidebar-scroll-edge` at an edge only while more lies beyond it, and a `color.line.separator` hairline shows under the pinned rows once it has scrolled; the list always reserves its scroll bar, pulled into the inset, so its rows line up with the pinned ones. The footer is a quiet borderless row `size.sidebar-footer` (28) high at the same inset with `radius.sidebar-row` (10) corners, so it shares a centre with the sidebar's corners (8 + 10 = 18), its dot centres on the rows' icon column and its label sits on the rows' text keyline; opening it reveals a glass popover (`radius.glass-popover`, `size.glass-popover-inset`) with backup and mirror details. The Settings navigation follows the same rule. Main and Settings windows ask macOS for a 26 px corner (`round_window_corner`), the corner it gives windows with a native toolbar; without it the corner is 16 px, which no 8 px inset can follow; toolbar controls sit as far from the window's right edge as from its top, concentric with that corner.
- **Glass details:** Settings shares the inset native sidebar and a single content sheet, with 18 px cards and a glass history capsule. Its header shows the note count below the title, times sit beside row titles and excerpts wrap to two lines. The footer shows the real backup and mirror status. Reduced transparency or increased contrast replaces glass with opaque surfaces: the sidebar `color.surface.sidebar-opaque` and every other glass surface `color.surface.editor`, with no sheen and no gradient.
- **Type:** the system UI font (SF Pro) and SF Mono, not bundled. Body 13 pt, captions and section headers 11 pt, sidebar rows 30 px with no gap between them. Scroll bars are 6 px wide.
- **Selection:** the sidebar draws its selected row with the neutral `color.fill.row-selected`, focused or not; the note list draws its selected row with a wash of `color.accent.fill` at `opacity.list-selected`, with or without the keyboard, and no focus bar. Text keeps its colours either way. A sidebar row or note row under the pointer takes the `color.fill.row-selected-inactive` wash, one step under the selected fill, so the pointer is answered before the click; a selected row keeps its fill and a drop target keeps the drop fill. The accent only marks what is selected or active: the selected sidebar row's icon is `color.accent.text` on its neutral fill, and the active view mode segment's icon is too. In the editor only the caret and the selection take a hue; the active line is a neutral wash (Text and lines).
- **Text and lines:** tiers of one ink per appearance (`color.ink.text`, `color.ink.line`). Text: body 87%, under the pointer 80%, secondary 60%, placeholders and disabled 40%, selected 95% (`color.text.*`, each naming its tier); a tier is the ink over the editor, moved toward black or white only where contrast needs it. Lines: borders 15% (light) or 10% (dark), internal dividers 10% (`color.line.hairline`, `color.line.separator`). The editor's active line is the text ink too, a neutral wash at 3% (light) or 6% (dark) (`color.editor.active-line`): it marks where the caret is, and only the caret and the selection are violet.
- **Surfaces:** the sidebar sits furthest from the editor, the note list one small step closer, the editor at the end; panes are divided by 1 px lines, never shadows. Floating things rest on the two-layer pop-up shadow.
- **Focus:** custom controls show one ring, `size.focus-ring` wide in `color.focus.ring` on their edge (just inside a control that clips, such as a scroll list); native form controls keep the system ring. The ring is the accent fill at a design strength of 40% (light) or 30% (dark), raised to the least that keeps 3:1 on every surface (79% and 97%); with the system accent it is worked out the same way (`theme/accent.ts`).
- **Disabled:** a control that cannot be used shows at `opacity.disabled`.
- **Controls:** segmented controls, pop-up buttons and search fields follow AppKit sizes and shapes. A segmented control's selected segment is a raised neutral segment, not an accent fill.
- **Settings window:** its controls are capsules `size.settings-control` high on `color.fill.control`: the search field, Back and Forward (one capsule split by a hairline), pop-ups (the value, then a round button with the up and down chevron), push buttons and steppers. Sections are a 13 px semibold title over a card (`radius.settings-card`, `color.fill.settings-card`, a low step from the pane), with an optional footnote under it. A pane's content has two vertical lines: titles, prose, footnotes, empty states, tables and rows start on the card's text line, and right-hand controls end on the card's content edge; data (such as usage counts) is rows in a card, and actions are controls in a card row. Prose above a section is a caption. Text fields are `size.settings-field` wide, and buttons are equal-width capsules (under a field, spanning its width). The selected sidebar row is `color.fill.row-selected`, and the lighter `color.fill.row-selected-inactive` while the window is behind another, both neutral.
- **Floating bars:** the selection toolbar and the image size bar float over the editor in the glass material (`radius.floating-bar`, the glass rim and a soft `color.shadow.float-bar`), with a notch pointing at the text, its base on the straight edge whichever radius the bar has; the notch carries on the bar's sheen, and the rim's edge and the shadow go around it rather than under its translucent material, so bar and notch read as one shape; a button under the pointer gets a round `color.line.control` ring, and tooltips show the command's key in a chip. The link dialog uses the same material with `radius.dialog`.
- **Menus:** the menu bar and every context menu are native. Settings live in the app menu (Devot ▸ Settings…, ⌘,), not in the window.

## Tag colours

Tags may take one colour from a fixed palette of eight: red, orange, yellow, green, blue, purple, pink and gray (`color.tag.*` in each theme, light and dark), or a custom colour. Notes store the palette ID, so a theme can restyle every palette tag, or the custom value as `#rrggbb`. The colour shows as a dot in the sidebar and on tag chips, including the chips of a front matter `tags` row in the live preview. A coloured tag's chip mixes its colour with transparent: fill at `opacity.tag.fill` (10%), edge at `opacity.tag.border` (20%), and under the pointer or pressed 20% and 30%; its label is `color.tag-text.*`, the tag colour moved toward black (light) or white (dark) only as far as 4.5:1 on the chip needs. The dot is the colour itself under a `color.line.control` edge, and a tag with no colour has the same dot in `color.text.tertiary`. A custom colour draws its dot as given in every theme; its label and icon come from `tagInk` (`src/renderer/src/theme/tagInk.ts`), which moves the colour toward black (light) or white (dark) as far as 4.5:1 on the chip and 3:1 on the surfaces of every built-in theme need. These reach CSS as custom properties on the element (`tagColorStyle.ts`), the only colour values outside the tokens. The sidebar's tag menu (`TagMenuPanel.tsx`) is one row of swatches in a menu of our own, the last swatch opening a colour picker (`ColorPicker.tsx`): a saturation and brightness spectrum, a hue slider, a hex field and the tag's chip in light and in dark. Notebook icons keep the palette, with no custom swatch. Quick tagging (T with a note open, the "+ Tag" control, or the palette; `QuickTagPopover.tsx`) is a pop-up at the tag row with those same swatches for a tag being created. The strengths are the same in both appearances; only the colours change.

## Activity heatmap

The Activity sheet shades each day from five theme colours, `color.activity.level-0` (an idle day) to `level-4` (the most writing), in light and dark: a warm neutral, then Devot teal at increasing strength. They are Devot's own teal, not the system accent, so the scale reads the same whatever accent the user picked.
On the iPhone a gradient theme replaces them with its own accent at the same rising strengths (`design/phone.md`, Activity).

## QR codes

A QR code (Settings > Sync's pairing code) draws its modules in `color.qr.module` on `color.qr.ground`, near black on white in every theme and appearance: many scanners read only dark modules on a light ground, so it does not follow the dark appearance. It keeps a quiet zone of four modules.

## Contrast

Text meets WCAG AA in both appearances: 4.5:1 for text, 3:1 for graphics such as status dots, the caret and focus rings. `src/renderer/src/theme/contrast.test.ts` computes the ratios from the token values for the pairs the UI draws, so a later edit cannot drop one below it. The palette starts from a set of design values; where one fails its pair it is moved toward black (light) or white (dark) only as far as AA needs, keeping its hue, and the token's `$description` records the design value and how far it moved. Status icons and dots use the `-mark` status colours, which need only 3:1 and so stay vivid; status text keeps the deeper ones. The values in effect:

| Token                             | Light     | Dark      |
| --------------------------------- | --------- | --------- |
| `color.accent.fill` (white text)  | `#3472d6` | `#4576b2` |
| `color.accent.text`               | `#2856a2` | `#7ea6d8` |
| `color.accent.selection`          | `#e7dcfc` | `#29233a` |
| `color.accent.selection-inactive` | `#f2ebfd` | `#1d1927` |
| `color.text.secondary`            | `#595959` | `#a3a3a3` |
| `color.text.tertiary`             | `#676767` | `#909090` |
| `color.status.active`             | `#545d69` | `#94a3b8` |
| `color.status.hold`               | `#7f5305` | `#f59f0a` |
| `color.status.done`               | `#096848` | `#10b77f` |
| `color.status.dropped`            | `#94414e` | `#fb7085` |
| `color.status.active-mark`        | `#438cec` | `#5b9bff` |
| `color.status.hold-mark`          | `#c77905` | `#f5a524` |
| `color.status.done-mark`          | `#259f58` | `#34c06a` |
| `color.status.dropped-mark`       | `#ea5a53` | `#ff6b63` |
| `color.syntax.heading`            | `#09665f` | `#14b8a5` |
| `color.syntax.link`               | `#09665f` | `#14b8a5` |
| `color.syntax.comment`            | `#535b67` | `#9ca3b0` |
| `color.syntax.list`               | `#4c4eb8` | `#8f92f6` |
| `color.syntax.list-alt`           | `#93440c` | `#f97415` |
| `color.syntax.markup`             | `#1e53c5` | `#61a6fa` |
| `color.syntax.keyword`            | `#6d34d1` | `#a689fa` |
| `color.syntax.string`             | `#0e692f` | `#36d399` |
| `color.syntax.function`           | `#06637b` | `#67e8f9` |
| `color.syntax.invalid`            | `#a72f2f` | `#f37474` |
| `color.alert.note`                | `#2959a7` | `#619bf8` |
| `color.alert.tip`                 | `#116831` | `#21c45d` |
| `color.alert.important`           | `#773caf` | `#bd7ef9` |
| `color.alert.warning`             | `#93440c` | `#f97415` |
| `color.alert.caution`             | `#a72f2f` | `#f37474` |

The editor selection is a solid tint of the caret colour (`color.editor.caret`): the caret mixed into the editor surface until the selection stands 1.3:1 from the editor and from the active line (CodeMirror draws the selection under the lines, so the active line's tint, `color.editor.active-line`, lies over it there). That is the least that reads, so the editor's text colours lose as little contrast on it as they can. While the editor does not have focus the selection is the lightest mix that stands 1.15:1 from both. The editor text colours (body, front matter, links, every syntax and alert colour) keep 4.5:1 on the editor, on the active line and on both selections, which is why the light syntax colours are deeper than their design values and some dark ones lighter. Only the de-emphasised tertiary text (section labels, rules) drops to 3:1, on the selection only.

The destructive label sits on a raised button face, which is lighter than the surface in the dark appearance, so it has its own token. Tag colours are labelled dots, not text, and keep the system palette.

## Accent colour

Devot uses its own blue accent unless Settings > Appearance > "Use the System Accent Color" is on; then the accent follows the macOS accent colour, and Multicolor keeps Devot's blue. The system colour is adjusted per role (`src/renderer/src/theme/accent.ts`): as a fill under white text it is darkened, the editor selection is a solid tint of that fill (as `color.accent.selection` is of the caret), and as text or a link it is darkened (light) or lightened (dark), each only as far as AA needs (also on the selection), so Yellow and Green stay readable and a colour that already passes is untouched. Tokens that can follow the system carry `"$extensions": {"app.devot": {"source": "system-accent"}}`; the app reads the colour from AppKit (in Rust) and updates on change.

## Appearance

Settings > Appearance > Color scheme offers Auto (the default), Light and Dark, as small window thumbnails (Auto split along a diagonal). A chosen appearance sets `data-appearance` on the root element, and the generated stylesheet applies that appearance's tokens whatever the system shows; Rust gives every window the same theme, so the window material and native controls match. An element with `data-appearance-preview="light|dark"` shows that appearance's tokens inside it (the thumbnails and theme swatches).

## Markdown in the editor

The editor keeps the Markdown source and shapes it with decorations (`src/renderer/src/editor/lineStyles.ts`): heading lines on the preview's scale (`note.heading.*` of the editor's text size, line height `note.line-height.heading`) in the heading colour, their `#`s in the markup colour; list marks in `color.syntax.list`, alternating with `color.syntax.list-alt` by depth; task boxes bold in the markup colour and a done task's text struck through; inline code in a chip around the code only (`color.editor.code-fill`, the card's ink wash `color.fill.card` so it reads on the Glass wash, no border, `radius.inline-code`); `==` and `<mark>` text on `color.editor.mark-fill` with a 2 px `color.editor.mark-line` underline and its tags small in the markup colour; quote lines with a `size.quote-bar` `color.editor.quote-bar` with `radius.quote-bar` ends and italic `color.syntax.quote` text; an alert's `[!KIND]` in its `color.alert.*`, and its lines take the alert card's tint and edge instead of a bar, its first and last line closing the card at `radius.list-row`, under the selection, with no active-line tint inside it; and tables in the same box as code, pipes in the markup colour and the header row bold.

## Long names

A pop-up button (the note's Notebook and Status pickers) grows to `size.popup-max-width`, or the width of its row in a narrow window, and cuts a longer name with an ellipsis, keeping its chevron; the note list's header title is cut off the same way and never runs under the toolbar buttons. The full name is the tooltip.

## Icons

Claude Code uses the [official docs favicon](https://code.claude.com/docs/en/overview), Codex uses the icon from [OpenAI's macOS app](https://developers.openai.com/codex/app), and Antigravity uses [Google's color logo](https://antigravity.google/assets/image/antigravity-logo.png), bundled locally at 64 px for client identification.
The remaining Agents sidebar marks come from [LobeHub Icons](https://github.com/lobehub/lobe-icons), `@lobehub/icons-static-svg` 1.106.0 (`icons/agent-marks.json`, MIT notice in `icons/agent-marks.LICENSE`).
Claude Desktop uses [Claude's product favicon](https://claude.com/icon.png).
All marks use the row's icon size; only monochrome marks inherit its tint, and an unrecognized client uses the selected icon style's generic AI symbol.

Icons are SF Symbols, rendered by the system at runtime through AppKit on macOS and UIKit on iOS (the `symbol_png` Tauri command), then cached per name, size and appearance. This repository stores symbol names only, never symbol artwork. SF Symbols may only be used in software for Apple platforms and never in logos or app icons, so Devot's own app icon and logo must be original artwork.

Toolbar buttons use `lg` (the view-mode segments `md`). SF Symbols start at the size's `boxPoints` point size and weight. The renderer measures actual ink, centres it in the fixed box, and reduces only ink that exceeds that box; transparent PNG padding never enlarges the box or makes the symbol overhang. A disabled button differs only by `opacity.disabled`.

Sidebar source and notebook icons and toolbar icons are `color.text.secondary`, and sidebar counts `color.text.tertiary`. Status marks keep their status colours, and tag dots and a notebook's chosen colour keep theirs, because those colours are data. Only a selected row's icon and the active view mode segment take the accent (see Selection).

The note list's title icon belongs to its text. Its `title` box is `1.4cap`, with ink about 1–1.3 times the title's capital height, centred on those capitals through the title baseline. SF ink is fitted to that height while keeping its aspect ratio and bounding its width; Lucide uses a 17-unit box and a light 1.75-unit stroke. Tag dots share the capital centre, and All Notes has no title icon. Title icons follow the title font size rather than the toolbar button size.

The icon style is a setting (Settings > Appearance > Icon style), independent of the colour theme: [Lucide](https://github.com/lucide-icons/lucide) (the default; ISC license, through `lucide-react`), SF Symbols or [Kubai](https://icons.kubai.design/) (MIT license). `src/renderer/src/icons/lucide.ts` maps every Devot icon name to a Lucide icon, and a test fails when `symbols.json` and that map differ. Lucide is drawn as an SVG in the current colour at the size the SF Symbol would take. Lucide has no filled variants, so where SF fills a shape the icon is filled with the current colour (the pinned note, the tag dot) or washed with it (the status circles). A notebook's own icon is the user's choice, from either set (`design/icons/notebook-symbols.json`, `design/icons/notebook-lucide.json`), and stays in the set it was picked from; the default notebook icon follows the style. The glyphs drawn inside note content and exported HTML do not follow the setting.

Devot uses Kubai's line style in its solid-tint variant on the 24 x 24 grid: rounded strokes in the current colour over a soft interior wash (`--kl-fill`, set on `.icon-kubai`), so they take the same icon colours as the other styles and stay legible on dark surfaces, Glass surfaces and a selected row's accent.
`design/icons/kubai.json` maps the Devot icons Kubai draws to its line names (`:fill` for solid marks such as the pinned badge, active iPhone tabs and tag dot; `:outline` for hollow rings such as the unset status); the five glyphs the line set lacks (hiding the phone keyboard and table row/column insert and delete) stay Lucide's, matching its 24 x 24 stroke grid.
`pnpm icons:kubai` generates their SVG content from the `kubai-icons` package into `src/renderer/src/icons/kubaiGlyphs.ts`, one chunk loaded only when the style is chosen, strips animation-only layers, and turns the tint fill into `.ki-fill` in `kubaiGlyphs.css`, since the window's CSP refuses style attributes (CI fails when the output is stale).
They are drawn at rest: Kubai's hover motion is left out.

## Language marks

A code block in the preview with a language shows that language's mark in its header (`icons/languages.json`, read by `src/core/preview/code.ts`). The marks are third-party artwork from [simple-icons](https://github.com/simple-icons/simple-icons) 16.35.0, one 24 x 24 path each, drawn in the text colour so they follow light and dark. The package is CC0-1.0; each entry records its own license, and only CC0-1.0 and MIT marks are kept (JavaScript and GNU Bash are MIT). The GitHub mark heads a code block whose `url=` points at github.com; it is not tied to a language. Marks under share-alike or non-commercial licences are left out, and their languages show a generic mark. Add a mark only with its license recorded in its entry.

## App icon

The app icon is a teal dove on a warm light tile. The production mark uses optically adjusted cubic curves: a lighter belly, tapered feathers, a deeper tail fork and an ascending inner wing cut. The golden circle construction informed its proportions; the final outline is optically refined rather than constrained to exact circles. The tile is 824 px on the 1024 canvas, the macOS icon grid, with continuous corners; the dove spans 66% of it, centred halfway between its bounding box and its area centroid, so neither the long wing nor the heavy body pulls it off centre.

- **Colours** are `color.brand.*` in `tokens/base.tokens.json`: the tile runs from `tile-top` to `tile-bottom`, the dove from `dove-top` through `dove-middle` to `dove-bottom`, each with a `-dark` partner for the dark appearance. The glow, highlights and shadows are brand colours at an opacity the artwork sets. A test refuses any other colour in the artwork and holds the dove at 3:1 against its tile and the wordmark at 4.5:1.
- **The layered icon** (`AppIcon.icon`, an Icon Composer document) is what macOS 26 shows: a gradient background and one dove layer, which the system draws in Liquid Glass, masks and shades itself, in the default, dark, clear and tinted appearances. In the tinted and clear ones the dove is white, so the system's tint colours it. The bundle compiles it into the app's `Assets.car`.
- **The flat images** (`src-tauri/icons/`: the PNGs, and `icon.icns`, the fallback) imitate that light with a sheen, a top rim and soft shadows. At 16 and 32 px they use the small cut: one wing notch, a wider tail fork, a larger eye, no wing line, and the dove at 74% of the tile. The system scales the layered icon down by itself, so the small cut appears only in the flat images.
- **iOS** uses the PNG set of the Xcode project (`src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset`, kept the same in `src-tauri/icons/ios`), made from `source-ios.svg`: square and opaque, since the device masks the corners.
- **The lockup** sets the optical dove beside the wordmark in Figtree SemiBold (SIL Open Font License 1.1), converted to outlines, so the files need no font. The mark retains the previous lockup's occupied width and lower alignment; the wordmark and spacing stay fixed.
- **The menu bar template** uses the optical small cut in black, with its own mixed bounding-box/area centring on a square canvas, so the eye and tail fork remain clear at menu bar size.
- **Rebuilding:** edit the SVGs (plain paths that open in any vector editor) or `AppIcon.icon` (in Icon Composer, which comes with Xcode), then run `pnpm app-icon` (it needs ImageMagick: `brew install imagemagick`). It renders every image with `tauri icon`, puts the `.icns` together with `iconutil`, writes the iOS images without an alpha channel (App Store Connect refuses one) and copies `AppIcon.icon` to `src-tauri/icons/`. Tests check that every image is the size its name gives and that the shipped document is the design's.

## Preview blocks

The preview draws its blocks from their own theme tokens: `color.code-block.*` and `color.code-header.bg` for code, `color.table.head` and `color.table.stripe` for tables, `color.quote.bar`, `color.mark.bg` for highlighted text, `color.fill.card` for the date picker's time row and buttons, and `color.alert.*` for the five alert kinds (note blue, tip green, important purple, warning orange, caution red), each in light and dark. Alert titles keep 4.5:1 on the editor (`contrast.test.ts`). A quote's bar is its own shape (`size.quote-bar`, `radius.quote-bar`, inset `space.1`) beside text indented `space.8`, and an alert is a card: the alert colour at `opacity.alert.fill` with an inset 1 px edge at `opacity.alert.edge`, `radius.list-row`, `size.alert-pad-top` and `size.alert-pad-inline`, `space.5` between consecutive alerts. Its title keeps 4.5:1 on that tint with the alert colours as they are. Exported and printed pages keep the plain left bars. The small line icons drawn into a note's content (alert kinds, note statuses, a broken link) are Devot's own drawings in `src/core/preview/glyphs.ts`, stroked in the text colour. An image alone in its paragraph that does not load is the block's box (`color.fill.card`, `radius.list-row`) three body lines high, with Devot's broken-image glyph (drawn as those icons are, `size.icon-lg`) centred in `color.text.tertiary` and the alt text under it at `font.size.caption` in `color.text.tertiary`; an inline one keeps the `size.inline-image-height` box.

## Motion

Every motion follows the spec in [motion.md](motion.md).

## Glass layout

Keylines, captions, note rows, strokes, the note type scale and diagrams follow the spec in [layout.md](layout.md).

## iPhone layout

The iPhone's glass, touch targets and accessibility follow the spec in [phone.md](phone.md).

## Themes

- **Default**: Devot's palette in the appearance chosen in Settings (the system's by default), optionally with the system accent.
- **Other themes:** fully independent of the system accent. Each provides a light and a dark appearance and follows the system's light/dark switch, unless it declares a single appearance.
- Themes are DTCG token files with the same structure as the System theme: every colour token of `system.*.tokens.json` and no other (a test fails on a missing or an extra one). Custom CSS for advanced themes comes in phase 2 (see `docs/specs/design-system.md`, Theming).
- **Gradient themes:** Dawn, Tide, Sage and Ember keep the default theme's colours, the system accent included, and add a gradient (`backdrop.<id>.light|dark` in `tokens/backdrops.tokens.json`, compiled into `--backdrop`).
  It is painted over the sidebar, the note list and the Settings sidebar, never the editor.
  Settings > Appearance > Gradient (`gradientStrength`, 0 to 100, default 0, one value for every gradient theme) sets how much of it shows.
  The compiled `--backdrop` mixes each stop towards the gradient's middle colour by `--gradient-strength` (`color-mix` in sRGB): 0 paints that colour alone, 100 the gradient as designed.
  The middle colour is the stop at 50%, so a solid backdrop is one of the checked stops.
  Everything painted from `--backdrop` follows it: the sheet, the glass material's tint, the theme swatches and the iPhone's screens.
  A window shows the tokens' gradient at first and after every change of theme, appearance, strength or size; once it has settled for 150 ms, a worker paints the same gradient at the window's size in device pixels (so no scaling softens the dither into blotches) with each pixel rounded up or down at random in proportion to its distance from each level (`theme/backdropPaint.ts`), and the root's `--backdrop` becomes that image. WebKit rounds a CSS gradient to 8 bits without dithering, and these gradients change by only a few levels across a window, so the CSS gradient alone shows bands; the painting is never more than one level from the smooth gradient and averages to it over any few pixels, so it shows neither bands nor grain.
  Each gradient runs from the top in hues of its own: Dawn rose to soft peach, Tide blue to sky, Sage green to pale lime, Ember amber through apricot to coral.
  Every stop is translucent, so the window material still shows through; the stops keep primary and secondary sidebar text at 4.5:1 over the opaque sidebar (`tests/tokens/themes.test.ts`).
  Over the opaque sidebar, each stop differs from the same stop of every other gradient by at least CIEDE2000 10 in both appearances, so no two themes look alike (`tests/tokens/themes.test.ts`).
- **Choosing one:** each appearance has its own theme. Settings > Appearance > Light Mode and Dark Mode each offer Default, then the built-in ones (Ivory and the gradients), as swatches in that appearance, in one row that fits the card in the Settings window with no sideways scrolling (`size.settings-swatch-width` is narrow enough for six; more would wrap): the theme's background, "Aa" in the editor font, a `~/` chip in its selection colour, an accent chip, and dots of its palette. The choices are the `lightTheme` and `darkTheme` editor settings; the theme for the appearance shown, when not Default, is `data-theme` on the root element, and each built-in theme's rules in `tokens.css` are scoped by it (`scripts/tokens/themes.ts` lists them). An element with `data-theme-preview="ivory"` and `data-appearance-preview="light|dark"` shows that theme's tokens inside it. The default theme's output does not change when a theme is added.

### Ivory

A warm theme: ivory surfaces and warm near-black text (light), warm charcoal and ivory text (dark). Typography is the default theme's. The accent is Devot's own blue, the System theme's accent tokens; Ivory does not follow the macOS accent colour, so "Use the System Accent Color" is hidden while Ivory is the theme in effect. Row selection follows the System theme's recipe (an accent wash in the pane that has the keyboard, the neutral inactive fill in one that does not, the same strengths), and the pop-up shadow uses the System theme's strengths cast from `#1f1e1d`.

| Token                                                    | Light                          | Dark                                          |
| -------------------------------------------------------- | ------------------------------ | --------------------------------------------- |
| `color.surface.sidebar` (material)                       | `#f5f4ed` at 2%                | `#1f1e1d` at 10%                              |
| `color.surface.sidebar-opaque`                           | `#f5f4ed`                      | `#1f1e1d`                                     |
| `color.surface.list`                                     | `#faf9f5`                      | `#262624`                                     |
| `color.surface.list-wash` (material)                     | `#faf9f5` at 80%               | `#262624` at 50%                              |
| `color.surface.editor`                                   | `#ffffff`                      | `#30302e`                                     |
| `color.surface.editor-wash` (material)                   | `#ffffff` at 70%               | `#30302e` at 60%                              |
| `color.surface.window`                                   | `#ffffff`                      | `#1f1e1d`                                     |
| `color.surface.popover` (contrast checks only)           | `#ffffff`                      | `#353533`                                     |
| `color.surface.float-bar` (contrast checks only)         | `#ffffff`                      | `#353533`                                     |
| `color.surface.glass`                                    | `#fffefb` at 80%               | `#31312f` at 80%                              |
| `color.text.primary`, `color.text.editor`                | `#141413`                      | `#faf9f5`                                     |
| `color.text.secondary`                                   | `#3d3d3a`                      | `#c2c0b6`                                     |
| `color.text.tertiary`                                    | `#696862` (design `#73726c`)   | `#aba9a2` (design `#9c9a92`)                  |
| `color.text.placeholder`, `.disabled`                    | primary at 50% over the editor | primary at 50% over the editor                |
| `color.line.hairline`, `.separator`                      | `#1f1e1d` at 15%               | `#faf9f5` at 10%                              |
| `color.line.control`                                     | `#1f1e1d` at 30%               | `#faf9f5` at 30%                              |
| `color.alert.note` (info)                                | `#2e5d9d` (design `#3266ad`)   | `#80aadd`                                     |
| `color.alert.caution`, destructive (danger)              | `#7f2c28`                      | `#ee8a86` (design `#ee8884`); label `#f3a9a6` |
| `color.alert.tip`, `color.status.done` (success)         | `#265b19`                      | `#7ab948`; status `#9aca74`                   |
| `color.alert.warning`, `color.status.hold` (warning)     | `#5a4815`                      | `#d1a041`; status `#dcb870`                   |
| `color.status.active`                                    | `#5e5d59`                      | `#bebcb7`                                     |
| `color.status.dropped`                                   | `#7f2c28`                      | `#f3aba8`                                     |
| `color.alert.important`                                  | `#6b4a9a`                      | `#b8a3e3`                                     |
| `color.accent.fill` (text on it: `color.accent.on-fill`) | `#3472d6` (white)              | `#5884ba` (`#141413`)                         |
| `color.accent.text`                                      | `#2856a2`                      | `#a2bfe3`                                     |
| `color.accent.selection` / `-inactive`                   | `#e7dcfc` / `#f2ebfd`          | `#1c1828` / `#27262b`                         |

The tag colours keep their hues in warm, softer tints (red `#c8483c`, orange `#d97a2b`, yellow `#c99a1f`, green `#4f9a3a`, blue `#3f7fc4`, purple `#8a5cc0`, pink `#cc5a85`, gray `#8a8982` in light; `#e5776d`, `#e8955a`, `#d9ae4a`, `#82c261`, `#6aa3de`, `#b394e0`, `#e48aab`, `#a3a199` in dark); each chip label is the tag colour moved toward black (light) or white (dark) as far as 4.5:1 on its chip needs. Syntax colours are the default theme's, warm-shifted only for quote and comment (warm greys), and moved only where a pair failed. The menu row hover (`color.fill.hover`) is the warm ink at 5% (light) or 8% (dark), and the dim behind a dialog (`color.fill.backdrop`) is `#1f1e1d` at 30% (light) or 50% (dark; the dark surfaces are close to that ink, so it needs more). The kit's "strong" line (40%) has no counterpart token, so no token uses it.

Ivory is held to the same pairs as the default theme in `contrast.test.ts` (4.5:1 for text, 3:1 for marks), in light and dark. The palette values above are the design values; these moved, each only as far as the pair needed:

- Light: `color.text.tertiary` `#73726c` to `#696862` (3.32:1 on the lightest tinted fill it sits on); `color.alert.note` `#3266ad` to `#2e5d9d` (3.97:1 on the selection); `color.syntax.comment` and `.markup` by a step (4.48 and 4.43).
- Dark: the editor is lighter than the default theme's, so more had to move. `color.text.tertiary` `#9c9a92` to `#aba9a2` (3.80:1 on the unfocused selected row); `color.text.destructive` `#ee8884` to `#f3a9a6` (2.70:1 on a raised button face; the face is the primary text at 14% over the surface, a lighter step than the default theme's 22%); the status colours `active`, `hold`, `done` and `dropped` to `#bebcb7`, `#dcb870`, `#9aca74` and `#f3aba8` (3.0 to 3.6:1 on the selected-row wash); `color.alert.caution` and `color.syntax.list-alt` by a step.
- Dark accent: white text on the System theme's dark blue `#4576b2` (4.5:1) and that blue against the lighter editor (3:1) cannot both hold, so the fill is lightened to `#5884ba` and the text on it is the warm ink `#141413`; the accent text and links become `#a2bfe3` (3.40:1 on the selected-row wash). The focus ring is the fill at 90% (the least that keeps 3:1 on every surface; the System theme's is 97% of its own fill).
- Dark selection: the System theme's `#29233a` stands only 1.14:1 from the lighter editor, so the selection is `#1c1828`, a recessed tint (1.3:1 from the editor and from the active line); the inactive one is the same tint at 13/30 of its strength.
