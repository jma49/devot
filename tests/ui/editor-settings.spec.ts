import type { Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import {
  changeEditorSettingsElsewhere,
  expect,
  test,
  openApp,
  openSettings,
  reloadApp,
} from './fixtures'

// Rust sends `devot://editor-settings-changed` to every window; the page re-sends it as
// `devot:editor-settings-changed`, which these tests send to stand in for a change from the Settings window.

const body = (page: Page) => page.getByRole('textbox', { name: 'Note body' })
const content = (page: Page) => page.locator('.cm-content')
const scroller = (page: Page) => page.locator('.cm-scroller')
/** toHaveText would collapse the indent. */
const lineText = (page: Page, n: number) =>
  page
    .locator('.cm-line')
    .nth(n)
    .evaluate((el) => el.textContent)

async function newNote(page: Page, text: string) {
  await page.getByRole('button', { name: 'New Note', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue('')
  await body(page).click()
  await page.keyboard.insertText(text)
}

const changed = changeEditorSettingsElsewhere

const setCalls = (page: Page) =>
  page.evaluate(() =>
    window.devotIpcCalls.filter((c) => c.cmd === 'editor_settings_set').map((c) => c.args['patch']),
  )

const markEditor = (page: Page) =>
  page.locator('.cm-editor').evaluate((el) => (el.dataset['probe'] = '1'))

test.beforeEach(async ({ page }) => {
  await openApp(page)
})

test('the editor starts with the stored settings', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window
    w.devotEditorRevision = 4
    w.devotEditorSettings = { lineNumbers: false, fontSize: 17, spellCheck: true }
  })
  await page.reload()
  await newNote(page, 'alpha')
  await expect(page.locator('.cm-lineNumbers')).toHaveCount(0)
  await expect(content(page)).toHaveCSS('font-size', '17px')
  await expect(content(page)).toHaveAttribute('spellcheck', 'true')
})

test('the defaults give the editor room', async ({ page }) => {
  await newNote(page, 'alpha\n\tbeta')
  await expect(page.locator('.cm-lineNumbers')).toHaveCount(0)
  await expect(page.locator('.cm-activeLine')).toHaveCount(0)
  await expect(content(page)).toHaveClass(/cm-lineWrapping/)
  await expect(content(page)).toHaveCSS('font-size', '13px')
  await expect(content(page)).toHaveAttribute('spellcheck', 'true')
  await expect(content(page)).toHaveCSS('max-width', 'none')
  await expect(content(page)).toHaveCSS('tab-size', '2')
  await expect(scroller(page)).toHaveCSS('line-height', '19.5px')
  await expect(scroller(page)).toHaveCSS('font-family', /SF Mono|ui-monospace|Menlo|monospace/)
})

test('tints the active line and its number only while the editor has the keyboard', async ({
  page,
}) => {
  await changed(page, { lineNumbers: true, highlightActiveLine: true })
  await newNote(page, 'alpha\nbeta')
  const line = page.locator('.cm-activeLine')
  const number = page.locator('.cm-lineNumbers .cm-activeLineGutter')
  await expect(line).toHaveCount(1)
  await expect
    .poll(() => line.evaluate((el) => getComputedStyle(el).backgroundColor))
    .not.toBe('rgba(0, 0, 0, 0)')
  await page.getByRole('textbox', { name: 'Title' }).click()
  await expect
    .poll(() => line.evaluate((el) => getComputedStyle(el).backgroundColor))
    .toBe('rgba(0, 0, 0, 0)')
  await expect
    .poll(() => number.evaluate((el) => getComputedStyle(el).backgroundColor))
    .toBe('rgba(0, 0, 0, 0)')
})

