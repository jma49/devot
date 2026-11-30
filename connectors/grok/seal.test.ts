import { expect, test } from 'vitest'
import { open, seal, sealKeys } from './seal.js'

test('only the Mac that holds the secret opens a sealed article', () => {
  const mac = sealKeys()
  const sealed = seal(mac.public, 'Notes on local-first software')
  expect(open(mac.secret, sealed)).toBe('Notes on local-first software')
  expect(sealed).not.toBe(seal(mac.public, 'Notes on local-first software'))
  expect(() => open(sealKeys().secret, sealed)).toThrow('E_SEAL_OPEN')
  const tampered = Buffer.from(sealed, 'base64url')
  tampered[50]! ^= 1
  expect(() => open(mac.secret, tampered.toString('base64url'))).toThrow('E_SEAL_OPEN')
  expect(() => seal('not-a-key', 'x')).toThrow('E_SEAL_KEY')
  expect(() => seal('A'.repeat(43), 'x')).toThrow('E_SEAL_KEY')
})

// The same vector is opened by the Mac's Rust code (grok.rs), so both sides agree on the format.
test('opens the shared vector', () => {
  expect(
    open(
      'OFzQGAyIZ1U_f7HR1Wbh8zcf5nh4UoDf1Y7nU1wpE3A',
      'gDsmz3DJ6wkT7GE_N2QcKHNHXjNZPOy6ptYIbLru3F7NgCygmX2BGVXET0pFS1egpI2DocwW5LqrG4fYTgYpQlvu',
    ),
  ).toBe('héllo')
})
