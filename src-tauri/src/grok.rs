use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::http_api::{
    HttpApi,
    routes::{self, Op},
};
use crate::keychain::Item;
use crate::locks::lock;
use crate::{hash, net, storage};

const ORIGIN: Option<&str> = match option_env!("DEVOT_GROK_ORIGIN") {
    Some(origin) if !origin.is_empty() => Some(origin),
    _ => None,
};
const EVENT: &str = "devot://grok-changed";
const STORE: &str = "E_GROK_STORE";
const STALE: &str = "E_GROK_STALE";
// The gateway keeps sealed articles until this Mac collects them: at launch, when a main window
// comes to the front (at most once a minute) and every 15 minutes while Devot runs.
const COLLECT_EVERY: Duration = Duration::from_secs(15 * 60);
const COLLECT_AFTER_FOCUS: Duration = Duration::from_secs(60);
// Pairing lasts as long as the owner is in the browser, at most the gateway's five minutes.
const PAIRING_CHECK: Duration = Duration::from_secs(2);
const PULL_LIMIT: usize = 20;
const RETRY_FIRST: Duration = Duration::from_secs(5);
const RETRY_MAX: Duration = Duration::from_secs(15 * 60);
// A pending revocation keeps a credential valid at the gateway, so it is retried sooner.
const REVOKE_RETRY_MAX: Duration = Duration::from_secs(60);

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
enum Phase {
    Pairing,
    Active,
    Revoking,
}

#[derive(Clone, Serialize, Deserialize)]
struct Grant {
    origin: String,
    device: String,
    notebook: String,
    name: String,
    phase: Phase,
    /// The X25519 secret the gateway seals this grant's articles to (`grok_seal`).
    /// Empty in a grant saved before sealing, which is revoked so the owner can pair again.
    #[serde(default)]
    seal: String,
}

pub(crate) struct Inbox {
    app: AppHandle,
    receipts: PathBuf,
    pending: Mutex<Option<(String, Instant)>>,
    current: Mutex<Option<Grant>>,
    loaded: Mutex<bool>,
    wake: Condvar,
    changes: AtomicU64,
    // Rests wait on their own lock, so a focus nudge never waits behind a consent's request.
    signal: Mutex<()>,
    rested: Condvar,
    waiting: Mutex<u64>,
    /// Whether the latest pull left an article unsaved, for Settings; its code is in the log.
    failed: Mutex<bool>,
    collected: Mutex<Option<Instant>>,
}

impl Inbox {
    /// A build without a gateway still opens Settings, which says why it cannot connect.
    pub fn offer(&self, ticket: String) {
        if ORIGIN.is_some() {
            *lock(&self.pending) = Some((ticket, Instant::now()));
            self.changed();
        } else {
            log::warn!("W_GROK_UNAVAILABLE");
        }
        crate::settings::open_integrations(&self.app);
    }

    /// A main window came to the front: collect now unless that happened a moment ago.
    pub fn nudge(&self) {
        if lock(&self.collected).is_some_and(|at| at.elapsed() < COLLECT_AFTER_FOCUS) {
            return;
        }
        self.end_rest();
    }

    fn changed(&self) {
        self.wake.notify_all();
        self.end_rest();
        let _ = self.app.emit_to(crate::settings::LABEL, EVENT, ());
    }

    fn end_rest(&self) {
        self.changes.fetch_add(1, Ordering::SeqCst);
        let _signal = lock(&self.signal);
        self.rested.notify_all();
    }

