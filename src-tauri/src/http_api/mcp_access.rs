//! MCP access (ADR 0012): whether the `devot --cli mcp` bridge may reach this Devot, what it may do,
//! and whether it may start Devot in the background. Kept on this device (`<app data>/mcp-access.json`),
//! apart from the local HTTP API's settings: the bridge has a token of its own, so turning MCP on
//! never turns on the HTTP API or lets its token in.
//! The bridge reads this file itself before it starts anything; it holds nothing secret.
//! A damaged file is kept aside (`settings_file`) and reads as off.
//! Background starts are kept under `backgroundStartAllowed`, which only the owner's own switch writes:
//! the `backgroundStart` key of earlier versions held a default that was on, so it is ignored.

use std::path::Path;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::token::Scope;
use crate::settings_file::{Codes, SettingsFile};

pub const FILE: &str = "mcp-access.json";
const BACKGROUND_START_KEY: &str = "backgroundStartAllowed";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct McpAccess {
    pub enabled: bool,
    pub scope: Scope,
    pub background_start: bool,
}

impl Default for McpAccess {
    /// Off until the user connects a client or turns it on. Notebooks stay closed to AI on their own
    /// switch, and what a connected client may do there is what MCP has always let it do. Devot never
    /// starts in the background until the owner turns that on.
    fn default() -> Self {
        Self {
            enabled: false,
            scope: Scope::ReadWrite,
            background_start: false,
        }
    }
}

impl McpAccess {
    /// On only when the file says exactly so, background starts too.
    fn lenient(value: &Value) -> Self {
        let defaults = Self::default();
        Self {
            enabled: value.get("enabled").and_then(Value::as_bool) == Some(true),
            scope: value
                .get("scope")
                .and_then(|scope| serde_json::from_value(scope.clone()).ok())
                .unwrap_or(defaults.scope),
            background_start: value.get(BACKGROUND_START_KEY).and_then(Value::as_bool)
                == Some(true),
        }
    }

    /// As the file holds it now; anything unreadable leaves MCP off.
    pub fn read(path: &Path) -> Self {
        Self::read_from(&SettingsFile::new(path, &CODES))
    }

    fn read_from(file: &SettingsFile) -> Self {
        file.read_as(|map| Some(Self::lenient(&Value::Object(map))))
            .unwrap_or_default()
    }
}

const CODES: Codes = Codes {
    unreadable: "W_MCP_ACCESS_UNREADABLE",
    copy_failed: "W_MCP_ACCESS_COPY_FAILED",
    read_failed: "W_MCP_ACCESS_READ_FAILED",
    write_failed: "E_MCP_ACCESS_WRITE_FAILED",
};

pub struct McpAccessStore {
    file: SettingsFile,
    write: Mutex<()>,
}

impl McpAccessStore {
    pub fn new(path: &Path) -> Self {
        Self {
            file: SettingsFile::new(path, &CODES),
            write: Mutex::new(()),
        }
    }

    pub fn get(&self) -> McpAccess {
        McpAccess::read_from(&self.file)
    }

    pub fn set(&self, access: McpAccess) -> Result<McpAccess, &'static str> {
        let _writing = self.write.lock().map_err(|_| CODES.write_failed)?;
        // Reading first keeps a damaged file's bytes aside; while the file is unknown, a change
        // made from the defaults shown meanwhile must not replace what it holds.
        if self
            .file
            .read_as(|map| Some(McpAccess::lenient(&Value::Object(map))))
            .is_none()
        {
            return Err("E_MCP_ACCESS_READ_FAILED");
        }
        self.file.write(&serde_json::json!({
            "enabled": access.enabled,
            "scope": access.scope,
            BACKGROUND_START_KEY: access.background_start,
        }))?;
        Ok(access)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> (tempfile::TempDir, McpAccessStore) {
        let dir = tempfile::tempdir().unwrap();
        let store = McpAccessStore::new(&dir.path().join(FILE));
        (dir, store)
    }

    #[test]
    fn starts_off_with_background_starts_off() {
        let (_dir, store) = store();
        assert_eq!(store.get(), McpAccess::default());
        assert!(!store.get().enabled);
        assert!(!store.get().background_start);
    }

