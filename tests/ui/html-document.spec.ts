import { changeEditorSettingsElsewhere, clipboardWrites, expect, openApp, test } from './fixtures'
import { htmlDocument, serveHtmlPage } from './htmlPage'

const PAGE = [
  '<!doctype html>',
  '<html><head><style>h1{color:rgb(200, 30, 30)}</style></head>',
  '<body><h1>Quarterly plan</h1><p id="ran">not run</p><p id="net">pending</p>',
  '<script>',
  "document.getElementById('ran').textContent = 'script ran'",
  "fetch('https://example.com/').then(() => { document.getElementById('net').textContent = 'reached' },",
  "  () => { document.getElementById('net').textContent = 'blocked' })",
  '</script></body></html>',
].join('\n')

const mode = (page: import('@playwright/test').Page, name: string) =>
  page.getByRole('group', { name: 'View mode' }).getByRole('button', { name, exact: true })

test.beforeEach(async ({ page }) => {
  await serveHtmlPage(page)
  await openApp(page)
  await page.getByRole('button', { name: 'New Note', exact: true }).click()
  await page.getByRole('textbox', { name: 'Note body' }).click()
  await page.keyboard.insertText(PAGE)
})

test('an HTML document shows as its page, running its scripts without the network', async ({
  page,
}) => {
  await mode(page, 'Page').click()
  const doc = htmlDocument(page)
  await expect(doc.getByRole('heading', { name: 'Quarterly plan' })).toHaveCSS(
    'color',
    'rgb(200, 30, 30)',
  )
  await expect(doc.locator('#ran')).toHaveText('script ran')
  await expect(doc.locator('#net')).toHaveText('blocked')
  await expect(page.locator('main .preview')).toHaveCount(0)
})

test('with Load Images from the Web off, the page loads no image from the web', async ({
  page,
}) => {
  await mode(page, 'Page').click()
  const frame = page.locator('iframe.html-page-frame')
  await expect(frame).toHaveAttribute('src', /__devot-page\/$/)
  await changeEditorSettingsElsewhere(page, { loadRemoteImages: false })
  await expect(frame).toHaveAttribute('src', /__devot-page\/local$/)
  await expect(htmlDocument(page).locator('#ran')).toHaveText('script ran')
  const policy = await page
    .frameLocator('iframe.html-page-frame')
    .locator('meta[http-equiv="Content-Security-Policy"]')
    .getAttribute('content')
  expect(policy).toContain('img-src data: blob:;')
})

test('an HTML document switches between its source, both and its page', async ({ page }) => {
  const segments = page.getByRole('group', { name: 'View mode' }).getByRole('button')
  await expect
    .poll(() => segments.evaluateAll((all) => all.map((b) => b.getAttribute('aria-label'))))
    .toEqual(['Source', 'Split', 'Page'])

  await mode(page, 'Page').click()
  await expect(htmlDocument(page).locator('#ran')).toHaveText('script ran')
  await expect(page.getByRole('textbox', { name: 'Note body' })).toBeHidden()

  await mode(page, 'Source').click()
  await expect(page.locator('.html-page')).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: 'Note body' })).toContainText('Quarterly plan')

  await mode(page, 'Split').click()
  await expect(page.getByRole('textbox', { name: 'Note body' })).toBeVisible()
  await expect(htmlDocument(page).locator('#ran')).toHaveText('script ran')
})

test('the note summary names an HTML document', async ({ page }) => {
  await expect(page.locator('.note-summary')).toContainText(/words · HTML page$/)
})

test('the page follows edits to its source', async ({ page }) => {
  await mode(page, 'Split').click()
  const doc = htmlDocument(page)
  await expect(doc.getByRole('heading', { name: 'Quarterly plan' })).toBeVisible()
  await page.getByRole('textbox', { name: 'Note body' }).click()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.insertText(PAGE.replace('Quarterly plan', 'Yearly plan'))
  await expect(doc.getByRole('heading', { name: 'Yearly plan' })).toBeVisible()
})

test('a Markdown note keeps the Markdown preview', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.insertText('# Plain note\n\n<!doctype html> later on')
  await mode(page, 'Preview').click()
  await expect(page.locator('main .preview')).toContainText('Plain note')
  await expect(page.locator('.html-page')).toHaveCount(0)
})