    fn item(&self) -> Item<'_> {
        Item {
            service: &self.app.config().identifier,
            account: "grok-inbox-v1",
        }
    }

    fn load(&self) -> Result<(), String> {
        let mut loaded = lock(&self.loaded);
        if !*loaded {
            let item = self.item().get().map_err(|_| STORE)?;
            let grant: Option<Grant> = item
                .map(|data| serde_json::from_slice(&data))
                .transpose()
                .map_err(|_| STORE)?;
            if grant
                .as_ref()
                .is_some_and(|g| Some(g.origin.as_str()) != ORIGIN)
            {
                return Err(STORE.into());
            }
            *lock(&self.current) = grant;
            *loaded = true;
        }
        Ok(())
    }

    fn persist(&self, grant: Option<&Grant>) -> Result<(), String> {
        match grant {
            Some(g) => self.item().set(&serde_json::to_vec(g).map_err(|_| STORE)?),
            None => self.item().delete().map(|_| ()),
        }
        .map_err(|_| STORE.into())
    }

    fn status(&self) -> Result<Value, String> {
        if ORIGIN.is_none() {
            return Ok(json!({"kind":"unavailable"}));
        }
        self.load()?;
        let current = lock(&self.current);
        if let Some(g) = &*current {
            return Ok(
                json!({"kind":match g.phase {Phase::Revoking=>"revoking",Phase::Pairing=>"pairing",Phase::Active=>"bound"},"notebook":g.name,"revision":hash::sha256_hex(g.device.as_bytes()),"waiting":*lock(&self.waiting),"failed":*lock(&self.failed)}),
            );
        }
        let pending = lock(&self.pending);
        let Some((s, _)) = pending
            .as_ref()
            .filter(|(_, t)| t.elapsed().as_secs() < 300)
        else {
            let plugin = option_env!("DEVOT_GROK_PLUGIN_ID").filter(|id| {
                !id.is_empty()
                    && id
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
            });
            return Ok(
                json!({"kind":"idle","listing":plugin.map(|id|format!("https://x.ai/bot/plugin/{id}"))}),
            );
        };
        let revision = hash::sha256_hex(s.as_bytes());
        drop(pending);
        drop(current);
        let books = self.books().unwrap_or_else(|_| json!({"notebooks":[]}));
        Ok(json!({"kind":"offer","revision":revision,"books":books["notebooks"]}))
    }

    fn books(&self) -> Result<Value, String> {
        let call = routes::call(Op::NotebooksList, None, None, &[]).map_err(|e| e.code)?;
        self.app.state::<Arc<HttpApi>>().capture_call(&call)
    }

    fn consent(&self, revision: &str, notebook: Option<String>) -> Result<(), String> {
        self.load()?;
        let mut current = lock(&self.current);
        if current.is_some() {
            return Err(STALE.into());
        }
        let Some(notebook) = notebook else {
            consume_offer(&self.pending, revision, |_| Ok(()))?;
            self.changed();
            return Ok(());
        };
        if !storage::valid_note_id(&notebook) {
            return Err("E_BOOK_NOT_FOUND".into());
        }
        let books = self.books()?;
        let name = book_name(&books, &notebook)
            .ok_or("E_BOOK_NOT_FOUND")?
            .to_owned();
        let (seal, public) = crate::grok_seal::keys()?;
        let (device, finish) = consume_offer(&self.pending, revision, |ticket| {
            let (_, approval) = post("/device/approve", json!({"ticket":ticket,"key":public}))?;
            Ok((
                field(&approval, "device")?.to_owned(),
                field(&approval, "finish")?.to_owned(),
            ))
        })?;
        let origin = ORIGIN.ok_or(STALE)?;
        let grant = Grant {
            origin: origin.to_string(),
            device,
            notebook,
            name,
            phase: Phase::Pairing,
            seal: seal.to_string(),
        };
        if let Err(error) = self.persist(Some(&grant)) {
            // Do not open finish. Keep the credential for the worker to revoke before discarding it.
            *current = Some(Grant {
                phase: Phase::Revoking,
                ..grant
            });
            self.changed();
            return Err(error);
        }
        *current = Some(grant);
        self.changed();
        let opened = crate::external::open_external(format!("{origin}/finish/{finish}"));
        if opened.is_err() {
            let grant = current.as_mut().ok_or(STALE)?;
            grant.phase = Phase::Revoking;
            self.persist(Some(grant))?;
        }
        opened
    }

    fn disconnect(&self, revision: &str) -> Result<(), String> {
        self.load()?;
        let mut current = lock(&self.current);
        let grant = current
            .as_ref()
            .filter(|g| hash::sha256_hex(g.device.as_bytes()) == revision)
            .ok_or(STALE)?;
        let revoked = Grant {
            phase: Phase::Revoking,
            ..grant.clone()
        };
        self.persist(Some(&revoked))?;
        *current = Some(revoked);
        self.changed();
        Ok(())
    }

    /// One exchange with the gateway; answers how long to wait before the next.
    fn step(&self) -> Result<Duration, String> {
        self.load()?;
        let guard = self
            .wake
            .wait_while(lock(&self.current), |grant| grant.is_none())
            .map_err(|_| STORE)?;
        let grant = guard.clone().ok_or(STALE)?;
        drop(guard);
        if grant.seal.is_empty() && grant.phase != Phase::Revoking {
            let mut current = lock(&self.current);
            if current.as_ref().is_some_and(|g| g.device == grant.device) {
                let revoked = Grant {
                    phase: Phase::Revoking,
                    ..grant
                };
                self.persist(Some(&revoked))?;
                *current = Some(revoked);
                self.changed();
            }
            return Ok(Duration::ZERO);
        }
        let path = match grant.phase {
            Phase::Revoking => "/device/revoke",
            Phase::Pairing => "/device/check",
            Phase::Active => "/device/pull",
        };
        let (status, data) = post(path, json!({"device":grant.device}))?;
        let mut current = lock(&self.current);
        if !current
            .as_ref()
            .is_some_and(|g| g.device == grant.device && g.phase == grant.phase)
        {
            return Ok(Duration::ZERO);
        }
        if matches!(grant.phase, Phase::Revoking) || status == 401 {
            self.persist(None)?;
            *current = None;
            *lock(&self.waiting) = 0;
            *lock(&self.failed) = false;
            self.changed();
            return Ok(Duration::ZERO);
        }
        if matches!(grant.phase, Phase::Pairing) {
            if status != 200 {
                return Ok(PAIRING_CHECK);
            }
            let active = Grant {
                phase: Phase::Active,
                ..grant
            };
            self.persist(Some(&active))?;
            *current = Some(active);
            self.changed();
            return Ok(Duration::ZERO);
        }
        drop(current);
        *lock(&self.collected) = Some(Instant::now());
        let jobs = data["jobs"].as_array().ok_or(STALE)?;
        let mut done = Vec::new();
        let mut failed = false;
        for job in jobs.iter().take(PULL_LIMIT) {
            if !self.holds(&grant.device) {
                break;
            }
            let id = field(job, "job")?;
            match self.collect(&grant, job["sealed"].as_str().unwrap_or_default()) {
                Ok(()) => done.push(id.to_owned()),
                Err(code) => {
                    log::warn!("W_GROK_CAPTURE code={code} job={}", &id[..8]);
                    failed = true;
                }
            }
        }
        *lock(&self.failed) = failed;
        let waiting = data["waiting"].as_u64().unwrap_or(0);
        *lock(&self.waiting) = waiting.saturating_sub(done.len() as u64);
        let more = collect_again(jobs.len(), done.len(), waiting);
        self.notify_settings();
        if !done.is_empty() && self.holds(&grant.device) {
            post("/device/ack", json!({"device":grant.device,"jobs":done}))?;
        }
        Ok(if more { Duration::ZERO } else { COLLECT_EVERY })
    }

    /// Opens one sealed article and saves it; an article that cannot be opened is dropped,
    /// since no later try can open it either.
    fn collect(&self, grant: &Grant, sealed: &str) -> Result<(), String> {
        let Ok(plain) = crate::grok_seal::open(&grant.seal, sealed) else {
            log::warn!("W_GROK_SEAL_DROPPED code={}", crate::grok_seal::OPEN_FAILED);
            return Ok(());
        };
        let article: Value = serde_json::from_str(&plain).map_err(|_| STALE)?;
        self.capture(grant, &article).map(|_| ())
    }

    fn notify_settings(&self) {
        let _ = self.app.emit_to(crate::settings::LABEL, EVENT, ());
    }

    fn holds(&self, device: &str) -> bool {
        lock(&self.current)
            .as_ref()
            .is_some_and(|g| g.device == device && g.phase == Phase::Active)
    }

    fn revoking(&self) -> bool {
        lock(&self.current)
            .as_ref()
            .is_some_and(|g| g.phase == Phase::Revoking)
    }

    fn capture(&self, grant: &Grant, data: &Value) -> Result<Value, String> {
        let key = data["key"]
            .as_str()
            .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
            .ok_or(STALE)?;
        if book_name(&self.books()?, &grant.notebook).is_none() {
            return Err("E_BOOK_NOT_FOUND".into());
        }
        let body = json!({"notebook":grant.notebook,"notebookMatch":"id","title":data["title"],"markdown":data["markdown"]});
        let mut call = routes::call(Op::NotesCreate, None, None, body.to_string().as_bytes())
            .map_err(|e| e.code)?;
        call.client = Some(routes::Client {
            name: "Grok Bot".into(),
            session: hash::sha256_hex(grant.device.as_bytes())[..11].to_string(),
        });
        let api = self.app.state::<Arc<HttpApi>>();
        let db = Connection::open(&self.receipts).map_err(|_| STORE)?;
        receipt(
            &db,
            &grant.notebook,
            key,
            || {
                let query = format!("q=bookId%3A{}%20{key}", grant.notebook);
                let search =
                    routes::call(Op::NotesSearch, None, Some(&query), &[]).map_err(|e| e.code)?;
                let value = api.capture_call(&search)?;
                let rows = value["results"].as_array().ok_or(STALE)?;
                if rows.len() != 1 {
                    return Err("E_CAPTURE_UNCONFIRMED".into());
                }
                let id = note_id(&rows[0])?;
                let candidate = id.clone();
                let book = grant.notebook.clone();
                let marker = format!("<!-- devot-capture {key} -->");
                let db = self.app.state::<storage::Db>();
                if !tauri::async_runtime::block_on(
                    db.call(move |store| store.matches_capture(&candidate, &book, &marker)),
                )
                .map_err(|_| STORE)?
                {
                    return Err("E_CAPTURE_UNCONFIRMED".into());
                }
                Ok(id)
            },
            || note_id(&api.capture_call(&call)?),
        )
    }
}

