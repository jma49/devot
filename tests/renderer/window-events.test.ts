// @vitest-environment happy-dom
// A menu item, a deep link or an import is sent to one window; the event module's `listen` would hear
// it in every window, so the pages listen as their own window (windowEvents.ts).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sleep } from '../../src/core/sleep'
import { bridgeEvent, listen, listenHere } from '../../src/renderer/src/windowEvents'

type Handler = (event: { event: string; id: number; payload: unknown }) => void
type Listen = (event: string, handler: Handler) => Promise<() => void>

const tauri = vi.hoisted(() => ({
  own: vi.fn<Listen>(),
  any: vi.fn<Listen>(),
}))
vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: () => ({ listen: tauri.own }),
}))
vi.mock('@tauri-apps/api/event', () => ({ listen: tauri.any }))

vi.stubGlobal('DEVOT_UI_TEST', false)

afterEach(() => {
  tauri.own.mockReset()
  tauri.any.mockReset()
  vi.stubGlobal('DEVOT_UI_TEST', false)
})

const settled = () => sleep(0)
const heard = (made: typeof tauri.own) => made.mock.calls[0]![1]

it('listens on the page’s own window and stops it', async () => {
  const stop = vi.fn<() => void>()
  tauri.own.mockResolvedValue(stop)
  const handler = vi.fn<() => void>()
  const listening = listenHere('devot://show-palette', handler)
  await listening.ready
  expect(tauri.own).toHaveBeenCalledWith('devot://show-palette', handler)
  expect(tauri.any).not.toHaveBeenCalled()
  listening.stop()
  expect(stop).toHaveBeenCalledOnce()
})

it('listens to what Rust sends every window', async () => {
  const stop = vi.fn<() => void>()
  tauri.any.mockResolvedValue(stop)
  const handler = vi.fn<() => void>()
  const listening = listen('devot://plugins-changed', handler)
  await listening.ready
  expect(tauri.any).toHaveBeenCalledWith('devot://plugins-changed', handler)
  expect(tauri.own).not.toHaveBeenCalled()
  listening.stop()
  expect(stop).toHaveBeenCalledOnce()
})

it('stops a listener the cleanup came before', async () => {
  const stop = vi.fn<() => void>()
  let give: (stop: () => void) => void = () => {}
  tauri.any.mockReturnValue(new Promise((resolve) => (give = resolve)))
  const listening = listen('devot://exit-cancelled', () => {})
  listening.stop()
  await settled()
  give(stop)
  await listening.ready
  expect(listening.stopped()).toBe(true)
  expect(stop).toHaveBeenCalledOnce()
})

describe('bridgeEvent', () => {
  it('re-sends the Tauri event as the page event, its payload the detail', async () => {
    tauri.any.mockResolvedValue(() => {})
    const take = vi.fn<(detail: unknown) => void>()
    const bridge = bridgeEvent({ event: 'devot://a', pageEvent: 'devot:a' }, take)
    await bridge.ready
    const other = vi.fn<(e: Event) => void>()
    window.addEventListener('devot:a', other)
    heard(tauri.any)({ event: 'devot://a', id: 1, payload: { shown: 'en' } })
    expect(take).toHaveBeenCalledExactlyOnceWith({ shown: 'en' })
    expect(other).toHaveBeenCalledOnce()
    window.removeEventListener('devot:a', other)
    bridge.stop()
  })

  it('hears only this window when asked', async () => {
    tauri.own.mockResolvedValue(() => {})
    const bridge = bridgeEvent({ event: 'devot://b', pageEvent: 'devot:b', here: true }, () => {})
    await bridge.ready
    expect(tauri.own).toHaveBeenCalledWith('devot://b', expect.any(Function))
    expect(tauri.any).not.toHaveBeenCalled()
    bridge.stop()
  })

  it('hears the page event alone in the UI tests’ build', async () => {
    vi.stubGlobal('DEVOT_UI_TEST', true)
    const take = vi.fn<(detail: unknown) => void>()
    const bridge = bridgeEvent({ event: 'devot://c', pageEvent: 'devot:c' }, take)
    await bridge.ready
    window.dispatchEvent(new CustomEvent('devot:c', { detail: 7 }))
    window.dispatchEvent(new Event('devot:c'))
    expect(take.mock.calls).toEqual([[7], [undefined]])
    expect(tauri.any).not.toHaveBeenCalled()
    expect(tauri.own).not.toHaveBeenCalled()
    bridge.stop()
  })

  it('stops hearing both the page event and the Tauri event', async () => {
    const stop = vi.fn<() => void>()
    tauri.any.mockResolvedValue(stop)
    const take = vi.fn<(detail: unknown) => void>()
    const bridge = bridgeEvent({ event: 'devot://d', pageEvent: 'devot:d' }, take)
    await bridge.ready
    bridge.stop()
    window.dispatchEvent(new CustomEvent('devot:d'))
    expect(take).not.toHaveBeenCalled()
    expect(stop).toHaveBeenCalledOnce()
    expect(bridge.stopped()).toBe(true)
  })

  it('tells `failed` when the Tauri listener cannot be made, and still hears the page event', async () => {
    tauri.any.mockRejectedValue(new Error('E_TEST_LISTEN'))
    const failed = vi.fn<() => void>()
    const take = vi.fn<(detail: unknown) => void>()
    const bridge = bridgeEvent({ event: 'devot://e', pageEvent: 'devot:e', failed }, take)
    await expect(bridge.ready).rejects.toThrow('E_TEST_LISTEN')
    expect(failed).toHaveBeenCalledOnce()
    window.dispatchEvent(new CustomEvent('devot:e', { detail: 1 }))
    expect(take).toHaveBeenCalledExactlyOnceWith(1)
    bridge.stop()
  })
})
