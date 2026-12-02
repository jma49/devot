import { clipboardWrites, expect, openApp, test } from './fixtures'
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
  await mode(page, 'Preview').click()
  const doc = htmlDocument(page)
  await expect(doc.getByRole('heading', { name: 'Quarterly plan' })).toHaveCSS(
    'color',
    'rgb(200, 30, 30)',
  )
  await expect(doc.locator('#ran')).toHaveText('script ran')
  await expect(doc.locator('#net')).toHaveText('blocked')
  await expect(page.locator('main .preview')).toHaveCount(0)
})

test('Write shows the page, Edit the source and Split both', async ({ page }) => {
  await mode(page, 'Write Mode').click()
  await expect(htmlDocument(page).locator('#ran')).toHaveText('script ran')
  await expect(page.getByRole('textbox', { name: 'Note body' })).toBeHidden()

  await mode(page, 'Edit').click()
  await expect(page.locator('.html-page')).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: 'Note body' })).toContainText('Quarterly plan')

  await mode(page, 'Split').click()
  await expect(page.getByRole('textbox', { name: 'Note body' })).toBeVisible()
  await expect(htmlDocument(page).locator('#ran')).toHaveText('script ran')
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

test('Copy as Prompt names the note and quotes what the reader selected', async ({ page }) => {
  await mode(page, 'Preview').click()
  const heading = htmlDocument(page).getByRole('heading', { name: 'Quarterly plan' })
  await heading.selectText()
  await expect
    .poll(async () => {
      await page.locator('.html-page-copy').click()
      return (await clipboardWrites(page)).at(-1) ?? ''
    })
    .toContain('> Quarterly plan')
  const prompt = (await clipboardWrites(page)).at(-1)!
  expect(prompt).toMatch(/^Revise the HTML document “.*” in Devot \(note ID [0-9a-f-]+\)\./)
  expect(prompt).toContain('update_note')
  await expect(page.locator('.html-page-copy')).toHaveText('Copied')
})