test('Revise over a selection copies a prompt naming the note, the selection and the change', async ({
  page,
}) => {
  await mode(page, 'Page').click()
  await htmlDocument(page).getByRole('heading', { name: 'Quarterly plan' }).selectText()
  await page.getByRole('button', { name: 'Revise', exact: true }).click()
  const field = page.getByRole('textbox', { name: 'How should it change?' })
  await expect(field).toBeFocused()
  await expect(page.locator('.revise-route')).toHaveText('Copy as Prompt')
  await field.fill('Call it the yearly plan')
  await field.press('Enter')
  await expect(page.locator('.revise-route')).toHaveText('Copied')
  const prompt = (await clipboardWrites(page)).at(-1)!
  expect(prompt).toMatch(/^Revise an HTML document in Devot \(note ID [0-9a-f-]+\)\./)
  expect(prompt).toContain('> Quarterly plan')
  expect(prompt).toContain('> Call it the yearly plan')
  expect(prompt).toContain('update_note')
  await expect(page.getByRole('button', { name: 'Revise', exact: true })).toBeVisible()
})

test('Escape takes the field back to Revise, and clearing the selection hides it', async ({
  page,
}) => {
  await mode(page, 'Page').click()
  const doc = htmlDocument(page)
  await doc.getByRole('heading', { name: 'Quarterly plan' }).selectText()
  const revise = page.getByRole('button', { name: 'Revise', exact: true })
  await revise.click()
  await page.getByRole('textbox', { name: 'How should it change?' }).press('Escape')
  await expect(page.getByRole('textbox', { name: 'How should it change?' })).toHaveCount(0)
  await expect(revise).toBeVisible()
  await doc.locator('#net').click()
  await expect(revise).toHaveCount(0)
})

test('Revise hands the change to the Claude Code conversation that wrote the page', async ({
  page,
}) => {
  await page.evaluate(() => {
    const w = window as typeof window & { devotIpcMocks?: Record<string, unknown> }
    w.devotIpcMocks = { ...w.devotIpcMocks, revise_session_find: true, revise_session_send: null }
  })
  await mode(page, 'Page').click()
  await htmlDocument(page).getByRole('heading', { name: 'Quarterly plan' }).selectText()
  await page.getByRole('button', { name: 'Revise', exact: true }).click()
  await expect(page.locator('.revise-route')).toHaveText('Claude Code Session')
  await page.getByRole('textbox', { name: 'How should it change?' }).fill('Call it the yearly plan')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox', { name: 'How should it change?' })).toHaveCount(0)
  const sent = await page.evaluate(() =>
    (
      window as typeof window & { devotIpcCalls: { cmd: string; args: { prompt: string } }[] }
    ).devotIpcCalls.filter((call) => call.cmd === 'revise_session_send'),
  )
  expect(sent).toHaveLength(1)
  expect(sent[0]!.args.prompt).toMatch(/^Revise an HTML document in Devot/)
  expect(sent[0]!.args.prompt).toContain('> Quarterly plan')
})

test('the open field leaves the selected text in view', async ({ page }) => {
  await mode(page, 'Page').click()
  const heading = htmlDocument(page).getByRole('heading', { name: 'Quarterly plan' })
  await heading.selectText()
  await page.getByRole('button', { name: 'Revise', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'How should it change?' })).toBeFocused()
  await expect
    .poll(async () => {
      const field = (await page.locator('.html-page-revise').boundingBox())!
      const text = (await heading.boundingBox())!
      return field.y + field.height <= text.y || field.y >= text.y + text.height
    })
    .toBe(true)
})

test('a redraw of the page takes away the Revise bar of the selection it replaced', async ({
  page,
}) => {
  await mode(page, 'Split').click()
  await htmlDocument(page).getByRole('heading', { name: 'Quarterly plan' }).selectText()
  const revise = page.getByRole('button', { name: 'Revise', exact: true })
  await expect(revise).toBeVisible()
  await page.getByRole('textbox', { name: 'Note body' }).click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.insertText('\n')
  await expect(revise).toHaveCount(0)
})

test('a page that sets no background stays light, so its text is readable in dark appearance', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await mode(page, 'Page').click()
  await expect(htmlDocument(page).locator('#ran')).toHaveText('script ran')
  await expect(page.frameLocator('iframe.html-page-frame').locator('iframe')).toHaveCSS(
    'background-color',
    'rgb(255, 255, 255)',
  )
})

test('an open field keeps its request when the page redraws', async ({ page }) => {
  await mode(page, 'Split').click()
  await htmlDocument(page).getByRole('heading', { name: 'Quarterly plan' }).selectText()
  await page.getByRole('button', { name: 'Revise', exact: true }).click()
  const field = page.getByRole('textbox', { name: 'How should it change?' })
  await field.fill('Call it the yearly plan')
  await page
    .getByRole('textbox', { name: 'Note body' })
    .evaluate((body: HTMLElement) => body.focus())
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.insertText('\n<p id="redrawn">redrawn</p>')
  await expect(htmlDocument(page).locator('#redrawn')).toHaveText('redrawn')
  await expect(field).toHaveValue('Call it the yearly plan')
})