fn consume_offer<T>(
    pending: &Mutex<Option<(String, Instant)>>,
    revision: &str,
    action: impl FnOnce(&str) -> Result<T, String>,
) -> Result<T, String> {
    let offer = lock(pending)
        .as_ref()
        .filter(|(s, t)| t.elapsed().as_secs() < 300 && hash::sha256_hex(s.as_bytes()) == revision)
        .cloned()
        .ok_or(STALE)?;
    let result = action(&offer.0)?;
    let mut current = lock(pending);
    if current.as_ref() == Some(&offer) {
        current.take();
    }
    Ok(result)
}

fn note_id(value: &Value) -> Result<String, String> {
    value["id"]
        .as_str()
        .filter(|s| storage::valid_note_id(s))
        .map(str::to_string)
        .ok_or_else(|| "E_CAPTURE_UNCONFIRMED".into())
}

fn receipt(
    db: &Connection,
    book: &str,
    key: &str,
    recover: impl FnOnce() -> Result<String, String>,
    create: impl FnOnce() -> Result<String, String>,
) -> Result<Value, String> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS receipts(book TEXT NOT NULL, key TEXT NOT NULL, note TEXT, PRIMARY KEY(book,key)) STRICT").map_err(|_|STORE)?;
    let previous: Option<Option<String>> = db
        .query_row(
            "SELECT note FROM receipts WHERE book=?1 AND key=?2",
            params![book, key],
            |row| row.get(0),
        )
        .optional()
        .map_err(|_| STORE)?;
    let (status, id) = match previous {
        Some(Some(id)) => return Ok(json!({"status":"already_collected","id":id})),
        Some(None) => ("already_collected", recover()?),
        None => {
            db.execute(
                "INSERT INTO receipts(book,key) VALUES(?1,?2)",
                params![book, key],
            )
            .map_err(|_| STORE)?;
            match create() {
                Ok(id) => ("saved", id),
                Err(code) => {
                    // These say the article was not saved, so the next pull may save it; any other
                    // failure may have saved it, and is recovered by its marker instead.
                    if matches!(
                        code.as_str(),
                        "E_HTTP_READ_ONLY"
                            | "E_APP_QUITTING"
                            | "E_LICENCE_REQUIRED"
                            | "E_MCP_ACCESS_OFF"
                            | "E_BOOK_NOT_FOUND"
                            | "E_HTTP_API_UNAVAILABLE"
                            | "E_CORE_NOT_READY"
                            | "E_STORAGE_BUSY"
                    ) {
                        db.execute(
                            "DELETE FROM receipts WHERE book=?1 AND key=?2",
                            params![book, key],
                        )
                        .map_err(|_| STORE)?;
                    }
                    return Err(code);
                }
            }
        }
    };
    db.execute(
        "UPDATE receipts SET note=?3 WHERE book=?1 AND key=?2",
        params![book, key, id],
    )
    .map_err(|_| STORE)?;
    Ok(json!({"status":status,"id":id}))
}

