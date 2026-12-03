# Motion

File-drop feedback appears and disappears immediately as a direct drag target, without movement or animation.
Dropped folders open the existing import modal with its standard dialog motion after scanning, without a separate transition.

The spec for every motion in Devot. A new or changed interaction is classified here before it is built, and this file changes with the code. `tests/policy/motion-tokens.test.ts` enforces the parts a test can read.

It draws on Apple's [Human Interface Guidelines: Motion](https://developer.apple.com/design/human-interface-guidelines/motion), [Adopting Liquid Glass](https://developer.apple.com/documentation/technologyoverviews/adopting-liquid-glass), [Meet Liquid Glass](https://developer.apple.com/videos/play/wwdc2025/219/) and [Animate with springs](https://developer.apple.com/videos/play/wwdc2023/10158/). Those give principles, not numbers; the numbers are Devot's tokens.

## Should it move?

The writing-assistance and external-app links in Settings use ordinary pane navigation; client setup feedback changes in place without a new transition.
Antigravity uses the same confirmation and in-place status changes as the other MCP clients; client marks are static.

The Grok Bot consent, notebook selector and disconnect control use standard Settings controls and replace their status immediately without animation.

The browser clipper's popup and options page switch views (form, progress, saved, setup) and check results instantly, with no custom motion; its image progress is a native progress bar.
Adding or removing a registered browser extension in Settings replaces the list immediately with no animation; copying its origin in the clipper options replaces the status text immediately.

Decide in this order; the first match wins.

