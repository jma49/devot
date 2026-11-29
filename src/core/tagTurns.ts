import type { StorageAdapter } from './storage'

// Tags are made and renamed, and saved search queries written, one at a time on each storage,
// whichever service (or sync, following a pulled rename) asks: each reads the tags (a rename also
// the saved searches) before it writes, so two at once could both make a tag of one name, or one
// write its rewrite of a search over a query the other just wrote.
const turns = new WeakMap<StorageAdapter, Promise<unknown>>()

/** Runs `work` once no other tag or saved search query write on `storage` is under way, and holds the others until it ends. */
export function inTagTurn<T>(storage: StorageAdapter, work: () => Promise<T>): Promise<T> {
  const done = (turns.get(storage) ?? Promise.resolve()).then(work)
  turns.set(
    storage,
    done.catch(() => undefined),
  )
  return done
}
