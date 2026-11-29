// A quit that is called off after a window had already answered: Rust sends `devot://exit-cancelled`
// with the quit's round, and every window starts its Markdown mirror again, since answering had
// stopped it (A039).
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { listenExitCancelled, EXIT_CANCELLED_EVENT } from '../../src/renderer/src/exitCancelled'

const tauri = vi.hoisted(() => ({
  listen:
    vi.fn<(event: string, handler: (event: { payload: unknown }) => void) => Promise<() => void>>(),
}))

vi.mock('@tauri-apps/api/event', () => ({ listen: tauri.listen }))

afterEach(() => {
  vi.unstubAllGlobals()
  tauri.listen.mockReset()
})

describe('listenExitCancelled', () => {
  it('starts the window again when a held quit is called off, under the event name Rust sends', async () => {
    const stop = vi.fn<() => void>()
    tauri.listen.mockResolvedValue(stop)
    const restart = vi.fn<(round: number) => void>()

    const listening = listenExitCancelled(restart)
    await listening.ready
    const rust = readFileSync('src-tauri/src/exit.rs', 'utf8')
    const sent = /EXIT_CANCELLED_EVENT: &str = "([^"]+)"/.exec(rust)?.[1]
    expect(sent).toBe(EXIT_CANCELLED_EVENT)
    expect(tauri.listen).toHaveBeenCalledWith(sent, expect.any(Function))
    tauri.listen.mock.calls[0]![1]({ payload: { round: 2 } })
    expect(restart).toHaveBeenCalledExactlyOnceWith(2)
    listening.stop()
    expect(stop).toHaveBeenCalledOnce()
  })

  it('restarts nothing for an event without a round', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    tauri.listen.mockResolvedValue(() => {})
    const restart = vi.fn<(round: number) => void>()

    await listenExitCancelled(restart).ready
    tauri.listen.mock.calls[0]![1]({ payload: null })
    expect(restart).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith('W_EXIT_ROUND_MISSING')
    warn.mockRestore()
  })

  it('is still ready, and stops nothing, when the event cannot be heard, so the window still runs', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    tauri.listen.mockRejectedValue(new Error('E_TEST_LISTEN'))
    const restart = vi.fn<() => void>()

    const listening = listenExitCancelled(restart)
    await listening.ready
    expect(() => listening.stop()).not.toThrow()
    expect(restart).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith('W_EXIT_CANCELLED_LISTEN_FAILED')
    warn.mockRestore()
  })
})
