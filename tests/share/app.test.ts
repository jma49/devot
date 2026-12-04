import { expect, it } from 'vitest'
import { handle, type Env } from '../../share/src/app'

it('an owner check lets go of the page it does not read', async () => {
  let cancelled = 0
  const value = new ReadableStream({
    cancel() {
      cancelled += 1
    },
  })
  const env = {
    SHARES: {
      get: () => Promise.resolve(null),
      getWithMetadata: () => Promise.resolve({ value, metadata: null }),
      put: () => Promise.resolve(),
      delete: () => Promise.resolve(),
    },
  } as unknown as Env
  const answer = await handle(
    new Request(`https://share.example/v1/shares/${'a'.repeat(22)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${'b'.repeat(43)}` },
    }),
    env,
  )
  expect(answer.status).toBe(404)
  expect(cancelled).toBe(1)
})