test('a change from another window applies to the open editor at once', async ({ page }) => {
  await newNote(page, 'alpha\n\tbeta')
  await markEditor(page)
  await changed(page, {
    lineNumbers: false,
    lineWrapping: 'off',
    readableWidth: true,
    fontSize: 20,
    fontFamily: 'menlo',
    lineHeight: 2,
    indentUnit: 'tab',
    tabWidth: 8,
    listMarker: '*',
    spellCheck: true,
    highlightActiveLine: false,
  })
  await expect(page.locator('.cm-gutters')).toHaveCount(0)
  await expect(page.locator('.cm-activeLine')).toHaveCount(0)
  await expect(content(page)).not.toHaveClass(/cm-lineWrapping/)
  // Only wrapped lines keep to the readable width.
  await expect(content(page)).toHaveCSS('max-width', 'none')
  await expect(content(page)).toHaveCSS('font-size', '20px')
  await expect(scroller(page)).toHaveCSS('font-family', /^Menlo/)
  await expect(scroller(page)).toHaveCSS('line-height', '40px')
  await expect(content(page)).toHaveCSS('tab-size', '8')
  await expect(content(page)).toHaveAttribute('spellcheck', 'true')
  // The same editor, reconfigured, with the text and the keyboard focus kept.
  await expect(page.locator('.cm-editor')).toHaveAttribute('data-probe', '1')
  await expect(body(page)).toBeFocused()
  await expect(body(page)).toContainText('alpha')

  await changed(page, { readableWidth: true })
  await expect(content(page)).toHaveCSS('max-width', '740px')
  await expect(page.locator('.cm-editor')).toHaveAttribute('data-probe', '1')

  await changed(page, { lineNumbers: true })
  await expect(page.locator('.cm-lineNumbers')).toHaveCount(1)
  await expect(page.locator('.cm-activeLine')).toHaveCount(0)
  await expect(content(page)).toHaveClass(/cm-lineWrapping/)
  await expect(content(page)).toHaveCSS('max-width', 'none')
  await expect(content(page)).toHaveCSS('font-size', '13px')
  await expect(content(page)).toHaveAttribute('spellcheck', 'true')
  await expect(page.locator('.cm-editor')).toHaveAttribute('data-probe', '1')
})

test('new list items take the list marker, and indenting takes the indent unit', async ({
  page,
}) => {
  await changed(page, { listMarker: '*', indentUnit: 'tab' })
  await newNote(page, 'alpha')
  await page.keyboard.press('ControlOrMeta+Shift+KeyL')
  await expect.poll(() => lineText(page, 0)).toBe('* alpha')
  await page.keyboard.press('Tab')
  await expect.poll(() => lineText(page, 0)).toBe('\t* alpha')

  // A line that becomes an item later takes the marker set then.
  await changed(page, { listMarker: '-', indentUnit: 'spaces4' })
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.insertText('\n\nbeta')
  await page.keyboard.press('ControlOrMeta+Shift+KeyL')
  await expect.poll(() => lineText(page, 2)).toBe('- beta')
  await page.keyboard.press('Tab')
  await expect.poll(() => lineText(page, 2)).toBe('    - beta')
})

test('Cmd+= and Cmd+- change the font size, and Cmd+0 resets it', async ({ page }) => {
  await newNote(page, 'alpha')
  await markEditor(page)
  await page.keyboard.press('Meta+Equal')
  await expect(content(page)).toHaveCSS('font-size', '14px')
  await page.keyboard.press('Meta+Shift+Equal')
  await expect(content(page)).toHaveCSS('font-size', '15px')
  await page.keyboard.press('Meta+Minus')
  await expect(content(page)).toHaveCSS('font-size', '14px')
  await page.keyboard.press('Meta+Digit0')
  await expect(content(page)).toHaveCSS('font-size', '13px')
  expect(await setCalls(page)).toEqual([
    { fontSize: 14 },
    { fontSize: 15 },
    { fontSize: 14 },
    { fontSize: 13 },
  ])
  await expect(page.locator('.cm-editor')).toHaveAttribute('data-probe', '1')
  await page.keyboard.type('!')
  await expect(body(page)).toContainText('alpha!')
})