    #[test]
    fn an_earlier_versions_background_start_is_not_taken_as_the_owners_choice() {
        let (dir, store) = store();
        std::fs::write(
            dir.path().join(FILE),
            r#"{"enabled":true,"scope":"readWrite","backgroundStart":true}"#,
        )
        .unwrap();
        assert!(store.get().enabled);
        assert!(!store.get().background_start);
    }

    #[test]
    fn a_background_start_the_owner_turned_on_is_kept() {
        let (dir, store) = store();
        let wanted = McpAccess {
            enabled: true,
            scope: Scope::ReadWrite,
            background_start: true,
        };
        store.set(wanted).unwrap();
        let file: Value =
            serde_json::from_slice(&std::fs::read(dir.path().join(FILE)).unwrap()).unwrap();
        assert_eq!(file["backgroundStartAllowed"], Value::Bool(true));
        assert_eq!(file.get("backgroundStart"), None);
        assert_eq!(store.get(), wanted);
    }

    #[test]
    fn a_change_is_stored_and_read_back() {
        let (_dir, store) = store();
        let wanted = McpAccess {
            enabled: true,
            scope: Scope::Read,
            background_start: false,
        };
        assert_eq!(store.set(wanted), Ok(wanted));
        assert_eq!(store.get(), wanted);
    }

    #[test]
    fn reading_stays_off_unless_the_file_says_exactly_otherwise() {
        let (dir, store) = store();
        std::fs::write(
            dir.path().join(FILE),
            r#"{"enabled":"yes","scope":"admin","backgroundStartAllowed":1,"extra":1}"#,
        )
        .unwrap();
        assert_eq!(store.get(), McpAccess::default());
        std::fs::write(dir.path().join(FILE), b"{ nope").unwrap();
        assert_eq!(store.get(), McpAccess::default());
        std::fs::write(
            dir.path().join(FILE),
            r#"{"enabled":true,"scope":"read","backgroundStartAllowed":true}"#,
        )
        .unwrap();
        assert_eq!(
            store.get(),
            McpAccess {
                enabled: true,
                scope: Scope::Read,
                background_start: true
            }
        );
    }

    const WRITTEN: &str =
        "{\n  \"backgroundStartAllowed\": true,\n  \"enabled\": true,\n  \"scope\": \"read\"\n}";

    const OWNERS_CHOICE: McpAccess = McpAccess {
        enabled: true,
        scope: Scope::Read,
        background_start: true,
    };

    #[test]
    fn the_file_is_named_mcp_access_json() {
        assert_eq!(FILE, "mcp-access.json");
    }

    #[test]
    fn a_change_is_written_as_pretty_json_of_three_keys() {
        let (dir, store) = store();
        store.set(OWNERS_CHOICE).unwrap();
        let text = std::fs::read_to_string(dir.path().join(FILE)).unwrap();
        assert_eq!(text, WRITTEN);
    }

    #[test]
    fn a_file_an_earlier_build_wrote_reads_back() {
        let (dir, store) = store();
        std::fs::write(dir.path().join(FILE), WRITTEN).unwrap();
        assert_eq!(store.get(), OWNERS_CHOICE);
        assert_eq!(McpAccess::read(&dir.path().join(FILE)), OWNERS_CHOICE);
    }

    #[test]
    fn unknown_keys_are_ignored() {
        let (dir, store) = store();
        std::fs::write(
            dir.path().join(FILE),
            r#"{"version":9,"enabled":true,"scope":"read","backgroundStartAllowed":true,"extra":[1]}"#,
        )
        .unwrap();
        assert_eq!(store.get(), OWNERS_CHOICE);
    }

    #[test]
    fn reading_writes_nothing_in_place_of_the_file() {
        let (dir, store) = store();
        assert_eq!(store.get(), McpAccess::default());
        assert!(!dir.path().join(FILE).exists());
        for bytes in [&b"{ nope"[..], b"[1, 2]", b"\"text\"", b"null", b""] {
            std::fs::write(dir.path().join(FILE), bytes).unwrap();
            assert_eq!(store.get(), McpAccess::default());
            assert_eq!(
                McpAccess::read(&dir.path().join(FILE)),
                McpAccess::default()
            );
            assert_eq!(std::fs::read(dir.path().join(FILE)).unwrap(), bytes);
        }
    }

