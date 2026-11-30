// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { t } from '../i18n'
import { invoke } from '../ipc'
import { GrokSection } from './GrokSection'

vi.mock('../ipc', () => ({ invoke: vi.fn<() => Promise<unknown>>() }))
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.stubGlobal('DEVOT_UI_TEST', true)

test('opening the consent sheet never grants access; allowing it binds the selected book and revision', async (ctx) => {
  const host = document.createElement('div')
  const root = createRoot(host)
  ctx.onTestFinished(() => act(() => root.unmount()))
  vi.mocked(invoke).mockResolvedValue({
    kind: 'offer',
    revision: 'first',
    books: [
      { id: 'work', name: 'Work' },
      { id: 'reading', name: 'Reading' },
    ],
  })
  await act(async () => root.render(<GrokSection />))
  expect(invoke).not.toHaveBeenCalledWith('grok_consent', expect.anything())
  const select = host.querySelector('select')!
  await act(async () => {
    select.value = 'reading'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  const allow = [...host.querySelectorAll('button')].find(
    (b) => b.textContent === t('integrations.grokAllow'),
  )!
  await act(async () => allow.click())
  expect(invoke).toHaveBeenCalledWith('grok_consent', { revision: 'first', notebook: 'reading' })
})
