// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { renderHook, unmountAll } from '../../../tests/support/render-hook'
import { createStore } from './store'

afterEach(unmountAll)

it('reads the initial value and the last one set', () => {
  const store = createStore(1)
  expect(store.get()).toBe(1)
  store.set(2)
  expect(store.get()).toBe(2)
})

it('tells subscribers of a change but not of the same value', () => {
  const store = createStore<object>({})
  const listener = vi.fn<() => void>()
  store.subscribe(listener)
  const next = {}
  store.set(next)
  store.set(next)
  expect(listener).toHaveBeenCalledTimes(1)
  store.set({})
  expect(listener).toHaveBeenCalledTimes(2)
})

it('treats NaN as unchanged and an equal but new array as a change', () => {
  const store = createStore<number | readonly string[]>(Number.NaN)
  const listener = vi.fn<() => void>()
  store.subscribe(listener)
  store.set(Number.NaN)
  expect(listener).not.toHaveBeenCalled()
  store.set([])
  expect(listener).toHaveBeenCalledTimes(1)
})

it('stops telling a subscriber that left, even while a change is being told', () => {
  const store = createStore(0)
  const first = vi.fn<() => void>(() => stop())
  const second = vi.fn<() => void>()
  const stop = store.subscribe(first)
  store.subscribe(second)
  store.set(1)
  store.set(2)
  expect(first).toHaveBeenCalledTimes(1)
  expect(second).toHaveBeenCalledTimes(2)
})

it('renders a component again when the value changes', () => {
  const store = createStore('a')
  const result = renderHook(() => store.use(), { props: undefined })
  expect(result.current).toBe('a')
  act(() => store.set('b'))
  expect(result.current).toBe('b')
})
