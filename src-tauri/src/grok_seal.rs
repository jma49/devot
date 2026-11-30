//! Articles the Grok gateway keeps for this Mac are sealed to its X25519 key (`connectors/grok/seal.js`):
//! the sender's one-time public key, a 12-byte nonce, then AES-256-GCM output, whose key is
//! HKDF-SHA256 of the shared secret salted with both public keys.

use aes_gcm::aead::AeadInOut;
use aes_gcm::{Aes256Gcm, KeyInit, Nonce, Tag};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use curve25519_dalek::montgomery::MontgomeryPoint;
use hkdf::Hkdf;
use sha2::Sha256;
use zeroize::Zeroizing;

const INFO: &[u8] = b"devot-grok-inbox-v1";
const KEY: usize = 32;
const NONCE: usize = 12;
const TAG: usize = 16;
pub const OPEN_FAILED: &str = "E_GROK_SEAL";

/// A new key pair: the secret for the keychain and the public key for the gateway, both base64url.
pub fn keys() -> Result<(Zeroizing<String>, String), &'static str> {
    let mut secret = Zeroizing::new([0u8; KEY]);
    getrandom::fill(secret.as_mut()).map_err(|_| OPEN_FAILED)?;
    let public = MontgomeryPoint::mul_base_clamped(*secret).to_bytes();
    Ok((
        Zeroizing::new(URL_SAFE_NO_PAD.encode(secret.as_ref())),
        URL_SAFE_NO_PAD.encode(public),
    ))
}

pub fn open(secret: &str, sealed: &str) -> Result<Zeroizing<String>, &'static str> {
    let secret: Zeroizing<[u8; KEY]> = Zeroizing::new(
        URL_SAFE_NO_PAD
            .decode(secret)
            .ok()
            .and_then(|bytes| bytes.try_into().ok())
            .ok_or(OPEN_FAILED)?,
    );
    let data = URL_SAFE_NO_PAD.decode(sealed).map_err(|_| OPEN_FAILED)?;
    if data.len() < KEY + NONCE + TAG {
        return Err(OPEN_FAILED);
    }
    let (sender, rest) = data.split_at(KEY);
    let (nonce, rest) = rest.split_at(NONCE);
    let (ciphertext, tag) = rest.split_at(rest.len() - TAG);
    let sender: [u8; KEY] = sender.try_into().map_err(|_| OPEN_FAILED)?;
    let shared = Zeroizing::new(MontgomeryPoint(sender).mul_clamped(*secret).to_bytes());
    if shared.iter().all(|b| *b == 0) {
        return Err(OPEN_FAILED);
    }
    let recipient = MontgomeryPoint::mul_base_clamped(*secret).to_bytes();
    let mut salt = [0u8; 2 * KEY];
    salt[..KEY].copy_from_slice(&sender);
    salt[KEY..].copy_from_slice(&recipient);
    let mut key = Zeroizing::new([0u8; KEY]);
    Hkdf::<Sha256>::new(Some(&salt), shared.as_ref())
        .expand(INFO, key.as_mut())
        .map_err(|_| OPEN_FAILED)?;
    let cipher = Aes256Gcm::new_from_slice(key.as_ref()).map_err(|_| OPEN_FAILED)?;
    let nonce: [u8; NONCE] = nonce.try_into().map_err(|_| OPEN_FAILED)?;
    let tag: [u8; TAG] = tag.try_into().map_err(|_| OPEN_FAILED)?;
    let mut plain = Zeroizing::new(ciphertext.to_vec());
    cipher
        .decrypt_inout_detached(
            &Nonce::from(nonce),
            INFO,
            plain.as_mut_slice().into(),
            &Tag::from(tag),
        )
        .map_err(|_| OPEN_FAILED)?;
    String::from_utf8(plain.to_vec())
        .map(Zeroizing::new)
        .map_err(|_| OPEN_FAILED)
}

#[cfg(test)]
mod tests {
    use super::*;

    // Sealed by `connectors/grok/seal.js`; its test opens the same vector.
    const SECRET: &str = "OFzQGAyIZ1U_f7HR1Wbh8zcf5nh4UoDf1Y7nU1wpE3A";
    const SEALED: &str =
        "gDsmz3DJ6wkT7GE_N2QcKHNHXjNZPOy6ptYIbLru3F7NgCygmX2BGVXET0pFS1egpI2DocwW5LqrG4fYTgYpQlvu";

    #[test]
    fn opens_what_the_gateway_sealed() {
        assert_eq!(open(SECRET, SEALED).unwrap().as_str(), "h\u{e9}llo");
    }

    #[test]
    fn refuses_another_key_a_changed_byte_and_a_short_input() {
        let (other, public) = keys().unwrap();
        assert_eq!(URL_SAFE_NO_PAD.decode(&public).unwrap().len(), 32);
        assert_eq!(open(&other, SEALED).unwrap_err(), OPEN_FAILED);
        let mut changed = URL_SAFE_NO_PAD.decode(SEALED).unwrap();
        changed[50] ^= 1;
        assert!(open(SECRET, &URL_SAFE_NO_PAD.encode(changed)).is_err());
        assert!(open(SECRET, "AAAA").is_err());
        let low_order = URL_SAFE_NO_PAD.encode([0u8; 60]);
        assert!(open(SECRET, &low_order).is_err());
    }
}
