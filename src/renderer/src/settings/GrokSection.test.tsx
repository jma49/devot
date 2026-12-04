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

test('a successful status refresh clears a read failure but not a rejected action', async (ctx) => {
  const host = document.createElement('div')
  const root = createRoot(host)
  ctx.onTestFinished(() => act(() => root.unmount()))
  const mock = vi.mocked(invoke)
  mock.mockRejectedValueOnce(new Error('offline')).mockImplementation(async (cmd) => {
    if (cmd === 'grok_disconnect') throw new Error('offline')
    return { kind: 'bound', revision: 'a', notebook: 'Reading' }
  })
  await act(async () => root.render(<GrokSection onReviewAccess={vi.fn<() => void>()} />))
  expect(host.querySelector('[role=alert]')).not.toBeNull()
  await act(async () => {
    window.dispatchEvent(new Event('focus'))
  })
  expect(host.querySelector('[role=alert]')).toBeNull()
  await act(async () => host.querySelector('button')!.click())
  expect(host.querySelector('[role=alert]')).not.toBeNull()
})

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
  await act(async () => root.render(<GrokSection onReviewAccess={vi.fn<() => void>()} />))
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

test('missing notebook access offers permission review without granting consent', async (ctx) => {
  const host = document.createElement('div')
  const root = createRoot(host)
  ctx.onTestFinished(() => act(() => root.unmount()))
  vi.mocked(invoke).mockClear().mockResolvedValue({ kind: 'offer', revision: 'next', books: [] })
  const review = vi.fn<() => void>()
  await act(async () => root.render(<GrokSection onReviewAccess={review} />))
  const buttons = [...host.querySelectorAll('button')]
  expect(buttons.find((b) => b.textContent === t('integrations.grokAllow'))?.disabled).toBe(true)
  await act(async () =>
    buttons.find((b) => b.textContent === t('integrations.reviewAccess'))!.click(),
  )
  expect(review).toHaveBeenCalledOnce()
  expect(invoke).not.toHaveBeenCalledWith('grok_consent', expect.anything())
})

test('a bound grant says how many sealed articles wait for this Mac', async (ctx) => {
  const host = document.createElement('div')
  const root = createRoot(host)
  ctx.onTestFinished(() => act(() => root.unmount()))
  vi.mocked(invoke)
    .mockClear()
    .mockResolvedValue({ kind: 'bound', revision: 'a', notebook: 'Reading', waiting: 3 })
  await act(async () => root.render(<GrokSection onReviewAccess={vi.fn<() => void>()} />))
  expect(host.textContent).toContain('3 articles are waiting to be saved.')
  vi.mocked(invoke).mockResolvedValue({
    kind: 'bound',
    revision: 'a',
    notebook: 'Reading',
    waiting: 0,
  })
  await act(async () => {
    window.dispatchEvent(new Event('focus'))
  })
  expect(host.textContent).not.toContain('waiting to be saved')
})

test('a bound grant says when an article could not be saved', async (ctx) => {
  const host = document.createElement('div')
  const root = createRoot(host)
  ctx.onTestFinished(() => act(() => root.unmount()))
  vi.mocked(invoke).mockClear().mockResolvedValue({
    kind: 'bound',
    revision: 'a',
    notebook: 'Reading',
    waiting: 1,
    failed: true,
  })
  await act(async () => root.render(<GrokSection onReviewAccess={vi.fn<() => void>()} />))
  expect(host.textContent).toContain('An article could not be saved.')
  vi.mocked(invoke).mockResolvedValue({
    kind: 'bound',
    revision: 'a',
    notebook: 'Reading',
    waiting: 0,
    failed: false,
  })
  await act(async () => {
    window.dispatchEvent(new Event('focus'))
  })
  expect(host.textContent).not.toContain('could not be saved')
})

test('a build without the Grok gateway says it cannot connect instead of showing nothing', async (ctx) => {
  const host = document.createElement('div')
  const root = createRoot(host)
  ctx.onTestFinished(() => act(() => root.unmount()))
  vi.mocked(invoke).mockResolvedValue({ kind: 'unavailable' })
  await act(async () => root.render(<GrokSection onReviewAccess={vi.fn<() => void>()} />))
  expect(host.textContent).toContain(t('integrations.grokUnavailable'))
  expect(host.querySelector('button')).toBeNull()
})
