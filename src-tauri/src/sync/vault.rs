use std::fmt;

use aes_gcm::{Aes256Gcm, KeyInit};
use hkdf::Hkdf;
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

use super::{SecretStore, SyncError, recovery};

pub(super) const ID_BYTES: usize = 16;
pub(super) const KEY_BYTES: usize = 32;

const ITEM_ACCOUNT: &str = "vault";
/// The new key of a rotation that has not switched yet (docs/adr/0017-sync-key-rotation.md).
const NEXT_ACCOUNT: &str = "vault-next";
const ITEM_VERSION: u8 = 1;
const ITEM_BYTES: usize = 1 + ID_BYTES + KEY_BYTES;

// HKDF labels: one per use, so the record key and the enrollment secret never coincide.
const RECORD_KEY_INFO: &[u8] = b"devot/sync/record-key/v1";
const ENROLLMENT_INFO: &[u8] = b"devot/sync/enrollment/v1";
const NAME_KEY_INFO: &[u8] = b"devot/sync/record-name-key/v1";
const SUCCESSOR_MAC_INFO: &[u8] = b"devot/sync/successor-mac-key/v1";
const VERIFIER_LABEL: &[u8] = b"devot-relay enrollment verifier v1";

/// A vault's random ID, a UUIDv4. The relay knows it; it is not a secret.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) struct VaultId([u8; ID_BYTES]);

impl VaultId {
    pub(crate) fn from_bytes(bytes: [u8; ID_BYTES]) -> Self {
        Self(bytes)
    }

    pub(crate) fn as_bytes(&self) -> &[u8; ID_BYTES] {
        &self.0
    }
}

impl fmt::Display for VaultId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        uuid::Uuid::from_bytes(self.0).hyphenated().fmt(f)
    }
}

impl fmt::Debug for VaultId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "VaultId({self})")
    }
}

/// A vault's ID and key. The key lives in the keychain and in this value only: it has no accessor
/// outside `sync`, its `Debug` shows the ID alone, and its bytes are wiped on drop.
pub(crate) struct Vault {
    id: VaultId,
    key: Zeroizing<[u8; KEY_BYTES]>,
    cipher: Aes256Gcm,
    name_key: Zeroizing<[u8; KEY_BYTES]>,
}

impl fmt::Debug for Vault {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Vault")
            .field("id", &self.id)
            .finish_non_exhaustive()
    }
}

impl Vault {
    pub(super) fn generate() -> Result<Self, SyncError> {
        let mut id = [0; ID_BYTES];
        random(&mut id)?;
        id[6] = (id[6] & 0x0f) | 0x40;
        id[8] = (id[8] & 0x3f) | 0x80;
        let mut key = Zeroizing::new([0; KEY_BYTES]);
        random(key.as_mut())?;
        Ok(Self::from_parts(VaultId(id), key))
    }

    pub(super) fn from_parts(id: VaultId, key: Zeroizing<[u8; KEY_BYTES]>) -> Self {
        let record_key = derive(&id, &key, RECORD_KEY_INFO);
        let cipher = Aes256Gcm::new_from_slice(record_key.as_ref())
            .expect("an HKDF output of 32 bytes is an AES-256 key");
        let name_key = derive(&id, &key, NAME_KEY_INFO);
        Self {
            id,
            key,
            cipher,
            name_key,
        }
    }

    pub(crate) fn id(&self) -> VaultId {
        self.id
    }

    pub(super) fn key(&self) -> &[u8; KEY_BYTES] {
        &self.key
    }

    pub(super) fn cipher(&self) -> &Aes256Gcm {
        &self.cipher
    }

    pub(super) fn name_key(&self) -> &[u8; KEY_BYTES] {
        &self.name_key
    }

    /// The key of this vault's MAC over the vault it succeeds (`successor.rs`).
    pub(super) fn successor_mac_key(&self) -> Zeroizing<[u8; KEY_BYTES]> {
        derive(&self.id, &self.key, SUCCESSOR_MAC_INFO)
    }

    /// What this vault's devices present to the relay to enroll; the relay keeps only its
    /// [`enrollment_verifier`]. Anyone holding the vault key can derive it.
    pub(crate) fn enrollment_secret(&self) -> Zeroizing<[u8; KEY_BYTES]> {
        derive(&self.id, &self.key, ENROLLMENT_INFO)
    }

    /// The vault ID and key as Crockford base32 with a checksum, in groups of five, for printing.
    pub(crate) fn recovery_key(&self) -> Zeroizing<String> {
        recovery::encode(&self.id, &self.key)
    }

    /// Makes a vault and keeps it in `store`; refuses when the store already holds one, so a key
    /// that may be the only copy is never replaced.
    pub(crate) fn create(store: &dyn SecretStore) -> Result<Self, SyncError> {
        Self::keep_new(store, Self::generate()?)
    }

    /// Keeps the vault a recovery key holds in `store`, which must hold none yet.
    #[cfg(test)]
    pub(crate) fn restore(store: &dyn SecretStore, recovery_key: &str) -> Result<Self, SyncError> {
        Self::keep_new(store, Self::from_recovery_key(recovery_key)?)
    }