fn book_name<'a>(value: &'a Value, id: &str) -> Option<&'a str> {
    value["notebooks"]
        .as_array()?
        .iter()
        .find(|v| v["id"].as_str() == Some(id))?["name"]
        .as_str()
}

fn field<'a>(v: &'a Value, key: &str) -> Result<&'a str, String> {
    v[key]
        .as_str()
        .filter(|s| {
            s.len() == 43
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
        })
        .ok_or_else(|| STALE.into())
}

fn post(path: &str, body: Value) -> Result<(u16, Value), String> {
    let origin = ORIGIN.ok_or(STALE)?;
    let url = net::https_url(&format!("{origin}{path}"))?;
    if url.origin().ascii_serialization() != origin {
        return Err("E_GATEWAY_CONFIG".into());
    }
    let answer = net::post(&net::Post {
        url: &url,
        body: &body.to_string(),
        accept: "application/json",
        content_type: "application/json",
        timeout: Duration::from_secs(28),
        max_bytes: 1024 * 1024,
    })?;
    if answer.status == 401 {
        return Ok((401, Value::Null));
    }
    if !matches!(answer.status, 200 | 202) || answer.truncated {
        return Err("E_GATEWAY_REQUEST".into());
    }
    Ok((
        answer.status,
        serde_json::from_slice(&answer.body).map_err(|_| STALE)?,
    ))
}