/** Holds `editor_settings_set` answers until `release`; Rust's event waits until `announce`. */
const holdAnswers = (page: Page) =>
  page.evaluate(() => {
    const w = window
    w.devotHeld = []
    w.devotIpcMocks = {
      ...w.devotIpcMocks,
      editor_settings_set: (args: { patch: object }) => {
        w.devotEditorSettings = { ...w.devotEditorSettings, ...args.patch }
        w.devotEditorRevision = (w.devotEditorRevision ?? 0) + 1
        const next = { revision: w.devotEditorRevision, settings: w.devotEditorSettings }
        return new Promise((resolve) => {
          w.devotHeld.push({
            answer: () => resolve(next),
            event: () =>
              w.dispatchEvent(new w.CustomEvent('devot:editor-settings-changed', { detail: next })),
          })
        })
      },
    }
  })

const release = (page: Page, n: number) =>
  page.evaluate((i) => {
    window.devotHeld[i]!.answer()
  }, n - 1)

const announce = (page: Page, n: number) =>
  page.evaluate((i) => {
    window.devotHeld[i]!.event()
  }, n - 1)

/** Reads the size as it is now, without waiting. */
const fontSizeNow = (page: Page) =>
  content(page).evaluate((el) => window.getComputedStyle(el).fontSize)

test('quick presses all count, whatever order the answers come in', async ({ page }) => {
  await newNote(page, 'alpha')
  await holdAnswers(page)
  // Three presses before any answer: each steps from the size shown.
  await page.keyboard.press('Meta+Equal')
  await page.keyboard.press('Meta+Equal')
  await page.keyboard.press('Meta+Equal')
  expect(await fontSizeNow(page)).toBe('16px')
  expect(await setCalls(page)).toEqual([{ fontSize: 14 }])

  // The first answer arrives before its event; the size shown stays.
  await release(page, 1)
  await expect.poll(() => setCalls(page)).toEqual([{ fontSize: 14 }, { fontSize: 15 }])
  expect(await fontSizeNow(page)).toBe('16px')
  await release(page, 2)
  await expect
    .poll(() => setCalls(page))
    .toEqual([{ fontSize: 14 }, { fontSize: 15 }, { fontSize: 16 }])
  expect(await fontSizeNow(page)).toBe('16px')
  // The last event arrives before its answer, then the older events, last first.
  await announce(page, 3)
  expect(await fontSizeNow(page)).toBe('16px')
  await release(page, 3)
  expect(await fontSizeNow(page)).toBe('16px')
  await announce(page, 2)
  expect(await fontSizeNow(page)).toBe('16px')
  await announce(page, 1)
  expect(await fontSizeNow(page)).toBe('16px')
  await page.waitForTimeout(200)
  expect(await fontSizeNow(page)).toBe('16px')
  expect(await setCalls(page)).toHaveLength(3)
})

test('an answer older than a change made elsewhere changes nothing', async ({ page }) => {
  await newNote(page, 'alpha')
  await holdAnswers(page)
  await page.keyboard.press('Meta+Equal')
  await expect.poll(() => setCalls(page)).toEqual([{ fontSize: 14 }])
  expect(await fontSizeNow(page)).toBe('14px')
  // Another window stores a size after this change was stored (revision 2).
  await changed(page, { fontSize: 20 })
  expect(await fontSizeNow(page)).toBe('14px')
  // This window's answer (revision 1) arrives late: the newer size stays.
  await release(page, 1)
  await expect(content(page)).toHaveCSS('font-size', '20px')
  await announce(page, 1)
  await page.waitForTimeout(200)
  expect(await fontSizeNow(page)).toBe('20px')
})

test('the font size stops at its limits', async ({ page }) => {
  await changed(page, { fontSize: 32 })
  await newNote(page, 'alpha')
  await page.keyboard.press('Meta+Equal')
  await expect(content(page)).toHaveCSS('font-size', '32px')
  expect(await setCalls(page)).toEqual([])
  await changed(page, { fontSize: 10 })
  await page.keyboard.press('Meta+Minus')
  await expect(content(page)).toHaveCSS('font-size', '10px')
  expect(await setCalls(page)).toEqual([])
})

