import { createStore } from '../store'

export interface LineStore {
  get(): number
  set(line: number): void
  subscribe(listener: () => void): () => void
}

export const lineStore = (initial = 1): LineStore => createStore(initial)