/// Pulls stop at a byte budget, so another one follows while articles wait, unless one failed
/// and would only fail again at once.
fn collect_again(pulled: usize, saved: usize, waiting: u64) -> bool {
    pulled > 0 && saved == pulled && waiting > saved as u64
}

/// 5 s after one failure, doubling to at most 15 minutes, so an outage or a revoked origin
/// does not keep the Mac's network busy.
fn backoff(failures: u32) -> Duration {
    RETRY_FIRST
        .saturating_mul(1 << failures.saturating_sub(1).min(16))
        .min(RETRY_MAX)
}

/// Waits out a retry delay, ending it early once a consent or disconnect changes the grant.
/// `changes` is counted before the waker takes `guarded`, so a change between the failure and
/// the wait is not lost.
fn rest<T>(wake: &Condvar, guarded: &Mutex<T>, changes: &AtomicU64, delay: Duration, seen: u64) {
    let _ = wake.wait_timeout_while(lock(guarded), delay, |_| {
        changes.load(Ordering::SeqCst) == seen
    });
}

pub fn on_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    if ORIGIN.is_some()
        && matches!(event, tauri::WindowEvent::Focused(true))
        && crate::main_windows::is_main(window.label())
        && let Some(inbox) = window.app_handle().try_state::<Arc<Inbox>>()
    {
        inbox.nudge();
    }
}

pub(crate) fn install(app: &tauri::App, dir: &Path) {
    let inbox = Arc::new(Inbox {
        app: app.handle().clone(),
        receipts: dir.join("grok-receipts.sqlite"),
        pending: Mutex::default(),
        current: Mutex::default(),
        loaded: Mutex::default(),
        wake: Condvar::new(),
        changes: AtomicU64::new(0),
        signal: Mutex::default(),
        rested: Condvar::new(),
        waiting: Mutex::default(),
        failed: Mutex::default(),
        collected: Mutex::default(),
    });
    app.manage(inbox.clone());
    if ORIGIN.is_some() {
        std::thread::spawn(move || {
            let mut failures = 0;
            loop {
                let seen = inbox.changes.load(Ordering::SeqCst);
                if let Ok(wait) = inbox.step() {
                    failures = 0;
                    if !wait.is_zero() {
                        rest(&inbox.rested, &inbox.signal, &inbox.changes, wait, seen);
                    }
                } else {
                    failures += 1;
                    let delay = if inbox.revoking() {
                        backoff(failures).min(REVOKE_RETRY_MAX)
                    } else {
                        backoff(failures)
                    };
                    rest(&inbox.rested, &inbox.signal, &inbox.changes, delay, seen);
                }
            }
        });
    }
}

async fn work<T: Send + 'static>(
    inbox: State<'_, Arc<Inbox>>,
    f: impl FnOnce(&Inbox) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let inbox = inbox.inner().clone();
    tauri::async_runtime::spawn_blocking(move || f(&inbox))
        .await
        .map_err(|_| STALE)?
}