test('the font size commands are in the command palette', async ({ page }) => {
  await page.keyboard.press('Meta+KeyK')
  const palette = page.getByRole('dialog', { name: 'Command Palette' })
  await palette.getByRole('combobox', { name: 'Command Palette' }).fill('font size')
  await expect(palette.getByRole('option', { name: /Increase Font Size/ })).toContainText('⌘=')
  await expect(palette.getByRole('option', { name: /Decrease Font Size/ })).toContainText('⌘-')
  await palette.getByRole('option', { name: /Increase Font Size/ }).click()
  await expect.poll(() => setCalls(page)).toEqual([{ fontSize: 14 }])
})

test('turning Toolbar off hides the selection toolbar', async ({ page }) => {
  await newNote(page, 'alpha beta')
  await page.keyboard.press('ControlOrMeta+a')
  const toolbar = page.getByRole('toolbar', { name: 'Format' })
  await expect(toolbar).toBeVisible()
  await changed(page, { toolbar: false })
  await expect(toolbar).toBeHidden()
  await changed(page, { toolbar: true })
  await page.keyboard.press('ControlOrMeta+a')
  await expect(toolbar).toBeVisible()
})

const rows = (page: Page, text: string) =>
  page
    .locator('.cm-line', { hasText: text })
    .first()
    .evaluate((el) => {
      const lineHeight = parseFloat(getComputedStyle(el).lineHeight)
      const range = document.createRange()
      range.selectNodeContents(el)
      return Math.round(range.getBoundingClientRect().height / lineHeight)
    })

const LONG_CELL = 'cell '.repeat(80).trim()
const TABLE = ['| a | b |', '| - | - |', `| ${LONG_CELL} | end |`].join('\n')

test('unwrap at cursor keeps the table under the caret on one line per row', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 })
  await newNote(page, `Prose before.\n\n${TABLE}\n\nProse after.`)
  // The default mode. The caret is after the table: the long row wraps.
  await expect(content(page)).toHaveClass(/cm-lineWrapping/)
  await expect.poll(() => rows(page, 'end |')).toBeGreaterThan(1)
  await expect(page.locator('.cm-line.cm-unwrap')).toHaveCount(0)

  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expect(page.locator('.cm-line.cm-unwrap')).toHaveCount(3)
  await expect.poll(() => rows(page, 'end |')).toBe(1)
  const widths = await page
    .locator('.cm-line.cm-unwrap')
    .evaluateAll((lines) => lines.map((l) => Math.round(l.getBoundingClientRect().width)))
  expect(new Set(widths).size).toBe(1)

  await page.keyboard.press('ControlOrMeta+End')
  await expect(page.locator('.cm-line.cm-unwrap')).toHaveCount(0)
  await expect.poll(() => rows(page, 'end |')).toBeGreaterThan(1)
})

test('prose only never wraps code blocks and tables, wherever the caret is', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 })
  await newNote(
    page,
    `Prose ${LONG_CELL}.\n\n${TABLE}\n\n\`\`\`\nconst x = '${LONG_CELL}'\n\`\`\`\n\nEnd.`,
  )
  await changed(page, { lineWrapping: 'prose' })
  await expect(page.locator('.cm-line.cm-unwrap')).toHaveCount(6)
  await expect.poll(() => rows(page, 'end |')).toBe(1)
  await expect.poll(() => rows(page, 'const x')).toBe(1)
  await expect.poll(() => rows(page, 'Prose cell')).toBeGreaterThan(1)

  await changed(page, { lineWrapping: 'all' })
  await expect(page.locator('.cm-line.cm-unwrap')).toHaveCount(0)
  await expect.poll(() => rows(page, 'end |')).toBeGreaterThan(1)
})

