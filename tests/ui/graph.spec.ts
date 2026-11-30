import { expect, test, openApp } from './fixtures'

test('a note with no links says so under its dot, not across it', async ({ page }) => {
  await openApp(page)
  await page.getByRole('button', { name: 'New Note', exact: true }).click()
  await page.getByRole('textbox', { name: 'Title' }).fill('Alone')
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('devot:show-palette')))
  const palette = page.getByRole('dialog').filter({ has: page.getByRole('combobox') })
  await palette.getByRole('combobox').first().fill('Show Graph')
  await palette.getByRole('option').first().click()
  const message = page.locator('.graph-empty')
  await expect(message).toHaveText('No notes link to or from this note yet.')
  const stage = (await page.locator('.graph-stage').boundingBox())!
  const box = (await message.boundingBox())!
  expect(box.y).toBeGreaterThanOrEqual(stage.y + stage.height / 2 + 24)
})