    #[test]
    fn a_damaged_file_is_kept_aside_before_a_change_replaces_it() {
        let (dir, store) = store();
        let damaged = dir
            .path()
            .join(format!("{FILE}{}", crate::atomic_file::DAMAGED_SUFFIX));
        std::fs::write(dir.path().join(FILE), b"{ nope").unwrap();
        assert_eq!(
            McpAccess::read(&dir.path().join(FILE)),
            McpAccess::default()
        );
        assert_eq!(std::fs::read(&damaged).unwrap(), b"{ nope");
        store.set(OWNERS_CHOICE).unwrap();
        assert_eq!(std::fs::read(&damaged).unwrap(), b"{ nope");
        assert_eq!(store.get(), OWNERS_CHOICE);
    }

    #[test]
    fn a_file_that_cannot_be_read_leaves_mcp_off() {
        let (dir, store) = store();
        std::fs::create_dir(dir.path().join(FILE)).unwrap();
        assert_eq!(store.get(), McpAccess::default());
        assert_eq!(
            McpAccess::read(&dir.path().join(FILE)),
            McpAccess::default()
        );
    }

    #[test]
    fn a_change_replaces_a_damaged_file_nothing_read_after_keeping_it() {
        let (dir, store) = store();
        std::fs::write(dir.path().join(FILE), b"{ nope").unwrap();
        assert_eq!(store.set(OWNERS_CHOICE), Ok(OWNERS_CHOICE));
        assert_eq!(store.get(), OWNERS_CHOICE);
        let damaged = dir
            .path()
            .join(format!("{FILE}{}", crate::atomic_file::DAMAGED_SUFFIX));
        assert_eq!(std::fs::read(damaged).unwrap(), b"{ nope");
    }

    #[test]
    fn the_file_has_the_mode_of_a_file_made_by_path() {
        use std::os::unix::fs::PermissionsExt;
        let (dir, store) = store();
        store.set(OWNERS_CHOICE).unwrap();
        std::fs::write(dir.path().join("plain"), b"").unwrap();
        let mode = |name: &str| {
            std::fs::metadata(dir.path().join(name))
                .unwrap()
                .permissions()
                .mode()
                & 0o777
        };
        assert_eq!(mode(FILE), mode("plain"));
    }

    #[test]
    fn a_change_is_refused_while_the_file_cannot_be_read() {
        let (dir, store) = store();
        std::fs::create_dir(dir.path().join(FILE)).unwrap();
        assert_eq!(store.set(OWNERS_CHOICE), Err("E_MCP_ACCESS_READ_FAILED"));
        assert!(dir.path().join(FILE).is_dir());
    }

    #[test]
    fn a_change_is_refused_when_a_damaged_file_cannot_be_kept_aside() {
        let (dir, store) = store();
        std::fs::write(dir.path().join(FILE), b"{ nope").unwrap();
        std::fs::create_dir(
            dir.path()
                .join(format!("{FILE}{}", crate::atomic_file::DAMAGED_SUFFIX)),
        )
        .unwrap();
        assert_eq!(store.set(OWNERS_CHOICE), Err("E_MCP_ACCESS_READ_FAILED"));
        assert_eq!(std::fs::read(dir.path().join(FILE)).unwrap(), b"{ nope");
    }

    #[test]
    fn a_failed_write_returns_its_code() {
        let dir = tempfile::tempdir().unwrap();
        let store = McpAccessStore::new(&dir.path().join("missing").join(FILE));
        assert_eq!(store.set(OWNERS_CHOICE), Err("E_MCP_ACCESS_WRITE_FAILED"));
    }

    #[test]
    fn holds_no_token() {
        let (dir, store) = store();
        store
            .set(McpAccess {
                enabled: true,
                ..McpAccess::default()
            })
            .unwrap();
        let text = std::fs::read_to_string(dir.path().join(FILE)).unwrap();
        assert!(!text.contains("dvt_") && !text.to_lowercase().contains("token"));
    }
}
