import { useSyncExternalStore } from 'react'

export interface Store<T> {
  get(): T
  /** Replaces the value and tells the subscribers, unless it is the same by `Object.is`. */
  set(next: T): void
  subscribe(listener: () => void): () => void
  use(): T
}

/** A value kept outside React state, so only the components that read it render when it changes. */
export function createStore<T>(initial: T): Store<T> {
  let value = initial
  const listeners = new Set<() => void>()
  const get = () => value
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  }
  return {
    get,
    set(next) {
      if (Object.is(next, value)) return
      value = next
      for (const listener of [...listeners]) listener()
    },
    subscribe,
    use: () => useSyncExternalStore(subscribe, get, get),
  }
}