1. **It follows the pointer or the keyboard directly** (a pane being resized, a drag image, typing): no motion. It is already moving with the hand.
2. **People do it constantly and read the result at once** (another note, another view, palette results while typing, a row's selection): no movement. A colour fade of `motion.duration.quick` at most.
3. **It says where something went or came from** (a sidebar opening, a row or card moving, a pop-up from its button): move it, or fade it when CodeMirror or a remount rules out moving.
4. **It confirms an action on a control** (a press, a switch, a segment): brief feedback on that control only.
5. **It only decorates:** no motion.

Motion never carries meaning alone: the final state must say everything without it. Nothing waits for a motion to end: the new state takes keys, focus and clicks from the first frame.

Native menus and other system-drawn things keep the system's motion.

A line that says something is loading (Settings > Usage, a pasted link's fetched title) holds back for `motion.delay.pending`, then fades in over `motion.duration.quick` (rule 2), so an answer that comes sooner never flashes it.
Moving notes to the Trash on the Mac shows a notice with Undo in the notices' corner, with the notices' own motion (rule 3); it stays `motion.duration.notice-undo` while the pointer and the keyboard are elsewhere, and a later move replaces its count at once (rule 2).
Undo puts the notes back at once and opens the note when there was one (rule 2).
Plugin import completion and skipped-item counts replace the notice text at once (rule 2), without movement.
Show Skipped opens a modal results sheet with the dialog motion (rule 3); choosing its note closes the sheet and selects the note without moving the content (rule 2).

## Which motion

The Vim Mode switch uses the existing two-state control feedback; switching editor modes and Vim keyboard commands apply immediately without motion because they follow the keyboard.
The footer's Vim mode label changes immediately without motion because it follows the keyboard.

| What happens                                       | Motion                  | Duration                                         | Curve                                            |
| -------------------------------------------------- | ----------------------- | ------------------------------------------------ | ------------------------------------------------ |
| Hover, selection, focus: colour                    | fade                    | `hover`, or `quick` on sidebar and Settings rows | `out`, `quick`                                   |
| Press                                              | shrink to `scale.press` | `quick`                                          | `move`                                           |
| Press released                                     | return                  | `settle`                                         | `spring`                                         |
| Segment's thumb lifted, settling                   | lift, slide             | spring's own                                     | `motion.spring.lift-*`, `motion.spring.settle-*` |
| Two-state change (chevron, section, switch's knob) | turn, unfold, slide     | `toggle`                                         | `move`                                           |
| Pane, row or card changing place                   | slide                   | `slide`                                          | `move`                                           |
| Something growing                                  | size                    | `grow`                                           | `move`                                           |
| Pop-up from an anchor                              | grow and fade           | `popover`                                        | `move`                                           |
| Modal dialog                                       | grow, unblur and fade   | `dialog`                                         | `move`                                           |
| Content replaced in place (List, Board or Gallery) | fade in only            | `popover` or `toggle`                            | `standard`                                       |
| Colour meant to be noticed                         | fade                    | `color`                                          | `standard`                                       |

A diagram redrawn for a new pane width (a gantt chart) has no motion: it follows the pane, and the new drawing replaces the old one once the pane has settled.
An editable plugin drawing refreshed for unchanged block content replaces only its drawing at once (rule 2); its Edit button stays in place, including focus and an in-progress press.
A diagram in the preview drawn as it comes within a screen of the view has no motion either: it takes its reserved place at once, and one drawn above the view keeps the view where it was.
A long note's head preview, its remaining pieces and its first eager diagram appear in place without motion, because opening another note is read at once (rule 2).
The preview's code-copy controls appear without motion after the full content has had a paint opportunity (rule 2).
When another note opens in the preview, the last note's body stops taking clicks, keys and focus at once and disappears after `motion.duration.quick`, with no fade, until the new note's first pieces replace it (rule 2). A switch that answers sooner never blanks the pane; a render of the new note that fails empties it rather than leaving it blank and out of reach.
The import sheet's vault recognition line and initial conventions selection appear with the scan result, without additional motion.

## Springiness

`motion.easing.move` has no overshoot and stays the curve for everything that travels. `motion.easing.spring` overshoots by about 3% and is for a press released. A segment's thumb under the pointer uses real springs (`motion.spring.*`, drawn by `springEasing`), with little overshoot. Apple's own controls respond more strongly to touch than to a trackpad, so even this stays slight on a Mac. Never use it on panes, rows, dialogs or menus. Reduced motion turns it off with the rest. Devot follows the system's Reduce Motion by default.

## Glass

A web view cannot bend light, so Devot does not imitate refraction in motion. It keeps what can be kept: a pop-up grows out of the control it belongs to, a pressed control answers in its first frame, and a thumb travels between segments rather than appearing.

## Rules

- **One curve for movement.** Whatever moves, grows, unfolds or turns uses `motion.easing.move`: a critically damped spring drawn as a curve. It is already moving fast in its first frame, so the window answers at once; it settles softly and never overshoots. Ease-in-out (`motion.easing.standard`) is for opacity and colour only; hover and focus keep their own quick curves.
- **Interruptible.** A change that comes while a move is under way carries on from where things are seen, at the speed they have: a slide adds to the one under way (`composite: 'add'`, measured without it by `drawnOffset`), and a fade turns back from how opaque it is. Nothing jumps or restarts from rest.
- **Final state first.** The layout takes its new state at once; the motion plays from the old place to it on top (transforms), and is removed when it ends.
- **Compositor only.** Motion animates `transform` and `opacity`. Widths, paddings and heights change at once, and whatever they move slides there by a transform. A section opening still animates its height (a small area; a known exception).
- **One speed factor.** Every timing comes from `motionTiming.ts`. In a development build and the UI tests' build `localStorage['devot.motionScale'] = '5'` plays all of it (the stylesheet's durations too) five times slower, to watch motion closely.
- **Waiting things wait in place.** A motion that starts after a delay holds its first frame (`fill: 'backwards'`) until it starts.

- Hover, press and selection: a control's fill, colour and edge ease over `motion.duration.hover` (180 ms, `motion.easing.out`); a sidebar row's over `motion.duration.quick` (100 ms, `motion.easing.quick`). A sidebar or note row's hover wash (`color.fill.row-selected-inactive`) is such a fill: it fades in over `motion.duration.hover` on `motion.easing.out`, in the sidebar too, and fades out with the row's own timing; no movement. A focus ring closes in on its control's edge as it comes, its colour and offset over `motion.duration.quick`, and so does a field's edge. Two-state changes (a disclosure chevron turning, a section opening) take `motion.duration.toggle` (200 ms); colour changes meant to be noticed take `motion.duration.color` (400 ms).
- New Note at the end of the note list's search row is a tool: the press (`motion.scale.press`, spring back) and the hover fill over `motion.duration.hover`; moving it from the toolbar adds no motion.
  While any create-and-open action is in flight, the whole note pane becomes inert at once, without a visual transition; early keys wait for the destination note without focus rescue moving the keyboard, and every exit releases the pane.
  Duplicate keeps the keyboard and its keys in the list instead of collecting them for the copy.
  The template picker loads on its first open without an added transition or loading animation.
- New Notebook in the sidebar's Notebooks header stays visible at rest and keeps the standard tool hover, focus and press states (rule 2).
- Empty Trash in the Trash's search row is the same tool as New Note, with the same press and hover fill.
- Hiding or showing the sidebar (or entering focus mode): the pane that goes or comes fades and leaves or takes its room at once, and the panes that stay slide to their new places over `motion.duration.slide` (380 ms, `motion.easing.move`). A toolbar's room for the traffic lights opens at once, and the toolbar items it moves slide to their places with the panes.
  In a narrow window the sidebar floats over the list and only fades; the list and editor keep their positions when it opens or closes.
- Rows: the sidebar's notebooks and tags that come, go or move fade and slide over `motion.duration.slide` (`motion.easing.move`), and its rows slide 80 px as a workspace opens or closes. A note that comes into or leaves the note list fades in or out where it is, over `motion.duration.insert` (300 ms), while the notes after it slide to their new places over `motion.duration.slide`, as do notes that change order. Only a small change to the list's own data moves (`rowMotion.ts`): another view, scrolling or a section opening never does.
- Sizes: the image viewer between Fit and Actual Size and a progress bar filling move over `motion.duration.grow` (300 ms, `motion.easing.move`); a tag chip just added grows from `motion.scale.chip-enter` as it fades in.
- A toolbar button's tooltip shows after the pointer rests `motion.delay.tooltip` (400 ms); it fades in and out over `motion.duration.popover`, without growing.

- Floating bar buttons (selection toolbar, image size bar): under the pointer and pressed look the same, a `color.line.control` ring over `color.fill.tool-hover`. The text colour eases over `motion.duration.color` (`motion.easing.standard`), the ring over `motion.duration.ring` (`motion.easing.out`); the fill snaps.
- The selection toolbar's rows follow the editor's width (a resized window or pane, or a mode change): rule 1, so it wraps or unwraps at once, with no motion, and CodeMirror places it again in the same frame.
- The selection toolbar's Revise field: rule 2. The bar takes the field's size at once, since CodeMirror places it from its measured box, and the field fades in over `motion.duration.fade`; going back to the buttons is instant. Reduced motion changes nothing here, as it is only a fade.
  A tooltip of a button on a lower row shows as any toolbar tooltip does.
- An HTML page's Revise bar is a pop-up we place ourselves: it grows from `motion.scale.popover-enter` as it fades in, over `motion.duration.popover`, and Reduce Motion takes it to a fade. It follows the selection without motion when the page scrolls (rule 1), grows into the field at once with the field's fade, and leaves at once when the selection is cleared.
- Pop-ups we place ourselves (pickers, tag suggestions) grow from `motion.scale.popover-enter` out of their notch or anchor while they fade in, over `motion.duration.popover`, on their own layer. They rest on the two-layer `shadow.popover-*` shadow in the `color.shadow.popover-*` colours; menus (pickers, tag suggestions) have a 1px hairline edge and `radius.card` corners, and toolbar tooltips a notch pointing at their button.
- The tag menu (`TagMenuPanel.tsx`) is a pop-up we place ourselves at the pointer, or under its row from the keyboard: it grows, fades and folds like a picker, and Reduce Motion takes it to a fade. Choosing a swatch or moving through the menu has no motion of its own: the check is a state, read at once (rule 2). The custom colour panel replaces the menu's content in place, without a transition; dragging on the spectrum or hue slider and typing a hex follow the hand (rule 1), so the handles and previews never animate.
- Quick tagging (`QuickTagPopover.tsx`) is a pop-up from the note's tag row: it grows, fades and folds like a picker, and Reduce Motion takes it to a fade. Its list changes as you type with no motion (rule 2); a tag applied gets the usual chip entrance. On the phone the same list sits in a `PhoneSheet` with the sheet's own motion.
- Completion lists, which CodeMirror places, only fade in, over `motion.duration.fade`: CodeMirror places a tooltip from its measured box, which a growing one would throw off. A code block's copy button, and a plugin drawing's Edit button, grows from `motion.scale.popover-enter` as it fades in, over `motion.duration.toggle`.
- A menu's rows (pickers, tag suggestions) carry one highlight: the row under the pointer becomes the active row, the one Up, Down and Return act on, so a hover never washes a second row (rule 2).
  A row the pointer makes active is not scrolled while any of it shows, so the rows never slide under the pointer; one the keyboard or the search makes active, or one a change to the rows moves out of view, is scrolled into view at once.
- Menus (pickers, tag suggestions) also unfold from the edge they hang from over `motion.duration.toggle`, and fold back as they fade out.
- Modal dialogs grow from `motion.scale.dialog-enter` out of a `motion.blur.dialog` blur as they fade in, over `motion.duration.dialog`; closing, they blur and fade out over the same time while the dim fades out over `motion.duration.backdrop-exit` (400 ms), from as dark as it had become (its fade in lasts `motion.duration.backdrop`), played by an inert copy (`dialogMotion.ts`).
- Closing runs the opening backwards: pickers and tag suggestions shrink to `motion.scale.popover-exit` toward the same notch or anchor while they fade out, over `motion.duration.popover`; completion lists only fade out, over `motion.duration.fade`; floating bars come and go at once, with the selection (`floating.test.ts`). The pop-up itself goes at once, so focus, keys and the accessibility tree move on without waiting; an inert copy that assistive tech does not see plays the motion where it was (`closing.ts`), and a pop-up that opens again replaces its copy.
- Settings > Appearance > Motion > Animations (Always; Follow System, the default; Off) decides whether motion is reduced, shown on the root as `data-motion` (`motionPreference.ts`); every rule below for Reduce Motion reads it (`:root[data-motion='reduced']` in CSS, `motionReduced()` in code), never the system's media query alone.
- Reduced motion sets `--popover-enter-scale`, `--popover-exit-scale`, `--dialog-enter-scale` and `--chip-enter-scale` to 1 and the dialog blur to none (`app.css`), and stops chevrons turning, sections, menus and rows sliding or unfolding, and dialogs' closing copies: everything fades or shows at once, nothing grows, shrinks, turns or slides.

## Interactions

- **Search All Notes in an empty scoped search:** rule 2, replacing the results in place without additional motion; the button uses the standard hover and press feedback (rule 4).
- **Buttons, tools, pop-up buttons, segments, a field's clear button:** shrink to `motion.scale.press` while pressed, and spring back on release. Editor floating bar buttons and rows do not: their pressed state is a fill.
- **Segmented controls:** the pressed look takes its new place at once, and a copy of it slides there on top (`segmentSlide.ts`) on a settling spring. Pressing the pressed segment picks the copy up: it can be dragged to another segment, and the choice applies on release, lifting to `motion.scale.segment-lift` while it is held. A control that remounts on the change gives the place it came from; another view never slides it. A pressed segment does not shrink. A thumb moving between segments of different widths animates its width (a known exception to compositor only).
- **Switch:** the knob widens by `motion.scale.knob-press` while pressed, away from the side it rests on, and stays a capsule. It animates width (small; a known exception to compositor only).
- **Task checkbox in the preview:** shrinks while pressed; the item's colour fades over `motion.duration.toggle`. The strike-through appears at once. A note that opens never plays this.
- **Status dot:** its colour fades over `motion.duration.toggle`.
- **A removable tag pill's x:** rule 2, a hover state.
  Under the pointer or with the keyboard in the pill, the x fades in over `motion.duration.hover` on `motion.easing.out`, and the label's end fades out under it with the same timing.
  The label's fade is a mask whose reach (`--chip-label-cover`, a registered length) eases, a small area and a known exception to compositor only.
  The pill keeps its width either way, so nothing beside it moves.
  Reduce Motion: the x still fades, and the mask takes its new reach at once.
- **Write, Edit, Split and Preview:** a pane that comes slides in from its own side while it fades, and a pane that stays slides to its new place, over `motion.duration.slide`. Widths change at once; a pane that goes leaves at once. Reduced motion: the new pane only fades, over `motion.duration.toggle`. Write and Edit are the same pane: switching between them moves nothing, and the line at the top of the editor stays there.
- **View modes' thumb:** Write, Edit, Split and Preview share one segmented control, so the thumb slides between all four segments (`segmentSlide.ts`) and can be dragged across any of them.
- **Preview Find reveal:** rule 1. A requested match scrolls into view at once and stays visible through deferred layout until the user scrolls or interacts with the preview; there is no animated scroll.
- **Write mode's marks:** rule 1. The marks of an element the caret or the selection comes to (a span, a highlight's `==`, a link, a footnote's number, a heading's `#`s, a rule) show at once, and those of the element it leaves hide at once: they follow the keyboard and the pointer, and a fade or slide would move text under the caret. Every other element stays drawn, on the caret's line too: list bullets and numbers, task checkboxes and quote bars are never shown as source. No other line moves: a heading keeps its size and line height either way, a footnote's number is raised by position so its line keeps its height, a quote's bar and a list's indent stay, and a bullet is drawn over its list mark at the mark's own width. Only the revealed element's own line can rewrap, when its marks make it wider. The task checkbox ticks at once, the strike-through with it (rule 2); the folded front matter row opens and folds at once (text folding stays instant).
- **Write mode's emoji and inline HTML:** rule 1. An emoji shortcode and a `<kbd>`, `<sup>` or `<sub>` element show as the preview draws them (the emoji, a key chip, raised or lowered text) and show their source at once when the caret or the selection comes to them, as marks do; every other element of the line stays drawn. Drawn, they never make their line taller, so showing the source moves no other line; only their own line can rewrap. The first time a shortcode or an element is drawn it shows its source until the preview's renderer answers, then the drawing at once, with no fade; later draws come from memory at once.
- **Write mode's code blocks:** rule 1. A code block's fences turn transparent and show again with the selection in it, at once, as marks do; their text keeps its place, so their lines keep their height either way, so no line moves, and the language name on the opening line comes and goes with them.
- **Write mode's blocks:** rule 1. An image, a formula, a diagram or an embed shows rendered on the lines it takes. The caret coming into its source (by a click, or by an arrow from the line over or under it) shows the source at once with the rendering under it, and leaving folds the source at once, with no fade or height animation (it would move text under the caret, and CodeMirror measures the layout). The lines over the block never move; the rendering and the lines under it move down by the source's lines, and an edit draws the rendering again in place. Selecting a block whole (Backspace at its edge, a selection over all of it) rings it at once (rule 2). A double click on an image opens the viewer as any image's does. An image that does not load shows its placeholder at once, with no fade. A block's box keeps the size it had last, or the one its image or diagram is known to have, while it renders, so content arriving does not move the lines around it where that size is known.
- **Write mode's tables:** rule 1. A table always shows as a grid, as the preview draws it, and the caret goes into its cells: its pipes, padding and delimiter row never show, and no line around it moves when the caret comes in or leaves. Typing in a cell, Tab, Shift+Tab and Return, and the alignment, row and column commands redraw the grid at once: a cell grows, a row gets taller and a column wider with the text, and a moved row or column takes its new place at once, with no slide or fade (it follows the keyboard, and CodeMirror measures the layout). Several cursors in a table show its Markdown at once, and leaving one cursor draws the grid again at once. A cell's marks show and hide as Write mode's marks do. The room for the table bar is padding the table always has above its header, so the caret coming in or leaving moves nothing. Column widths include the cells' hairlines, so no header wraps when the grid is first drawn. Another note, another view or a new column width never draws a table without its columns: every row is laid out in its columns from the frame it first shows in. A grid wider than the column scrolls sideways under the pointer (rule 1): every row moves with the one scrolled in the same frame, the caret and the selection with them, and the bar stays at the grid's left edge. A caret move or an edit that takes the caret to a cell out of view scrolls the rows at once to show the cell whole, with no animated scroll (it follows the keyboard). The table bar sits above the grid at its left edge and follows the table as the note scrolls; like the editor's other floating bars it comes, goes and moves at once. The caret's cell, not its row, carries the active line's tint, and a selection that leaves a cell tints every cell it meets whole; both follow the caret at once, and nothing beside the grid or in the bar's room above it is tinted.
- **The panes' top edge (Glass):** rule 2. A scrolled editor or preview fades what lies under its top edge no deeper than it has scrolled, up to `size.scroll-edge`, so a line just under the top keeps its colour until it reaches the edge; the depth eases over `motion.duration.quick` as it follows the scroll, and reduced motion sets it at once.
  The fade masks only the scroll boxes (the editor's and the preview's), never the panes or the editor's host, so a popup over the first lines is drawn whole over the title and meta row and keeps its blur.
- **Inspector.** Dragging the leading edge follows the pointer immediately and switching tabs replaces the panel in place.
  The column takes its room at once and slides in from the trailing edge by `space.9` while fading over `motion.duration.slide` on `motion.easing.move`.
  It closes at once and reduced motion uses only a fade over `motion.duration.toggle`.
  A heading's fold chevron turns over `motion.duration.toggle` and its children appear or disappear immediately.
  Choosing a heading scrolls the panes at once and the current-heading fill changes over `motion.duration.hover`.
- **Note Info card (the note summary, View > Note Info):** rule 3. The card grows from `motion.scale.popover-enter` out of the summary while it fades in, over `motion.duration.popover` on `motion.easing.move`, and closes backwards on an inert copy (`closing.ts`); the summary has the Buttons press. Reduced motion: only a fade.
- **Note Info sections:** rule 3 for the chevron, which turns over `motion.duration.toggle`; the section's rows fade in over `motion.duration.toggle` and go at once, and nothing below slides (their height changes at once). Reduced motion stops the chevron turning.
- **Unlinked Mentions in Note Info:** a section as Note Info sections are; its rows arrive at once when the search answers, a linked mention's row goes at once, and Link has the Buttons press.
- **Graph sheet (View > Show Graph):** a modal dialog with the dialog motion; Reduced motion follows the dialog's rule. The graph is laid out before it is drawn and appears at once, with no animated simulation (rule 2): reopening it draws the same picture. Panning and zooming follow the pointer, the trackpad and the keys with no motion of their own (rule 1), and 0 fits it again at once. The pointer over a dot shows its links and neighbours and dims the rest at once (rule 2: a state that follows the pointer). This Note and All Notes is a segmented control with its own slide; the new graph replaces the old at once.
- **Note embeds in the preview:** rule 2. An embedded note is drawn with the preview, and an edit of that note redraws it in place at once, as a chip's title changes.
- **Note Info's date picker:** rule 3. It grows from its date row and closes backwards like the card. A month change (the head's buttons, Page Up and Page Down, an arrow past the month's edge) is rule 3 too: the new days slide 16 (`space.7`, `--month-slide-shift`) in from the side they come from while they fade in, over `motion.duration.toggle`. Moving the day within the month and stepping the time are rule 1: no motion. Reduced motion: the picker only fades, and the days fade in place.
- **List, Board, Gallery and Table:** the new body fades in over `motion.duration.popover`, in the same view only.
- **Gallery cards:** rule 2. Hover washes the card's cell over `motion.duration.hover`; the selection wash and the focus ring are states, shown at once.
  Cards that change place in the order (a new sort, a note added or gone) slide as rows do (`rowMotion.ts`); resizing the pane reflows them at once (rule 1), the sheets' height following their width.
  A thumbnail is drawn when its page arrives, with no fade, and scrolling has no motion of its own.
- **Table:** rule 1 and 2. Moving between cells, sorting, filtering, hiding a column and adding one redraw the grid at once, with no slide of rows or columns (a sort can move thousands of rows; it follows the click).
  Hover washes a row over `motion.duration.hover` on `motion.easing.out`; the selection wash and the focus ring are states, shown at once.
  A cell's editor opens and closes at once in its cell, and a written value or a checkbox shows at once (rule 2); the alert about invalid front matter appears and goes at once.
  Scrolling has no motion of its own, and the header and title column stay without moving.
- **Board cards:** one that changes column flies there on a copy above the columns, as a column would clip it, when both ends can be seen (otherwise it is simply there); the others slide as rows do (`rowMotion.ts`).
  Hover washes a card over `motion.duration.hover` on `motion.easing.out`; the selection wash and the focus ring are states, shown at once (rule 2).
  Resetting the board's width (a double-click or Enter on the edge) takes the fitted width at once, as a drag of the edge does (rule 1).
- **Word goal in the editor footer:** rule 2. The words toward the goal change with the counts, at once, with no bar or fill.
- **Share on Web sheet:** it opens and closes like every sheet; its phases (loading, sharing, shared, stopping) and Copied swap at once, rule 2, with no spinner.
- **Task ring on a card** (a board card's meta line, a gallery caption): rule 2. The ring and its count show at once when the counts arrive, and a new count redraws the ring at once, without the fill animation of the list's progress bar.
- **Settings:** a section fades in and rises `space.4` over `motion.duration.toggle`, without the rise under reduced motion; its row's fill eases over `motion.duration.quick`.
- **Settings search navigation:** rule 2. Arrow keys move the result highlight with the Settings row fill; opening a result scrolls its setting into view and focuses it at once, without animated scrolling, including under reduced motion. A jumped-to setting fades a brief `color.accent.fill` tint (`--menu-highlight`) out over `motion.duration.color` on `motion.easing.standard`, omitted under reduced motion.
- **Glass Transparency, Material Transparency and Gradient in Settings > Appearance:** rule 1. Each slider's thumb follows the pointer or the keys, and the sheet, the glass material or the theme's gradient changes with it in every window, with no motion of its own.
  The Gradient row shows at once when a gradient theme is chosen for Light or Dark Mode and goes at once when neither has one, as Settings rows do (rule 2), on the Mac and the iPhone; it sits under the theme cards, so the choice that brings it moves nothing above it.
- **Theme cards in Settings > Appearance:** rule 2. A card's hover wash comes in over `motion.duration.hover`, and Reduce Motion drops it; choosing a card, a swatch or a variant dot moves the rings at once, with no travel and no fade.
- **A control inside the glass material** (the palette's field, Settings search): rule 2, a hover state. Its `color.fill.track` wash turns to `color.fill.tool-hover` under the pointer over `motion.duration.hover` on `motion.easing.out` where the control already fades its colour, and at once where it does not.
- **Sidebar footer and its status popover:** the quiet footer row eases its hover wash and text colour over `motion.duration.hover` on `motion.easing.out`, and its disclosure chevron turns over `motion.duration.toggle` on `motion.easing.move`. Its glass popover opens with `popover-in` (`motion.scale.popover-enter`, `motion.duration.popover`, `motion.easing.move`) from `bottom center` and closes backwards on an inert copy (`closing.ts`), and its action row has the Buttons press; reduced motion drops the scale and turns the chevron at once.
- **Sync setup and storage:** rule 2. Answering first or another device swaps the question for that path's rows at once, and Change Answer swaps it back; the storage figures and warnings replace their text at once when the relay answers. Nothing is animated beyond the row fill above.
- **Sync through iCloud or a relay:** rule 2. The first question (Sync Through iCloud, Use My Own Relay) swaps for the relay's rows at once, and Use iCloud Instead swaps back; joining, the join question, the fallback's code and recovery key rows, and the vault's rows (transport, storage, devices) replace what was there at once when Rust answers. An iCloud state line and its buttons (Upload Again, Move to This Apple ID, Turn Sync Off, Follow to iCloud, Finish Moving to iCloud, Join, Not Now) change in place with no motion, as a status does. Move to iCloud, Upload Again and Move to This Apple ID confirm in a modal dialog with the dialog motion; Reduced motion follows the dialog's rule. Leave This Vault… swaps its row for the recovery key field, Cancel and Leave This Vault at once, and Cancel swaps it back; typing the key is the confirmation, so no dialog opens, and the vault's rows give way to the first question at once when Rust answers. A relay device not on iCloud yet, or a device of the old key not joined yet after Change Vault Key, is a row of the devices list like the others, and goes at once when a reading of the list no longer has it; Remove on one not joined yet confirms in the same modal dialog as any Remove. On the phone, the attention badge on Sync in Settings shows and goes at once.
- **Change Vault Key in Settings > Sync:** rule 2, as Leave This Vault. Change Vault Key… swaps its row for the relay secret field, Cancel and Change Key at once, and Cancel swaps it back; typing the relay's secret is the confirmation, so no dialog opens. On iCloud no secret is asked: Change Vault Key… swaps the row's hint for the warning that a lost device must be off the Apple ID first, with Cancel and Change Key, at once, and Change Key is the confirmation. When Rust answers, the row comes back and the new recovery key appears at once, as for a new vault. While Change Key, or Leave on iCloud with its recovery key, waits for Rust, Cancel and Escape do nothing and the row stays, so a failure leaves the typed secret or key in place. On a device whose key was changed elsewhere, on a relay or on iCloud, the note and the join rows replace the pairing row at once, as a status does.
- **Leave This Vault on a relay vault:** rule 2. Leave This Vault… confirms in a modal dialog with the dialog motion (Reduced motion follows the dialog's rule); nothing on the relay changes, so no key is typed. When Rust answers, the vault's rows give way to the joins at once and the sentence that the vault was left is announced.
- **Connect and Disconnect in Settings > Integrations:** each confirmation is a modal dialog with the dialog motion; a client row's state line, its dot and its buttons change in place with no motion, as a value that was set does. Reduced motion follows the dialog's rule.
- **Set Up by Hand in the Clients card:** rule 3 for its chevron, which turns over `motion.duration.toggle`; the configurations show and go at once, as Settings rows do, so nothing below slides. Reduced motion stops the chevron turning.
- **Settings > AI:** the Model and Suggestion Model pop-ups open the model picker as pickers do (rule 3: it grows from its button and fades, and closes the same way); moving the rail, searching, a reasoning level and the check mark change its rows at once (rule 2).
  Try It's line, the suggestion status line, a provider's state and the picker's loading or failed note replace what was there at once, with no spinner (rule 2).
  Providers and Keys turns its chevron over `motion.duration.toggle` (rule 3) and its rows show and go at once; Custom Endpoint in the key sheet does the same.
  The key sheet is a modal dialog with the dialog motion, and its saving, checking and found-models phases swap in place (rule 2); the first-run card gives way to the pane at once when a provider is ready.
  Reduced motion follows the picker's and the dialog's rules and stops the chevron turning.
- **A next edit suggestion on its way:** rule 2. Three static dots in the ghost text's colour show after the caret once the request has left, and the ghost text replaces them at once when it comes; a change, a caret move or Escape takes them away at once. They never pulse: a wait of many seconds would turn a loop into noise beside the caret.
- **AI Tools in Settings > Integrations:** rule 2. Allow AI Tools and Start in the Background are switches with the switch's own motion; Access is a pop-up; the Notebooks count, the no-access footnote, the Status text, its Quit Devot button and a reachability alert replace what was there at once. Choose… opens the main window's picker as that picker always opens. Quit Devot goes through the quit handshake and the windows close as in any quit.
- **The background menu bar item:** native, placed and removed by the system, with no motion of ours. A Devot that starts in the background shows no window and so plays nothing; its main window, once opened, opens as at launch.
- **Dragging:** a drop line fades in and a column's or row's highlight eases over `motion.duration.quick`.
  The other rows stay where they are: moving them would change what is under the pointer, and the zones that tell before, into and after apart.
  On a board the dragged cards dim to `opacity.card-dragged` at once and stay in their places: a state of the drag (rule 2).
  The column under the pointer takes its `color.fill.track` wash over `motion.duration.hover` on `motion.easing.out`, and loses it the same way; the cards' own column takes none, since a drop there changes nothing.
  The wash stays steady while the pointer crosses the column's cards, header and gaps: only leaving the column's box ends it (`leftColumn` in `board.ts`).
  The drag image is the system's, following the pointer (rule 1): a copy of the card with its count badge, with no lift, scale or tilt of its own.
- **Saved searches in the sidebar:** the section folds as Status and Tags do, and its rows arrive, go and move with the sidebar's row motion. Dragging one shows the drop line before or after a row (the halves of the row, no inside). Running one fills the search field and the results replace the list as a typed search's do; Save Search and Edit Saved Search are modal dialogs with the dialog motion. On the phone the rows are grouped rows in a folding section, and tapping one opens Search with its query, without the keyboard.
- **Notebook icon picker's categories:** rule 2. The grid changes at once, in a box of fixed height; symbols already rendered show in their first frame and the rest fade in where they stand over `motion.duration.popover` on `motion.easing.standard` as their images arrive, painting nothing before. A category's symbols are rendered ahead when the pointer or focus reaches its tab. Reduced motion: they show without fading.
- **Import sheet's wiki links checkbox:** rule 2. A system checkbox: it changes at once, with no motion of ours. The summary's count of links kept as text appears with the rest of the summary.
- **Sync after a restore (Merge or Keep This Mac's Copy):** a modal dialog with the dialog motion (the confirmation's, Merge in Cancel's place); it goes once a choice is made, and the sync status that follows changes in place with no motion. Reduced motion follows the dialog's rule.
- **Open Today's Note:** rule 2. The day's note opens as another note does, and a workspace it is outside goes at once, as leaving a workspace always does; a note just made shows its row as a new note's does. Its Settings rows (General > Daily Notes) are pop-ups with the Settings row fill.
- **An image from the web waiting for Load** (Load Images from the Web off): rule 2. The placeholder shows in the image's place in the preview, in Write mode's image blocks and under its line in the editor; Load swaps every placeholder of that site for its image at once, and the button has the press of any button. Images that arrive later appear as any image does.
- **Related by Meaning in search results:** rule 2. The section and its rows arrive at once under the search's own results, when the device's model answers, and they never push those results: they only come after them. A newer query replaces the section at once, and a query that matches nothing by meaning takes it away at once.
- **Desktop search results:** rule 2. The rows change as soon as the current query returns, including after Return submits it, with no animation of their own.
- **Ask Your Notes sheet:** a modal dialog with the dialog motion. The question, the wait, the answer and a failure swap in place at once (rule 2). A streamed answer grows as its text arrives, a few words at a time, with no fade, caret or typing effect of ours, and the sheet's height follows it at once; a citation or a source opens its note as another note does, and the sheet goes at once. Reduced motion follows the dialog's rule.
- **Edit with AI streaming:** rule 2. While the request runs, the proposal grows in its box as text arrives, a few words at a time, with no fade, caret or typing effect of ours; the box scrolls inside itself past its height. The diff replaces it at once when the answer is whole, and Discard or Escape closes the sheet with the dialog motion. The custom instruction field grows by a line at once as its text wraps or Shift+Return breaks it (rule 1), up to its cap, then scrolls.
- **Review Changes, step by step:** rule 2. Keep and Undo move to the next change as Next does: the selection and the step's text change at once, Undo's text change lands in the editor at once as any restore does, and the review ends at once after the last change. The deleted text of a deletion step shows and goes with its step at once, inside the notice's kept height. Chosen in Preview, the review switches the mode as the mode control does (Write, Edit, Split and Preview), and switches back the same way when it ends. While Undo has the pointer or the keyboard, the text it would take back is tinted and its deletion points marked at once, and the marks go at once when it loses them. After an Undo of several edits, the status says so and Restore appears at once in the notice's kept height; Restore puts the text back at once as Undo does and shows the restored first change as Next does, and it goes at once once the note changes or the review ends.
- **Unseen Changes in the sidebar:** rule 2. The row comes under All Notes at once when an agent's write arrives and goes at once when none is unseen; the rows under it move to their places at once, as rows the lists reload do. Mark All Read is a tool with the press of any tool.
- **Allow AI Access in Note Info:** rule 4. The row is a switch: its press is a row's press, and the value changes in place at once.
- **Image viewer:** opens and closes as a modal dialog does. **Plugin panel:** opens as one and closes at once, because a closing copy would run its frame again.
- **Empty-pane launcher:** rule 2 for the card itself, which appears and disappears in place with the view without an entrance slide.
  Each enabled action row has the Buttons press (`motion.scale.press` over `motion.duration.quick` on `motion.easing.move`, settling on `motion.easing.spring`) and eases its `color.fill.tool-hover` wash over `motion.duration.hover` on `motion.easing.out`, while actions withheld under an ended trial fade to `opacity.disabled` without pressing.
- **Quick capture controls:** the notebook and status pop-ups grow, fade, unfold and close backwards on an inert copy (`closing.ts`) like any picker.
  Tag chips restored from a draft or committed inline take no entrance animation, and the body container's focus ring and surface ease over `motion.duration.quick` and `motion.duration.hover`.

## iPhone

The phone draws at the display's refresh rate (`CADisableMinimumFrameDurationOnPhone` in its `Info.plist`): the keyboard, system sheets and the web view's compositor transitions of `transform` and `opacity` run at 120 Hz on a ProMotion display, while motion drawn by script each frame stays near 60 Hz.

The springs are `motion.spring.gentle-*` and `motion.spring.bouncy-*`, drawn by `phoneSpring` (`phone/spring.ts`) and set on the phone root. Positions follow the finger and can be interrupted; only selecting and dropping may overshoot; colour and opacity never bounce. A drag follows one finger; if its touch is cancelled, its capture is lost, the app leaves the screen or its screen goes away before the finger lifts, it settles back as a short release does, and the next tap is not swallowed (`phone/dragEnd.ts`). Reduce Motion turns every movement into a `motion.duration.phone-crossfade` crossfade and every scale to 1.

- **Push and pop** (screens the page draws): rule 3. The new screen slides in from the right over `motion.duration.phone-push` on `motion.easing.phone-push`; the one below moves 30% left and dims `opacity.phone-dim-push`.
- **Back swipe** (screens the page draws): rule 1, then rule 3. The screen tracks the finger; past `size.phone-back-threshold` or on a flick it pops, otherwise it returns.
- **Opening a note** (the native screens): rule 3.
  The tap pushes the note's own screen at once with the system's push, which is never retimed or waited on; the system bar slides in with it and the tab bar slides out.
  The list under the slide is a still of the page as it was last drawn.
  Until the page has painted the note, a cover in `color.phone.background` shows the note's title where the page draws it; it fades over `motion.duration.phone-adjust` on `motion.easing.standard`, never before the push's first frame, and after 400 ms regardless.
  A link pushes the linked note the same way over the note it was in, which keeps a still of itself.
  Under Reduce Motion the system decides the push's look, and the cover still fades.
- **Opening a note beside its list** (an iPad's columns): rule 2.
  A note opened from a list replaces the one in the note's column with a crossfade over `motion.duration.phone-adjust`, under the same cover as a push; a link inside a note still pushes over it with the system's motion.
  A notebook or tag opened from the Library's column replaces the middle column the same way.
  The tab bar stays, and the list's row stays selected.
  Under Reduce Motion, or with Animations set to Off, the column changes at once.
- **Hiding and showing the lists** (an iPad's columns): rule 3.
  The leading columns slide off the leading edge at their own width over `motion.duration.phone-adjust` on `motion.easing.standard`, and the note's column widens with them; the page takes its new width once, not frame by frame.
  Under Reduce Motion, or with Animations set to Off, they go at once.
- **A turn, Split View or Stage Manager across the columns' width** (an iPad's columns): rule 2.
  Screens move between the one stack and the columns without motion, each kept where it was; the note shows under its cover until the page has drawn it at the new width.
- **Back swipe and pop** (the native screens): rule 1, then rule 3.
  Back, the system's edge swipe and a tab tapped again pop with the system's motion, and the note under the finger is the live one, still scrolling and holding its caret and keyboard.
  A swipe the finger turns back changes nothing.
  The swipe starts only at the screen's edge: a swipe across the note stays the page's, for selecting text or scrolling a wide table.
- **Leaving a note** (the native screens): rule 2.
  Once the pop is done the list is live again under its still, which goes at once when the page has drawn the list, or after 400 ms; popping back to an earlier note keeps its still, which fades over `motion.duration.phone-adjust` once the page has drawn the note, or after 400 ms.
  A still taken before the window changed size (a turn, a fold or unfold, Split View) is dropped as the note appears, and the note's cover stands in for it, with the push's cover timing.
- **System tab bar** (the native screens): the system draws it and keeps its motion.
  A tab tapped is rule 4: the system's lens and the accent on the selected icon; the page shows that tab's stack at once (rule 2), each stack kept where it was.
  The selected tab tapped again is rule 4 too: the `selection` haptic, and the stack pops to its root at once.
  The bar hides over a note, search or a sheet and comes back when it goes, with the system's slide (rule 3); over a pushed list or Settings pane it stays.
  A tab the page opens itself (All Notes from the Library) moves the system's selection the same way.
  The Settings mark appears and goes at once.
- **Deep link** (the native screens): rule 3 while the app is in front, rule 2 otherwise.
  In front, the linked screen comes with the system's push as the tab's stack is set (`setViewControllers(_:animated:)`), and the tab bar's selection moves as for a tab the page opens; a link that launches or wakes the app sets the stack without motion, so its first frame already shows the screen.
  A sheet over the tabs goes with the system's motion; the gate's own sheet stays.
- **Restoring the last screens** (the native screens): rule 2.
  The stacks are rebuilt before the first frame with no motion, and the launch screen draws that frame's background, empty large-title bar and the tab bar's place; a title fills in at once when Rust has read it, and an editor whose note has gone leaves its stack at once.
- **Activity's section head** (the web fallback): rule 3. The chevron turns over `motion.duration.phone-chevron` on `motion.easing.phone-push`; the ranked notes fold away or open with `gentle` while fading over `motion.duration.ring`. Under Reduce Motion the rows crossfade and the chevron is simply turned.
- **Activity week menu** (the web fallback): a pop-up from its button: grows and fades over `motion.duration.popover`, and closes at once. The stats and ranking change at once (rule 2).
- **Activity** (the native screens): rule 2.
  The segmented control is the system's, and a choice of week replaces the figures, the ranked notes and their section's head at once, with the `selection` haptic.
  A new reading after a change is drawn at once too, and a ranked note opens with the system's push (rule 3).
- **Note list rows** (the native screens): rule 2.
  A change the page reports redraws only its rows: a changed row is drawn again in place, a row whose place changed moves there with the system's list animation (rule 3), and a row that leaves fades with it.
  The first page, and a read after a missed change, are drawn at once.
  An excerpt that arrives crossfades into its line over `motion.duration.phone-enter`.
  A new note's row is put in place under the editor's cover without animation, and an untouched one goes before the list shows.
  Under Reduce Motion every change is drawn at once.
- **Sections and Library groups** (the native screens): rule 3.
  A head's chevron turns between right and down at once; the section's rows fold away or open with the system's list animation, and what is below follows.
  A notebook with notebooks inside folds them the same way from its own chevron.
  Under Reduce Motion the rows come and go at once.
- **New Notebook** (the native screens): rule 3.
  The Library's bar button presses as any bar button, and the new notebook's row comes into Notebooks with the system's list animation once the page reports it.
  Under Reduce Motion the row shows at once.
- **Row pressed** (the native screens): rule 4.
  A row fills with `color.phone.pressed` while pressed, with the system's highlight.
  A row that pushed is deselected alongside the pop, and selected again when the back swipe is turned back.
- **Swipe actions** (the native screens): rule 1, then rule 3.
  The system's swipe: the row follows the finger and uncovers its actions, and a full trailing swipe trashes.
  A write Devot Pro does not allow closes the row first, then raises its sheet.
- **Peek** (the native screens): rule 3.
  The system's context menu: the preview grows from the row with its menu, and an action runs once the menu has gone.
  Under Reduce Motion the system decides its look.
- **Status mark** (the native screens): rule 4.
  A row whose status changes in place scales its mark to `motion.scale.phone-bump` and back with `bouncy`; its colour does not animate.
  Under Reduce Motion it does not scale.
- **Haptics** (the native screens): Devot's own are played from Swift, held for the session and made ready before the touch that may fire them, with no round trip to the page.
  `selection` marks a status change, a filter choice and a tab tapped again; a `light` impact marks a pin toggled, a list action from a menu or the selection bar (Move, Tags, Restore) and a Trash that can be undone; `warning` marks the sheet that says Devot Pro is not active, `success` a purchase restored and `error` a purchase or restore that failed.
  The system's controls play their own and Devot adds none on top: a swipe action and its full swipe, a context menu, a switch, a slider's steps, the tab bar and a sheet's detents.
  A push, a pop, a tab switch and any other sheet's rise have none.
  A bar button gives no touch-down, so the generators are made ready when a context menu opens or the selection bar shows, and the warning's while a locked list shows.
  A write Devot Pro does not allow feels only the warning.
  The page's haptics are Swift's too: the page sends `editor.haptic` and has no haptic command of its own, so the web fallback plays none, and a picker's choice plays `selection`.
- **Filter and week menus** (the native screens): the system's menu from its bar button, with the system's motion.
  The filtered rows change at once (rule 2).
  Activity's week menu stays the web fallback's.
- **Edit and Preview:** rule 3.
  Both panes stay drawn, the hidden one laid out but not shown, so a diagram in Preview is ready before the toggle.
  The one coming fades in over `motion.duration.phone-enter` on `motion.easing.standard` while it rises 8 pt on `motion.easing.phone-enter`; the one going fades out over the same time while it drops 8 pt on `motion.easing.phone-pair`.
  Only `transform` and `opacity` move, added to anything under way (`composite: 'add'`), and the panes are promoted only while they move.
  There is no blur: a blur on a layer the size of the note is drawn again every frame.
  Under the native screens the toggle is the bar's button, which shows the mode it switches to and swaps its symbol with the system's replace transition.
  Under Reduce Motion the panes only fade.
- **Title under the bar** (the native screens): rule 2.
  Once the note's own title has scrolled under the system bar, the bar shows it; it goes when the title comes back.
- **Bottom toolbar and the keyboard** (the native screens): rule 3.
  A note's screen has the system's bottom toolbar of Back, Forward, Find, Scan or Transcribe and, in Edit, AI.
  Back, Forward and Find stand side by side, so the system draws them on one glass, and a flexible space sets AI apart on its own.
  It hides as the keyboard rises and comes back as it goes, inside the keyboard's own animation: the same duration and curve, never the toolbar's own slide.
  A keyboard raised for a sheet over the note moves neither the toolbar nor the bars.
  Each time the toolbar comes or goes, assistive technologies are told the layout changed, so they find its buttons where they are drawn.
  The page scrolls as one document in the web view's own scroll view, so the system bar's scroll edge effect follows it, and a drag down through the keyboard takes the keyboard with the finger.
  The keyboard's height reaches the page once per change as `editor.insets`, which the page applies at once, with no motion of its own; the native scroll view's bottom inset changes with it.
  Under Reduce Motion the keyboard decides its own look, and the toolbar follows it.
- **Formatting bar on the keyboard** (the native screens): rule 3.
  In Edit, while the keyboard is up, a 44 pt glass capsule of the formatting buttons and a 44 pt Hide Keyboard circle sit in one glass container `size.phone-sheet-inset` above it.
  They are pinned to the keyboard's layout guide, so they ride its curve, an interactive dismissal and an undocked keyboard with no animation of their own.
  The glass is the system's interactive glass, so a press is the system's; it is solid under Reduce Transparency or Increase Contrast.
  A button formats at the caret and never takes the keyboard; Hide Keyboard lowers it, and the bar goes with it.
  On a narrow phone the capsule's row scrolls sideways, and every button keeps its 44 pt.
- **Find bar** (the native screens): rule 2.
  Find, from the toolbar or the More menu, swaps a glass bar in at once in the formatting bar's place: a field, the count, previous, next, and a close circle.
  The count follows each key typed; a count for an older query is dropped.
  Return steps to the next match; Close clears the highlights and swaps the bar out at once.
- **Scan and transcribe** (the native screens): the system's menu from the toolbar's Scan or Transcribe button, with the system's motion.
  Scan Document is the system's document camera, presented and dismissed with its own full-screen motion.
  Transcribe Speech is a system sheet at medium and large height with a grabber, risen and closed with the system's motion; a drag down does not close it.
  What is heard replaces the transcript in place as it comes, and the status line and its symbol change at once (rule 2); nothing pulses or animates while listening.
  The pages and the transcript appear in the note at once (rule 2), and an alert for a page or transcript not added is the system's.
- **Note's More menu** (the native screens): the system's menu from its bar button, with the system's motion.
  Pin, Status, Move to Notebook, Tags, Share, Find in Note, Duplicate and Move to Trash; a write goes through the gate and plays its haptic.
  Move to Trash pops the note's screen once the note is in the Trash, and offers the undo toast over the list; a refused or failed write leaves the screen.
- **Sheets:** rule 3. A sheet rises with `gentle` and follows a drag down 1:1; past 120 pt or on a flick it closes. Under Reduce Motion it crossfades in place, and still follows a drag.
  Under the native screens the note's pickers (notebook, status, tags) are the system's sheets at medium and large height, with a grabber and a close item, and a list scrolled to its edge pulls the sheet to large; they rise and close with the system's motion.
  A single choice closes the sheet, then writes; the tags picker stays open and its ticks follow each write.
  Note Info is a content-sized system sheet with the date pickers; Share is the system's share sheet.
  Note Info's Properties card shows the note's front matter; Apply on a row is rule 1: it writes through the gate, and once the note changes the sheet reads Note Info again and the rows are replaced at once, so the applied row's badge and Apply go without motion.
  A closing sheet goes at once for focus, keys and what it was asked for, and an inert copy of it slides away from where it was; a sheet raised while that copy slides takes its place at once.
- **New Note** (the native screens): rule 3.
  The compose button in the list's bar presses as any bar button.
  The tap pushes the new note's screen in the same turn with the system's push, before the note exists; its cover holds, with no title, until the note exists and the page has painted it, then fades as any note's cover does.
  The list the note belongs to is moved to under the list's still, so Back lands on the note's row.
  The keyboard rises once the push has landed, held by a hidden native field, and the body then takes it; where the page takes no caret (a note that opens in Preview) it goes down again at once.
  Under Reduce Motion the system decides the push's look.
- **Returning from a new note:** rule 2.
  The note's row is already in place when the list comes back, and nothing moves into the list.
  An untouched new note (no title, no body, no chip changed) is gone before the list shows, with no motion and no toast.
- **Search** (the native screens): rule 3, then rule 2.
  The system's Search circle beside the tab bar grows into its field with the system's motion, and the keyboard rises with it.
  Typing searches once it pauses for 120 ms, and a scope, a recent search or a suggestion searches at once.
  Results, recent searches and the suggestions replace the list at once when they arrive (rule 2), with no motion of their own.
  A result opens its note as any row does, and Back lands in Search with its query and results.
  A saved search from the Library opens Search with its query and results, without the keyboard.
  Under Reduce Motion the system decides its look.
- **Undo toast:** rule 3.
  It rises `size.phone-toast-rise` over `motion.duration.phone-enter` on `motion.easing.phone-enter` while fading in, with no scale and no bounce.
  Its glass is put on once the rise has ended.
  It fades out over `motion.duration.phone-exit` after `motion.duration.phone-toast`, and stays while VoiceOver is on it.
  A sideways drag follows the finger.
  Let go past `motion.ratio.phone-toast-dismiss` of its width, or faster than `motion.velocity.phone-toast-flick` the way it was dragged, it flies off at least as fast as the finger and within `motion.duration.phone-fly`.
  Otherwise it settles back on `phone-settle` from the finger's speed, without passing its place.
  A second action replaces its words in place with a crossfade of `motion.duration.phone-adjust`.
  Under Reduce Motion it crossfades in place over `motion.duration.phone-crossfade` and still follows a drag.
- **Detail sheet:** rule 3. It grows in with `gentle` like any sheet; Done and a drag down close it the same way.
- **Purchase sheet** (App Store builds): rule 3, as the detail sheet. It rises at launch before the trial or once it has ended, and from Buy Devot Pro; the close circle in its head, Escape and a drag down close it the same way. StoreKit's own sheets cover it while a purchase or Restore Purchases runs, with Apple's motion. A completed purchase or restore takes it away at once, as StoreKit's sheet comes down over it. Its filled action and text buttons have no press state, and the close circle presses as a glass control; the price, a pending note or a failure appear in place with no motion (rule 2). A trial that ends while it is open swaps Try Free and Buy Once for the filled Buy at once, and the title with them (rule 2).
- **Devot Pro not active** (a write while editing is locked): rule 3.
  A refused control returns at once, and one content-sized sheet rises as any sheet does, with the `warning` haptic.
  In an App Store build that needs a purchase it is the purchase sheet, headed that Devot Pro is not active or that the trial has ended; otherwise it is the short Pro sheet.
  Not Now, Escape and a drag down close it the same way.
  Its contents never animate: a check in progress or a message replaces its line at once (rule 2).
  A tap while it is up raises no second sheet.
  Under the native screens the tap pushes nothing: the sheet rises in the same turn with the system's sheet motion, the haptic made ready while a locked list shows, and the grabber closes it too; nothing behind it takes a touch while it is up.
  There, when the sheet's own action unlocked writing, or a licence change unlocked it while the sheet was up and the sheet closed on its own with the system's motion, New Note pushes once the sheet has gone, never under a falling sheet.
  There a write Rust refuses although the snapshot let it through pops its screen under its cover, with nothing ever shown in it, and then the sheet rises.
  Under Reduce Motion it crossfades, as any sheet does.
- **Mac licence key sheet** (App Store builds, Settings > Get a Mac License Key): rule 3, as the detail sheet. Getting the key, the key, a failure and Copied appear in place with no motion (rule 2). Copy Key, Share and Try Again press as glass controls; Share opens the system share sheet, which rises from the bottom with its own motion.
- **Restore Purchases row:** rule 2. The row presses as any Settings row; its value changes in place to Restoring and then to the outcome.
- **Request a Refund row** (App Store builds, while Devot Pro is held): rule 2. The row presses as any Settings row; its value changes in place to Opening and then to Requested or a failure. Apple's refund sheet covers the app with Apple's motion, and a cancel leaves the row as it was.
- **Usage:** rule 2. A new period or event type replaces the figures, charts and lists at once; the period's pill moves as in any pane segmented control. Show Events opens the list at once.
- **Settings search:** rule 2. The field and results appear at once, and results change as you type.
- **Native Settings** (the native screens): the system draws it and keeps its motion.
  A pane pushes and pops with the system's navigation transition and its back swipe (rule 3), the large title folding into the bar as the list scrolls.
  A page opened from elsewhere (Enter License Key in the Pro sheet) lands over the Settings root, so Back returns there; set while the app is in the background, the stack changes without motion.
  The search field is the system's, under the large title, hidden as the list scrolls; results replace the groups as you type, with no motion of their own (rule 2), and No matching settings is the system's empty view.
  A switch is the system's toggle (rule 4); a value row pushes its own page of choices, and a choice moves the checkmark at once with the `selection` haptic (rule 4); Restore Purchases and the purchase sheet play `success` or `error` (Haptics); nothing else in Settings has a haptic.
  A setting changes before it is saved; a refused save puts the old value back at once and raises the system's alert (rule 2).
  An action row's value changes in place (rule 2), as on the web shell's Restore Purchases and Request a Refund rows.
  The Trial, Mac licence key and purchase sheets are one content-sized system sheet with its grabber, rising and following a drag with the system's motion (rule 3); when their content grows the sheet's height follows in one system animation, and content taller than the sheet scrolls inside it.
  Sync's rows change at once as its snapshot changes, with no motion of their own (rule 2), and Pair a Device lands on its pairing group without a scroll animation.
  Showing a pairing swaps the row for its QR code, code, progress and countdown at once (rule 2); the countdown ticks each second with monospaced digits, and the progress line changes in place.
  Leave, Remove, Move to iCloud, Upload Again and Move to This Account ask first in the system's alert, with Leave and Remove in the destructive style; Leave iCloud's Vault swaps its row for the recovery key field at once instead, as on the page.
  Removing a licence asks first in the system's alert, with Remove in the destructive style.
  Under Reduce Motion the system crossfades its pushes and sheets.
- **Appearance cards** (the native Appearance pane): rule 4, then rule 2.
  A colour scheme card, a theme card and a theme swatch scale to `PressableCardStyle`'s 0.97 (a swatch 0.94) over `motion.duration.quick` while pressed, and settle back on `motion.spring.phone-settle-*` on release; a theme card scales with its swatches on it.
  The choice then shows in the next frame: the scheme ring and the swatch rings and badges appear at once, with no travel and no fade, and a pick plays the `selection` haptic.
  Under Reduce Motion, or with Animations set to Off, nothing scales.
- **Glass Transparency, Gradient, Text Size and Preview Font Size** (the native Appearance pane): rule 1.
  The system slider follows the finger with a `selection` haptic per step; the glass of Devot's own views, the sample, the bars' edge, the glow or the text sample change with it, with no motion of their own.
  The value is stored when the finger lifts, or, for a step VoiceOver or Switch Control makes without a drag, once the steps settle for 400 ms.
  A value SwiftUI hands over within 400 ms after the lift is the drag's last one and is stored at once.
- **Note mode toggle** (the web shell): rule 4. The icon turns in with `bouncy` from a dip and -30 degrees. The panes crossfade as Edit and Preview says.
- **Glass control:** rule 4. Under the finger it grows to `motion.scale.phone-glass-press` over `motion.duration.phone-glass-press` on `motion.easing.phone-push`, and brightens over `motion.duration.ring`.

## Local diagrams

PlantUML and Markmap drawings replace their previous SVG at once (rule 2), as Mermaid does. Markmap layout animation, pan, zoom and folding are disabled in the static preview and exported pages.

## Stays instant

The web clipper settings' optional image-host permission prompt uses the browser's native presentation (rule 2); image progress, the saved view and Copy turning into Copied for two seconds replace what was there instantly, as other clipper states do.

Another note; another view; palette results; the editor's floating bars; Write mode's marks showing and hiding; Write mode's emoji and inline HTML drawn or shown as source; Write mode's blocks opening and folding; Write mode's tables redrawn by an edit; a pane being resized; a window's theme or appearance changing (`data-appearance-changing` turns transitions off, because WKWebView can keep half-transitioned layers when a background window changes theme); on the iPhone, a theme, a colour scheme or a Glass Transparency change in the native screens; text folding (it would animate height inside CodeMirror's measured layout).
