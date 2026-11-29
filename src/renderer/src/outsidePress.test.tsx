// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { renderHook, unmountAll } from '../../../tests/support/render-hook'
import { useOutsidePress } from './outsidePress'

afterEach(() => {
  unmountAll()
  document.body.replaceChildren()
})

const element = () => document.body.appendChild(document.createElement('div'))
const press = (target: Element) =>
  target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))

it('calls back for a press outside the box and not for one inside it', () => {
  const [box, other] = [element(), element()]
  const inner = box.appendChild(document.createElement('span'))
  const onOutside = vi.fn<() => void>()
  renderHook(() => useOutsidePress({ current: box }, onOutside), { props: undefined })
  press(inner)
  expect(onOutside).not.toHaveBeenCalled()
  press(other)
  expect(onOutside).toHaveBeenCalledTimes(1)
})

it('hears a press its target stops from bubbling only in the capture phase', () => {
  const [box, other] = [element(), element()]
  other.addEventListener('mousedown', (e) => e.stopPropagation())
  const bubbling = vi.fn<() => void>()
  const capturing = vi.fn<() => void>()
  renderHook(() => useOutsidePress({ current: box }, bubbling), { props: undefined })
  renderHook(() => useOutsidePress({ current: box }, capturing, { capture: true }), {
    props: undefined,
  })
  press(other)
  expect(bubbling).not.toHaveBeenCalled()
  expect(capturing).toHaveBeenCalledTimes(1)
})

it('listens only while enabled', () => {
  const [box, other] = [element(), element()]
  const onOutside = vi.fn<() => void>()
  const view = renderHook(
    (enabled: boolean) => useOutsidePress({ current: box }, onOutside, { enabled }),
    { props: false },
  )
  press(other)
  expect(onOutside).not.toHaveBeenCalled()
  view.rerender(true)
  press(other)
  expect(onOutside).toHaveBeenCalledTimes(1)
  view.rerender(false)
  press(other)
  expect(onOutside).toHaveBeenCalledTimes(1)
})

it('runs the latest callback', () => {
  const [box, other] = [element(), element()]
  const [first, second] = [vi.fn<() => void>(), vi.fn<() => void>()]
  const view = renderHook((onOutside: () => void) => useOutsidePress({ current: box }, onOutside), {
    props: first,
  })
  view.rerender(second)
  press(other)
  expect(first).not.toHaveBeenCalled()
  expect(second).toHaveBeenCalledTimes(1)
})

it('stops listening when unmounted', () => {
  const [box, other] = [element(), element()]
  const onOutside = vi.fn<() => void>()
  const view = renderHook(() => useOutsidePress({ current: box }, onOutside), { props: undefined })
  view.unmount()
  press(other)
  expect(onOutside).not.toHaveBeenCalled()
})
