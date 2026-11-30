// One sealed article: the sender's one-time X25519 key, a nonce, then AES-256-GCM output.
// The key is HKDF-SHA256 of the shared secret, salted with both public keys.
// Web Crypto only, so the gateway Worker and Node tests share it.
const INFO = new TextEncoder().encode('devot-grok-inbox-v1')
const PKCS8 = Uint8Array.from([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x6e, 0x04, 0x22, 0x04, 0x20,
])
const X25519 = { name: 'X25519' }
const { subtle } = globalThis.crypto

export function toBase64url(bytes) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

function fromBase64url(text) {
  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'))
  return Uint8Array.from(binary, (c) => c.charCodeAt(0))
}

const keyBytes = (value) =>
  typeof value === 'string' && /^[\w-]{43}$/.test(value) ? fromBase64url(value) : null

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

async function aesKey(privateKey, peer, sender, recipient, usage) {
  let shared
  try {
    const publicKey = await subtle.importKey('raw', peer, X25519, false, [])
    shared = new Uint8Array(
      await subtle.deriveBits({ name: 'X25519', public: publicKey }, privateKey, 256),
    )
  } catch {
    throw new Error('E_SEAL_KEY')
  }
  if (shared.every((b) => b === 0)) throw new Error('E_SEAL_KEY')
  const ikm = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey'])
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: concat(sender, recipient), info: INFO },
    ikm,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage],
  )
}

export async function seal(recipientKey, plaintext) {
  const recipient = keyBytes(recipientKey)
  if (recipient?.length !== 32) throw new Error('E_SEAL_KEY')
  const pair = await subtle.generateKey(X25519, true, ['deriveBits'])
  const sender = new Uint8Array(await subtle.exportKey('raw', pair.publicKey))
  const key = await aesKey(pair.privateKey, recipient, sender, recipient, 'encrypt')
  const nonce = crypto.getRandomValues(new Uint8Array(12))
  const body = new Uint8Array(
    await subtle.encrypt(
      { name: 'AES-GCM', iv: nonce, additionalData: INFO },
      key,
      new TextEncoder().encode(plaintext),
    ),
  )
  return toBase64url(concat(sender, nonce, body))
}

/** A well-formed key can still be a low-order point that no article could be sealed to. */
export async function usableSealKey(value) {
  try {
    await seal(value, '')
    return true
  } catch {
    return false
  }
}

/** The Mac opens sealed articles in Rust; this mirror serves tests. */
export async function open(secretKey, sealed) {
  const privateKey = await subtle.importKey(
    'pkcs8',
    concat(PKCS8, fromBase64url(secretKey)),
    X25519,
    true,
    ['deriveBits'],
  )
  const { x } = await subtle.exportKey('jwk', privateKey)
  const recipient = fromBase64url(x)
  const data = fromBase64url(sealed)
  const sender = data.subarray(0, 32)
  const key = await aesKey(privateKey, sender, sender, recipient, 'decrypt')
  try {
    const plain = await subtle.decrypt(
      { name: 'AES-GCM', iv: data.subarray(32, 44), additionalData: INFO },
      key,
      data.subarray(44),
    )
    return new TextDecoder().decode(plain)
  } catch {
    throw new Error('E_SEAL_OPEN')
  }
}

export async function sealKeys() {
  const pair = await subtle.generateKey(X25519, true, ['deriveBits'])
  const pkcs8 = new Uint8Array(await subtle.exportKey('pkcs8', pair.privateKey))
  return {
    secret: toBase64url(pkcs8.subarray(PKCS8.length)),
    public: toBase64url(new Uint8Array(await subtle.exportKey('raw', pair.publicKey))),
  }
}
