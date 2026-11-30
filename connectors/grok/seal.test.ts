import { expect, test } from 'vitest'
import { open, seal, sealKeys, usableSealKey } from './seal.js'

test('only the Mac that holds the secret opens a sealed article', async () => {
  const mac = await sealKeys()
  const sealed = await seal(mac.public, 'Notes on local-first software')
  expect(await open(mac.secret, sealed)).toBe('Notes on local-first software')
  expect(sealed).not.toBe(await seal(mac.public, 'Notes on local-first software'))
  await expect(open((await sealKeys()).secret, sealed)).rejects.toThrow('E_SEAL_OPEN')
  const tampered = Buffer.from(sealed, 'base64url')
  tampered[50]! ^= 1
  await expect(open(mac.secret, tampered.toString('base64url'))).rejects.toThrow('E_SEAL_OPEN')
  await expect(seal('not-a-key', 'x')).rejects.toThrow('E_SEAL_KEY')
  await expect(seal('A'.repeat(43), 'x')).rejects.toThrow('E_SEAL_KEY')
  expect(await usableSealKey('A'.repeat(43))).toBe(false)
  expect(await usableSealKey(mac.public)).toBe(true)
})

// The same vector is opened by the Mac's Rust code (grok_seal.rs), so both sides agree on the format.
test('opens the shared vector', async () => {
  expect(
    await open(
      'OFzQGAyIZ1U_f7HR1Wbh8zcf5nh4UoDf1Y7nU1wpE3A',
      'gDsmz3DJ6wkT7GE_N2QcKHNHXjNZPOy6ptYIbLru3F7NgCygmX2BGVXET0pFS1egpI2DocwW5LqrG4fYTgYpQlvu',
    ),
  ).toBe('héllo')
})
