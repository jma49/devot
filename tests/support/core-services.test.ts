import { describe, expect, it } from 'vitest'
import { coreServices } from './core-services'
import { tempSqliteAdapter } from './sqlite-adapter'

describe('coreServices', () => {
  it('builds the three services over one storage with a shared id counter', async () => {
    const storage = tempSqliteAdapter('devot-core-services-')
    const { notes, books, tags } = coreServices(storage)
    const noteId = await notes.create('Hello')
    const book = await books.create('Work', null)
    const tagId = await tags.addToNote(noteId, 'idea')
    expect(new Set([noteId, book, tagId]).size).toBe(3)
    expect((await storage.getNote(noteId))?.id).toBe(noteId)
  })

  it('stamps the clock with the node it is given', () => {
    const storage = tempSqliteAdapter('devot-core-services-')
    expect(coreServices(storage).clock.node).toBe('mac1')
    expect(coreServices(storage, { node: 'mac2' }).clock.node).toBe('mac2')
  })
})