test('with the reading width an unwrapped table scrolls inside the column', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 700 })
  await newNote(page, `Prose before.\n\n${TABLE}\n\nProse after.`)
  await changed(page, { lineWrapping: 'prose', readableWidth: true })
  await expect(page.locator('.cm-line.cm-unwrap')).toHaveCount(3)
  const box = await content(page).evaluate((el) => ({
    scrolls: el.scrollWidth > el.clientWidth,
    overflowX: getComputedStyle(el).overflowX,
    right: el.getBoundingClientRect().right,
    editorRight: el.closest('.cm-scroller')!.getBoundingClientRect().right,
  }))
  expect(box.overflowX).toBe('auto')
  expect(box.scrolls).toBe(true)
  // The column stays inside the editor: nothing reaches into the margin.
  expect(box.right).toBeLessThanOrEqual(box.editorRight)
})

test('the caret line keeps its place on screen when its block unwraps', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 })
  const filler = Array.from({ length: 60 }, (_, i) => `Line ${i}`).join('\n')
  const code = Array.from({ length: 4 }, (_, i) => `code${i} ${LONG_CELL}`).join('\n')
  await newNote(page, `${filler}\n\n\`\`\`\n${code}\n\`\`\`\nlast`)
  await page.keyboard.press('ControlOrMeta+End')
  const fence = page.locator('.cm-line.cm-codeblock-closing')
  const before = await fence.evaluate((el) => el.getBoundingClientRect().top)
  await page.keyboard.press('ArrowUp')
  await expect(page.locator('.cm-line.cm-unwrap')).toHaveCount(6)
  await expect.poll(() => rows(page, 'code0')).toBe(1)
  await expect
    .poll(async () =>
      Math.abs((await fence.evaluate((el) => el.getBoundingClientRect().top)) - before),
    )
    .toBeLessThan(2)
})

test('typing at the end of a long unwrapped line keeps the caret inside the column', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1400, height: 700 })
  await newNote(page, `\`\`\`\nconst x = '${LONG_CELL}${LONG_CELL}'\n\`\`\``)
  await changed(page, { lineWrapping: 'prose', readableWidth: true })
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('End')
  await page.keyboard.type('!')
  // The drawn cursor: the document's selection only reaches the editor's
  // shadow host, not the caret inside it.
  await expect.poll(() => content(page).evaluate((el) => el.scrollLeft > 0)).toBe(true)
  await expect
    .poll(async () => {
      const caret = (await page.locator('.cm-cursor-primary').boundingBox())!
      const box = (await content(page).boundingBox())!
      // At the line's end the column is scrolled as far as it goes, so the
      // caret sits on its right edge: its left side is what must be inside.
      return caret.x >= box.x && caret.x <= box.x + box.width
    })
    .toBe(true)
})