    pub(crate) fn from_recovery_key(recovery_key: &str) -> Result<Self, SyncError> {
        let (id, key) = recovery::decode(recovery_key)?;
        Ok(Self::from_parts(id, key))
    }

    /// Keeps a vault this device joins: in a store that holds none, or that holds this same vault
    /// (a removed device let back in). Another vault is never replaced.
    pub(crate) fn join(store: &dyn SecretStore, vault: Self) -> Result<Self, SyncError> {
        match Self::load(store)? {
            Some(held) if held.same(&vault) => Ok(held),
            Some(_) => Err(SyncError::VaultExists),
            None => Self::keep_new(store, vault),
        }
    }

    /// The key is compared in constant time.
    pub(crate) fn same(&self, other: &Self) -> bool {
        let key = bool::from(self.key[..].ct_eq(&other.key[..]));
        self.id == other.id && key
    }

    pub(crate) fn load(store: &dyn SecretStore) -> Result<Option<Self>, SyncError> {
        store
            .read(ITEM_ACCOUNT)?
            .map(|item| Self::from_item(&item))
            .transpose()
    }

    /// Removes the vault from `store`; `false` when there was none.
    pub(crate) fn delete(store: &dyn SecretStore) -> Result<bool, SyncError> {
        store.remove(ITEM_ACCOUNT)
    }

    /// The new key a rotation waits to switch to.
    pub(crate) fn load_next(store: &dyn SecretStore) -> Result<Option<Self>, SyncError> {
        store
            .read(NEXT_ACCOUNT)?
            .map(|item| Self::from_item(&item))
            .transpose()
    }

    /// Makes a rotation's new key and keeps it beside the vault, which stays as it is.
    pub(crate) fn create_next(store: &dyn SecretStore) -> Result<Self, SyncError> {
        let next = Self::generate()?;
        store.replace(NEXT_ACCOUNT, &next.item())?;
        Ok(next)
    }

    pub(crate) fn delete_next(store: &dyn SecretStore) -> Result<bool, SyncError> {
        store.remove(NEXT_ACCOUNT)
    }

    /// Puts `vault` in place of the one `store` holds: the end of a rotation, or a join of the
    /// vault that succeeds a retired one. Nothing else may replace a vault.
    pub(crate) fn replace(store: &dyn SecretStore, vault: &Self) -> Result<(), SyncError> {
        store.replace(ITEM_ACCOUNT, &vault.item())
    }

    fn keep_new(store: &dyn SecretStore, vault: Self) -> Result<Self, SyncError> {
        if !store.add(ITEM_ACCOUNT, &vault.item())? {
            return Err(SyncError::VaultExists);
        }
        Ok(vault)
    }

    fn item(&self) -> Zeroizing<Vec<u8>> {
        let mut item = Zeroizing::new(Vec::with_capacity(ITEM_BYTES));
        item.push(ITEM_VERSION);
        item.extend_from_slice(&self.id.0);
        item.extend_from_slice(self.key.as_ref());
        item
    }

    fn from_item(item: &[u8]) -> Result<Self, SyncError> {
        let [ITEM_VERSION, rest @ ..] = item else {
            return Err(SyncError::VaultCorrupt);
        };
        if rest.len() != ID_BYTES + KEY_BYTES {
            return Err(SyncError::VaultCorrupt);
        }
        let (id, key_bytes) = rest.split_at(ID_BYTES);
        let mut key = Zeroizing::new([0; KEY_BYTES]);
        key.copy_from_slice(key_bytes);
        let id = VaultId(id.try_into().map_err(|_| SyncError::VaultCorrupt)?);
        Ok(Self::from_parts(id, key))
    }
}

/// The relay's check for an enrollment secret (`enrollmentVerifier` in src/core/sync/protocol.ts):
/// SHA-256 over a label and its 32 bytes. The secret is uniformly random, so the hash cannot be
/// reversed by guessing.
pub(crate) fn enrollment_verifier(secret: &[u8; KEY_BYTES]) -> [u8; 32] {
    let mut hash = Sha256::new();
    hash.update(VERIFIER_LABEL);
    hash.update(secret);
    hash.finalize().into()
}

pub(super) fn random(bytes: &mut [u8]) -> Result<(), SyncError> {
    getrandom::fill(bytes).map_err(|_| SyncError::Random)
}

fn derive(id: &VaultId, key: &[u8; KEY_BYTES], info: &[u8]) -> Zeroizing<[u8; KEY_BYTES]> {
    let mut out = Zeroizing::new([0; KEY_BYTES]);
    Hkdf::<Sha256>::new(Some(&id.0), key)
        .expand(info, out.as_mut())
        .expect("32 bytes is within HKDF-SHA256's output limit");
    out
}

#[cfg(test)]
mod same_tests {
    use super::*;

    fn vault(id: u8, key: u8) -> Vault {
        Vault::from_parts(VaultId([id; ID_BYTES]), Zeroizing::new([key; KEY_BYTES]))
    }

    #[test]
    fn is_the_same_vault_only_when_both_id_and_key_match() {
        assert!(vault(1, 7).same(&vault(1, 7)));
        assert!(!vault(1, 7).same(&vault(1, 8)));
        assert!(!vault(1, 7).same(&vault(2, 7)));
    }
}