#[tauri::command]
pub async fn grok_status(inbox: State<'_, Arc<Inbox>>) -> Result<Value, String> {
    work(inbox, Inbox::status).await
}
#[tauri::command]
pub async fn grok_consent(
    inbox: State<'_, Arc<Inbox>>,
    revision: String,
    notebook: Option<String>,
) -> Result<(), String> {
    work(inbox, move |i| i.consent(&revision, notebook)).await
}
#[tauri::command]
pub async fn grok_disconnect(inbox: State<'_, Arc<Inbox>>, revision: String) -> Result<(), String> {
    work(inbox, move |i| i.disconnect(&revision)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn failures_back_off_to_a_cap() {
        assert_eq!(backoff(1), Duration::from_secs(5));
        assert_eq!(backoff(2), Duration::from_secs(10));
        assert_eq!(backoff(5), Duration::from_secs(80));
        assert_eq!(backoff(9), RETRY_MAX);
        assert_eq!(backoff(u32::MAX), RETRY_MAX);
    }

    #[test]
    fn a_grant_change_ends_the_retry_delay() {
        let shared = Arc::new((Condvar::new(), Mutex::new(()), AtomicU64::new(0)));
        let other = shared.clone();
        let started = Instant::now();
        let changer = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(50));
            let _guard = lock(&other.1);
            other.2.fetch_add(1, Ordering::SeqCst);
            other.0.notify_all();
        });
        rest(&shared.0, &shared.1, &shared.2, Duration::from_secs(60), 0);
        changer.join().unwrap();
        assert!(started.elapsed() < Duration::from_secs(30));
        let started = Instant::now();
        rest(&shared.0, &shared.1, &shared.2, Duration::from_secs(60), 0);
        assert!(
            started.elapsed() < Duration::from_secs(30),
            "a change before the wait is not lost"
        );
    }

    #[test]
    fn collection_continues_only_while_saved_articles_leave_more_waiting() {
        assert!(collect_again(6, 6, 40));
        assert!(!collect_again(6, 6, 6));
        assert!(!collect_again(6, 5, 40));
        assert!(!collect_again(0, 0, 3));
    }

    #[test]
    fn a_grant_saved_before_sealing_still_loads_for_revocation() {
        let grant: Grant = serde_json::from_str(
            r#"{"origin":"https://g.example","device":"d","notebook":"n","name":"N","phase":"Active"}"#,
        )
        .unwrap();
        assert!(grant.seal.is_empty());
        assert_eq!(grant.device, "d");
    }

    #[test]
    fn failed_approval_preserves_offer_and_completion_does_not_clear_a_newer_offer() {
        let pending = Mutex::new(Some(("first".to_owned(), Instant::now())));
        let revision = hash::sha256_hex(b"first");
        assert!(consume_offer(&pending, &revision, |_| Err::<(), _>("offline".into())).is_err());
        consume_offer(&pending, &revision, |_| {
            *lock(&pending) = Some(("next".into(), Instant::now()));
            Ok(())
        })
        .unwrap();
        consume_offer(&pending, &hash::sha256_hex(b"next"), |_| Ok(())).unwrap();
        assert!(lock(&pending).is_none());
    }

    #[test]
    fn shutdown_before_dispatch_allows_a_new_write_after_restart() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("receipts.sqlite");
        assert!(
            receipt(
                &Connection::open(&path).unwrap(),
                "a",
                "key",
                || panic!(),
                || Err("E_APP_QUITTING".into())
            )
            .is_err()
        );
        assert_eq!(
            receipt(
                &Connection::open(path).unwrap(),
                "a",
                "key",
                || panic!(),
                || Ok("new".into())
            )
            .unwrap()["status"],
            "saved"
        );
    }

    #[test]
    fn a_busy_store_or_a_core_still_starting_allows_the_write_on_the_next_pull() {
        for code in ["E_STORAGE_BUSY", "E_CORE_NOT_READY"] {
            let dir = tempfile::tempdir().unwrap();
            let db = Connection::open(dir.path().join("receipts.sqlite")).unwrap();
            assert_eq!(
                receipt(&db, "a", "key", || panic!(), || Err(code.into())).unwrap_err(),
                code
            );
            assert_eq!(
                receipt(&db, "a", "key", || panic!(), || Ok("new".into())).unwrap()["status"],
                "saved"
            );
        }
    }

    #[test]
    fn ambiguous_write_recovers_without_replaying_even_after_restart() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("receipts.sqlite");
        let fail = || Err("E_HTTP_API_TIMEOUT".to_owned());
        assert!(
            receipt(
                &Connection::open(&file).unwrap(),
                "a",
                "key",
                || panic!(),
                fail
            )
            .is_err()
        );
        let db = Connection::open(file).unwrap();
        assert_eq!(
            receipt(&db, "a", "key", || Ok("old".into()), || panic!()).unwrap()["id"],
            "old"
        );
        assert_eq!(
            receipt(&db, "a", "key", || panic!(), || panic!()).unwrap()["status"],
            "already_collected"
        );
        assert_eq!(
            receipt(&db, "b", "key", || panic!(), || Ok("new".into())).unwrap()["status"],
            "saved"
        );
    }
}
