import {
  createBookService,
  createClock,
  createIdGenerator,
  createNoteService,
  createTagService,
} from '../../src/core'
import type { StorageAdapter } from '../../src/core/storage'

export interface CoreServicesOptions {
  node?: string
  saveDelayMs?: number
}

/** The note, notebook and tag services over one storage, sharing one clock and one id counter. */
export function coreServices(storage: StorageAdapter, options: CoreServicesOptions = {}) {
  const clock = createClock(options.node ?? 'mac1')
  const newId = createIdGenerator()
  return {
    clock,
    newId,
    notes: createNoteService({ storage, clock, newId, saveDelayMs: options.saveDelayMs ?? 5 }),
    books: createBookService({ storage, clock, newId }),
    tags: createTagService({ storage, clock, newId }),
  }
}