test('the line numbers sit on the pane itself unless lines do not wrap', async ({ page }) => {
  await newNote(page, 'alpha')
  await changed(page, { lineNumbers: true, lineWrapping: 'prose' })
  await expect(page.locator('.cm-gutters')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await changed(page, { lineNumbers: true, lineWrapping: 'off' })
  await expect(page.locator('.cm-gutters')).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
})
test('Vim settings enable normal and insert modes and reconfigure the live editor', async ({
  page,
}) => {
  await openSettings(page, 'Editing')
  const toggle = page.getByRole('switch', { name: 'Vim Mode', exact: true })
  await expect(toggle).not.toBeChecked()
  await toggle.click()
  await expect(toggle).toBeChecked()
  await expect.poll(() => page.evaluate(() => window.devotEditorSettings?.['vimMode'])).toBe(true)
  const shots = process.env['DEVOT_VIM_SHOTS']
  if (shots) {
    await mkdir(shots, { recursive: true })
    await page.screenshot({ path: `${shots}/settings-vim-on.png` })
  }
  const stored = await page.evaluate(() => window.devotEditorSettings)
  await page.addInitScript((settings) => {
    window.devotEditorSettings = settings
  }, stored)
  await openApp(page)
  await page.getByRole('button', { name: 'New Note', exact: true }).click()
  await page.getByRole('textbox', { name: 'Title' }).fill('Vim keyboard editing')
  await expect(page.locator('.cm-scroller')).toHaveClass(/cm-vimMode/)
  await expect(page.locator('.vim-mode')).toHaveText('NORMAL')
  const noteBody = page.getByRole('textbox', { name: 'Note body' })
  await noteBody.click()
  await page.keyboard.press('i')
  await expect(page.locator('.vim-mode')).toHaveText('INSERT')
  await page.keyboard.type('First line to delete\nKeep this line\nVim commands edit this note')
  await page.keyboard.press('Escape')
  await page.keyboard.type('gg')
  await expect(page.locator('.vim-mode')).toHaveText('NORMAL')
  await expect(page.locator('.editor-counts')).toContainText('Words 12')
  await expect(page.locator('.note-summary')).toContainText('12 words')
  await expect(page.locator('.row-excerpt')).toContainText('First line to delete')
  await expect(page.locator('.cm-fat-cursor').first()).toBeVisible()
  if (shots) await page.screenshot({ path: `${shots}/vim-normal-mode.png` })
  await page.keyboard.press('x')
  await expect(noteBody).toContainText('irst line to delete')
  await page.keyboard.type('dd')
  await expect(noteBody).not.toContainText('line to delete')
  await page.keyboard.press('i')
  await expect(page.locator('.vim-mode')).toHaveText('INSERT')
  await page.keyboard.type('Edited with Vim: ')
  await expect(page.locator('.editor-counts')).toContainText('Words 11')
  await expect(page.locator('.note-summary')).toContainText('11 words')
  await expect(page.locator('.row-excerpt')).toContainText('Edited with Vim: Keep this line')
  if (shots) await page.screenshot({ path: `${shots}/vim-insert-mode.png` })
  await page.keyboard.press('Escape')
  await expect(noteBody).toContainText('Edited with Vim: Keep this line')
  await expect(page.locator('.editor-counts')).toContainText('Words 11')
  await expect(page.locator('.note-summary')).toContainText('11 words')
  await expect(page.locator('.row-excerpt')).toContainText('Edited with Vim: Keep this line')
  await expect(page.locator('.vim-mode')).toHaveText('NORMAL')
  if (shots) await page.screenshot({ path: `${shots}/vim-after-edit.png` })
  await page.keyboard.press('v')
  await expect(page.locator('.vim-mode')).toHaveText('VISUAL')
  await page.keyboard.press('Escape')
  await page.locator('.cm-editor').evaluate((el) => {
    el.dataset['vimProbe'] = 'same'
  })
  await changeEditorSettingsElsewhere(page, { vimMode: false })
  await expect(page.locator('.cm-fat-cursor')).toHaveCount(0)
  await expect(page.locator('.vim-mode')).toHaveCount(0)
  await page.keyboard.type('xi')
  await expect(noteBody).toContainText('xi')
  await expect(page.locator('.cm-editor')).toHaveAttribute('data-vim-probe', 'same')
})

test('ordinary typing also settles counts and the note list preview after an edit', async ({
  page,
}) => {
  await newNote(page, '')
  await page.getByRole('textbox', { name: 'Title' }).fill('Ordinary keyboard editing')
  await body(page).click()
  await page.keyboard.type('First line to delete\nKeep this line\nVim commands edit this note')
  await expect(page.locator('.editor-counts')).toContainText('Words 12')
  await expect(page.locator('.note-summary')).toContainText('12 words')
  await expect(page.locator('.row-excerpt')).toContainText('First line to delete')
  await page.locator('.cm-line').first().click()
  await page.keyboard.press('Home')
  await page.keyboard.press('Shift+End')
  await page.keyboard.press('Delete')
  await page.keyboard.press('Delete')
  await page.keyboard.type('Edited with Vim: ')
  await expect(page.locator('.editor-counts')).toContainText('Words 11')
  await expect(page.locator('.note-summary')).toContainText('11 words')
  await expect(page.locator('.row-excerpt')).toContainText('Edited with Vim: Keep this line')
})

test('Vim half-page and centering commands scroll the note viewport', async ({ page }) => {
  await newNote(page, Array.from({ length: 200 }, (_, i) => `Line ${i + 1}`).join('\n'))
  await changed(page, { vimMode: true })
  await expect(page.locator('.vim-mode')).toHaveText('NORMAL')
  await body(page).click()
  await page.keyboard.type('gg')
  const viewport = page.locator('.editor-scroll')
  await expect.poll(() => viewport.evaluate((el) => el.scrollTop)).toBeLessThan(3)
  const height = await viewport.evaluate((el) => el.clientHeight)
  await page.keyboard.press('Control+d')
  await expect.poll(() => viewport.evaluate((el) => el.scrollTop)).toBeGreaterThan(height / 3)
  await page.keyboard.press('Control+u')
  await expect.poll(() => viewport.evaluate((el) => el.scrollTop)).toBeLessThan(3)
  await page.keyboard.type('100G')
  await expect(page.locator('.cm-line').filter({ hasText: /^Line 100$/ })).toBeInViewport()
  await page.keyboard.type('zz')
  await expect
    .poll(async () => {
      const caret = await page.locator('.cm-fat-cursor').first().boundingBox()
      const box = await viewport.boundingBox()
      return caret && box ? Math.abs(caret.y - (box.y + box.height / 2)) : Infinity
    })
    .toBeLessThan(40)
})

async function vimNote(page: Page, text: string) {
  await newNote(page, text)
  await changed(page, { vimMode: true })
  await expect(page.locator('.vim-mode')).toHaveText('NORMAL')
  await page.keyboard.type('0')
}

test('a failed ex command leaves the keyboard in the note', async ({ page }) => {
  await vimNote(page, 'abc')
  await page.keyboard.type(':wq')
  await page.keyboard.press('Enter')
  await expect(page.locator('.cm-vim-panel')).toContainText(':wq')
  await page.keyboard.press('x')
  await expect(body(page)).toHaveText('bc')
})

test('Tab right after Escape stays in the note outside insert mode', async ({ page }) => {
  await vimNote(page, 'abcd')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Tab')
  await page.keyboard.press('x')
  await expect(body(page)).toHaveText('bcd')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('x')
  await expect(body(page)).toHaveText('cd')
  await expect(page.locator('.vim-mode')).toHaveText('NORMAL')
})

test('Tab still indents a list item in insert mode', async ({ page }) => {
  await vimNote(page, '- one\n- two')
  await page.keyboard.type('jA')
  await expect(page.locator('.vim-mode')).toHaveText('INSERT')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Escape')
  await expect(page.locator('.cm-line').nth(1)).toHaveText(/^\s+- two$/)
})

test('the undo shortcut outside insert mode undoes like u and stays in normal mode', async ({
  page,
}) => {
  await vimNote(page, 'abc')
  await page.keyboard.press('x')
  await page.keyboard.press('x')
  await expect(body(page)).toHaveText('c')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(body(page)).toHaveText('bc')
  await expect(page.locator('.vim-mode')).toHaveText('NORMAL')
  await page.keyboard.press('u')
  await expect(body(page)).toHaveText('abc')
  await page.keyboard.press('v')
  await expect(page.locator('.vim-mode')).toHaveText('VISUAL')
  await page.keyboard.press('ControlOrMeta+Shift+Z')
  await expect(body(page)).toHaveText('bc')
  await expect(page.locator('.vim-mode')).toHaveText('NORMAL')
})

// An input method commits full-width punctuation itself, past Vim's keys; outside insert mode it is the Vim key.
test('punctuation an input method commits outside insert mode is a Vim key, not text', async ({
  page,
}) => {
  await vimNote(page, 'a,b,c')
  const commit = (data: string) =>
    page.locator('.cm-content').evaluate((el, value) => {
      el.dispatchEvent(
        new InputEvent('beforeinput', {
          inputType: 'insertText',
          data: value,
          bubbles: true,
          cancelable: true,
        }),
      )
    }, data)
  await commit('\uff0c')
  await expect(body(page)).toHaveText('a,b,c')
  // f, then the full-width comma, finds the next comma.
  await page.keyboard.type('f')
  await commit('\uff0c')
  await page.keyboard.press('x')
  await expect(body(page)).toHaveText('ab,c')
  await expect(page.locator('.vim-mode')).toHaveText('NORMAL')
})

test('"+p pastes the system clipboard through the app, without the page asking', async ({
  page,
}) => {
  await vimNote(page, 'ab')
  await page.evaluate(() => {
    const w = window
    w.devotIpcMocks = { ...w.devotIpcMocks, clipboard_read_text: 'XY' }
  })
  await page.keyboard.type('"+p')
  await expect(body(page)).toHaveText('aXYb')
  await expect
    .poll(() => page.evaluate(() => window.devotIpcCalls.map((c) => c.cmd)))
    .toContain('clipboard_read_text')
})

test('outside insert mode an input method can still answer r, and drops and corrections pass', async ({
  page,
}) => {
  await vimNote(page, 'abc')
  const input = (inputType: string, data: string | null) =>
    page.locator('.cm-content').evaluate(
      (el, [type, value]) => {
        const event = new InputEvent('beforeinput', {
          inputType: type,
          data: value,
          bubbles: true,
          cancelable: true,
        })
        el.dispatchEvent(event)
        return event.defaultPrevented
      },
      [inputType, data] as const,
    )
  await page.keyboard.type('r')
  expect(await input('insertText', '\u4e2d')).toBe(true)
  await expect(body(page)).toHaveText('\u4e2dbc')
  // Dropping an image or text, and taking a spelling correction, are not Vim keys.
  expect(await input('insertFromDrop', null)).toBe(false)
  expect(await input('insertReplacementText', null)).toBe(false)
  await expect(page.locator('.vim-mode')).toHaveText('NORMAL')
})

test('"+p says so when the clipboard cannot be read, and changes nothing', async ({ page }) => {
  await vimNote(page, 'ab')
  await page.evaluate(() => {
    const w = window
    w.devotIpcMocks = { ...w.devotIpcMocks, clipboard_read_text: { error: 'E_CLIPBOARD_READ' } }
  })
  await page.keyboard.type('"+p')
  await expect(page.locator('.cm-vim-message')).toHaveText('Could not read the clipboard.')
  await expect(body(page)).toHaveText('ab')
})

test('"+p drops the clipboard when the caret moved while it was read', async ({ page }) => {
  await vimNote(page, 'ab')
  await page.evaluate(() => {
    const w = window as typeof window & { releaseClipboard?: () => void }
    let answer = () => {}
    const held = new Promise<string>((resolve) => (answer = () => resolve('XY')))
    w.releaseClipboard = () => answer()
    w.devotIpcMocks = { ...w.devotIpcMocks, clipboard_read_text: () => held }
  })
  await page.keyboard.type('"+p')
  await page.keyboard.type('l')
  await page.evaluate(() =>
    (window as typeof window & { releaseClipboard: () => void }).releaseClipboard(),
  )
  await page.keyboard.type('x')
  await expect(body(page)).toHaveText('a')
})

test.describe('on macOS', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel' })
    })
    await reloadApp(page)
  })

  test('Control editing keys do not change the note outside insert mode', async ({ page }) => {
    await vimNote(page, 'abcd')
    await page.keyboard.type('ll')
    for (const key of ['Control+h', 'Control+k', 'Control+t', 'Control+d', 'Control+o']) {
      await page.keyboard.press(key)
      await page.keyboard.press('Escape')
    }
    await expect(page.locator('.vim-mode')).toHaveText('NORMAL')
    // A later key settles after the ones before it, so the note is read only once they have all run.
    await page.keyboard.press('x')
    await expect(body(page)).toHaveText(/^[abcd]{3}$/)
    await page.keyboard.press('u')
    await expect(body(page)).toHaveText('abcd')
    await page.keyboard.type('0a')
    await page.keyboard.press('Control+k')
    await expect(body(page)).toHaveText('a')
  })
})
