//! Revise's Claude Code route (docs/specs/revising.md): the Claude Code conversation that wrote a note is found by the note's
//! ID in its transcript, and a change asked for in Devot goes back to it. The conversation is resumed as a copy that is not
//! saved, with no built-in tools and only Devot's own MCP server, so all it can do is read the note and write it back; that
//! write is an MCP write, which the review notice shows as any agent's.
use std::ffi::OsStr;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime};

use serde_json::Value;

use crate::ai::cli::{cli_path_for, find_claude, is_executable};

/// Older transcripts are left alone: a revision goes to a conversation that is still recent.
const MAX_AGE: Duration = Duration::from_secs(60 * 60 * 24 * 60);
/// The newest transcripts looked through, and the most read in all, so a long history never stalls the field.
const MAX_FILES: usize = 300;
const MAX_BYTES: u64 = 128 * 1024 * 1024;
/// A lookup is kept this long, so opening the field again does not read the transcripts again.
const KEEP_FOUND: Duration = Duration::from_secs(60);
/// A resumed conversation that reads and writes one note is done well within this.
const RUN_LIMIT: Duration = Duration::from_secs(10 * 60);
const MAX_PROMPT_BYTES: usize = 256 * 1024;
const MAX_OUTPUT_BYTES: u64 = 4 * 1024 * 1024;
/// The tools of Devot's MCP server the resumed conversation may use without asking.
const ALLOWED_TOOLS: &str = "mcp__devot__read_note mcp__devot__update_note";
/// Allowing a tool only spares its prompt: every other tool of Devot's server is denied by name.
const DENIED_TOOLS: &str = "mcp__devot__list_notebooks mcp__devot__search_notes mcp__devot__list_tags \
     mcp__devot__create_note mcp__devot__append_to_note mcp__devot__trash_note mcp__devot__create_notebook";
/// The conversation's folder may hold project settings with hooks; none run for a revision.
const SETTINGS: &str = r#"{"disableAllHooks":true}"#;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Session {
    pub id: String,
    /// Claude Code finds a conversation by the folder it ran in.
    pub cwd: PathBuf,
}

/// Note IDs are UUIDs; anything else never reaches the transcripts.
fn valid_note_id(id: &str) -> bool {
    (8..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
}

fn valid_session_id(id: &str) -> bool {
    (8..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

/// Claude Code's transcripts: `projects/<folder>/<session>.jsonl` under its config folder.
fn projects_dir(home: &Path, env: impl Fn(&str) -> Option<std::ffi::OsString>) -> PathBuf {
    env("CLAUDE_CONFIG_DIR")
        .filter(|dir| !dir.is_empty())
        .map_or_else(|| home.join(".claude"), PathBuf::from)
        .join("projects")
}

fn transcripts(projects: &Path, now: SystemTime) -> Vec<(SystemTime, PathBuf)> {
    let Ok(folders) = std::fs::read_dir(projects) else {
        return Vec::new();
    };
    let mut found: Vec<(SystemTime, PathBuf)> = folders
        .flatten()
        .filter(|folder| folder.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter_map(|folder| std::fs::read_dir(folder.path()).ok())
        .flat_map(|files| files.flatten())
        .filter(|file| file.path().extension() == Some(OsStr::new("jsonl")))
        .filter_map(|file| {
            let meta = file.metadata().ok().filter(std::fs::Metadata::is_file)?;
            let modified = meta.modified().ok()?;
            let age = now.duration_since(modified).unwrap_or_default();
            (age <= MAX_AGE).then(|| (modified, file.path()))
        })
        .collect();
    found.sort_by_key(|entry| std::cmp::Reverse(entry.0));
    found.truncate(MAX_FILES);
    found
}

fn line_cwd(line: &str) -> Option<PathBuf> {
    let value: Value = serde_json::from_str(line).ok()?;
    let cwd = value.get("cwd")?.as_str()?;
    Path::new(cwd).is_absolute().then(|| PathBuf::from(cwd))
}

/// Reads a transcript line's tool blocks: collects the IDs of its `create_note` calls, and sets
/// `wrote` for an `update_note` call on the note or a `create_note` result that carries its ID.
fn tool_blocks(value: &Value, note_id: &str, created: &mut Vec<String>, wrote: &mut bool) {
    match value {
        Value::Object(map) => {
            let text = |key: &str| map.get(key).and_then(Value::as_str).unwrap_or_default();
            match text("type") {
                "tool_use" if text("name").ends_with("create_note") => {
                    created.push(text("id").to_owned());
                }
                "tool_use" if text("name").ends_with("update_note") => {
                    *wrote |= map.get("input").and_then(|input| input.get("id"))
                        == Some(&Value::from(note_id));
                }
                "tool_result" if created.iter().any(|call| call == text("tool_use_id")) => {
                    *wrote |= map
                        .get("content")
                        .is_some_and(|content| content.to_string().contains(note_id));
                }
                _ => {}
            }
            map.values()
                .for_each(|inner| tool_blocks(inner, note_id, created, wrote));
        }
        Value::Array(items) => items
            .iter()
            .for_each(|inner| tool_blocks(inner, note_id, created, wrote)),
        _ => {}
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Naming {
    /// The ID appears, as a read or a list would leave it.
    Named,
    /// A `create_note` result or an `update_note` call carries the ID.
    Wrote,
}

struct Scanned {
    naming: Option<Naming>,
    cwd: Option<PathBuf>,
    read: u64,
}

/// Reads a transcript line by line, at most `budget` bytes of it, so its size is never held in memory.
fn scan(path: &Path, note_id: &str, budget: u64) -> Option<Scanned> {
    let file = std::fs::File::open(path).ok()?;
    let mut lines = BufReader::new(file.take(budget));
    let mut scanned = Scanned {
        naming: None,
        cwd: None,
        read: 0,
    };
    let mut created = Vec::new();
    let mut bytes = Vec::new();
    loop {
        bytes.clear();
        let read = lines.read_until(b'\n', &mut bytes).ok()?;
        if read == 0 {
            break;
        }
        scanned.read += read as u64;
        let line = String::from_utf8_lossy(&bytes);
        if scanned.cwd.is_none() && line.contains("\"cwd\"") {
            scanned.cwd = line_cwd(&line);
        }
        let names = line.contains(note_id);
        let mut wrote = false;
        if (names || line.contains("create_note"))
            && let Ok(value) = serde_json::from_str::<Value>(&line)
        {
            tool_blocks(&value, note_id, &mut created, &mut wrote);
        }
        if names {
            let naming = if wrote { Naming::Wrote } else { Naming::Named };
            scanned.naming = scanned.naming.max(Some(naming));
        }
        if scanned.naming == Some(Naming::Wrote) && scanned.cwd.is_some() {
            break;
        }
    }
    Some(scanned)
}

/// The newest conversation that wrote the note; when none did, the newest whose transcript names it.
pub fn find_session(projects: &Path, note_id: &str, now: SystemTime) -> Option<Session> {
    if !valid_note_id(note_id) {
        return None;
    }
    let mut budget = MAX_BYTES;
    let mut named = None;
    for (_, path) in transcripts(projects, now) {
        if budget == 0 {
            break;
        }
        let Some(scanned) = scan(&path, note_id, budget) else {
            continue;
        };
        budget = budget.saturating_sub(scanned.read);
        let (Some(naming), Some(cwd)) = (scanned.naming, scanned.cwd) else {
            continue;
        };
        let Some(id) = path
            .file_stem()
            .and_then(OsStr::to_str)
            .filter(|id| valid_session_id(id))
            .map(str::to_owned)
        else {
            continue;
        };
        let session = Session { id, cwd };
        if naming == Naming::Wrote {
            return Some(session);
        }
        named.get_or_insert(session);
    }
    named
}

/// Never puts the prompt in `argv`: it goes on `stdin`.
pub fn resume_args(session: &str, bridge: &str) -> Vec<String> {
    let servers = serde_json::json!({
        "mcpServers": { "devot": { "command": bridge, "args": ["--cli", "mcp"] } }
    });
    vec![
        "-p".into(),
        "--resume".into(),
        session.into(),
        "--fork-session".into(),
        "--no-session-persistence".into(),
        "--tools".into(),
        String::new(),
        "--strict-mcp-config".into(),
        "--mcp-config".into(),
        servers.to_string(),
        "--allowedTools".into(),
        ALLOWED_TOOLS.into(),
        "--disallowedTools".into(),
        DENIED_TOOLS.into(),
        "--settings".into(),
        SETTINGS.into(),
        "--output-format".into(),
        "json".into(),
    ]
}

/// Claude Code's `json` answer says whether the turn failed.
fn finished(out: &[u8]) -> Result<(), &'static str> {
    let value: Value = serde_json::from_slice(out).map_err(|_| "E_REVISE_SESSION_FAILED")?;
    if value.get("is_error").and_then(Value::as_bool) == Some(false) {
        Ok(())
    } else {
        Err("E_REVISE_SESSION_FAILED")
    }
}

fn run(cli: &Path, session: &Session, bridge: &str, prompt: &str) -> Result<(), &'static str> {
    if !session.cwd.is_dir() {
        return Err("E_REVISE_SESSION_GONE");
    }
    let mut child = Command::new(cli)
        .args(resume_args(&session.id, bridge))
        .current_dir(&session.cwd)
        .env("PATH", cli_path_for(cli))
        .env_remove("CLAUDECODE")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "E_REVISE_SESSION_FAILED")?;
    if let Some(mut stdin) = child.stdin.take() {
        let prompt = prompt.to_owned();
        std::thread::spawn(move || {
            let _ = stdin.write_all(prompt.as_bytes());
        });
    }
    let stdout = child.stdout.take().ok_or("E_REVISE_SESSION_FAILED")?;
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    std::thread::spawn(move || {
        let mut out = Vec::new();
        let _ = stdout.take(MAX_OUTPUT_BYTES).read_to_end(&mut out);
        let _ = tx.send(out);
    });
    let out = rx.recv_timeout(RUN_LIMIT);
    let deadline = Instant::now() + Duration::from_secs(5);
    while child.try_wait().ok().flatten().is_none() {
        if Instant::now() >= deadline || out.is_err() {
            let _ = child.kill();
            let _ = child.wait();
            return Err("E_REVISE_SESSION_TIMEOUT");
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    finished(&out.map_err(|_| "E_REVISE_SESSION_TIMEOUT")?)
}

static FOUND: Mutex<Vec<(String, Instant, Option<Session>)>> = Mutex::new(Vec::new());
/// Notes with a revision still running: a second one waits its turn, so two runs never write the note over each other.
static RUNNING: Mutex<Vec<String>> = Mutex::new(Vec::new());

struct Running(String);

impl Running {
    fn start(note_id: &str) -> Result<Self, &'static str> {
        let mut running = RUNNING.lock().map_err(|_| "E_REVISE_SESSION_FAILED")?;
        if running.iter().any(|id| id == note_id) {
            return Err("E_REVISE_BUSY");
        }
        running.push(note_id.to_owned());
        Ok(Self(note_id.to_owned()))
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        if let Ok(mut running) = RUNNING.lock() {
            running.retain(|id| *id != self.0);
        }
    }
}

fn home() -> Result<PathBuf, &'static str> {
    std::env::home_dir()
        .filter(|home| !home.as_os_str().is_empty())
        .ok_or("E_REVISE_NO_HOME")
}

fn cached_session(note_id: &str) -> Result<Option<Session>, &'static str> {
    if !valid_note_id(note_id) {
        return Err("E_REVISE_NOTE_ID");
    }
    let now = Instant::now();
    if let Ok(found) = FOUND.lock()
        && let Some((_, _, session)) = found
            .iter()
            .find(|(id, at, _)| id == note_id && now.duration_since(*at) < KEEP_FOUND)
    {
        return Ok(session.clone());
    }
    let projects = projects_dir(&home()?, |name| std::env::var_os(name));
    let session = find_session(&projects, note_id, SystemTime::now());
    if let Ok(mut found) = FOUND.lock() {
        found.retain(|(id, at, _)| id != note_id && now.duration_since(*at) < KEEP_FOUND);
        found.push((note_id.to_owned(), now, session.clone()));
    }
    Ok(session)
}

fn claude_cli() -> Option<PathBuf> {
    let home = home().ok();
    find_claude(
        std::env::var_os("PATH").as_deref(),
        home.as_deref(),
        is_executable,
    )
}

/// Whether the note's Claude Code conversation can be found, and Claude Code run.
#[tauri::command]
pub async fn revise_session_find(note_id: String) -> Result<bool, String> {
    crate::task::blocking("E_REVISE_SESSION_FAILED", move || {
        Ok(cached_session(&note_id)?.is_some() && claude_cli().is_some())
    })
    .await
}

/// Sends the change to the note's Claude Code conversation and waits for its turn to end.
#[tauri::command]
pub async fn revise_session_send(note_id: String, prompt: String) -> Result<(), String> {
    crate::task::blocking("E_REVISE_SESSION_FAILED", move || {
        if prompt.trim().is_empty() || prompt.len() > MAX_PROMPT_BYTES {
            return Err("E_REVISE_PROMPT");
        }
        let session = cached_session(&note_id)?.ok_or("E_REVISE_NO_SESSION")?;
        let _running = Running::start(&note_id)?;
        let cli = claude_cli().ok_or("E_REVISE_NO_CLAUDE")?;
        let bridge = std::env::current_exe().map_err(|_| "E_REVISE_NO_APP")?;
        let bridge = bridge.to_str().ok_or("E_REVISE_NO_APP")?;
        run(&cli, &session, bridge, &prompt)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    const NOTE: &str = "01a2392d-7c4d-7000-a16a-d4d8abdba215";

    fn transcript(projects: &Path, folder: &str, session: &str, lines: &[&str]) -> PathBuf {
        let dir = projects.join(folder);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join(format!("{session}.jsonl"));
        fs::write(&path, lines.join("\n")).unwrap();
        path
    }

    fn touch(path: &Path, at: SystemTime) {
        fs::File::options()
            .write(true)
            .open(path)
            .unwrap()
            .set_modified(at)
            .unwrap();
    }

    #[test]
    fn a_note_takes_one_revision_at_a_time() {
        let first = Running::start(NOTE).unwrap();
        assert_eq!(Running::start(NOTE).err(), Some("E_REVISE_BUSY"));
        drop(first);
        assert!(Running::start(NOTE).is_ok());
    }

    #[test]
    fn finds_the_newest_conversation_that_names_the_note() {
        let dir = tempfile::tempdir().unwrap();
        let now = SystemTime::now();
        let older = transcript(
            dir.path(),
            "-Users-me-a",
            "11111111-aaaa",
            &[
                r#"{"cwd":"/Users/me/a","type":"user"}"#,
                &format!(r#"{{"text":"made {NOTE}"}}"#),
            ],
        );
        touch(&older, now - Duration::from_secs(3600));
        transcript(
            dir.path(),
            "-Users-me-b",
            "22222222-bbbb",
            &[
                r#"{"type":"summary"}"#,
                r#"{"cwd":"/Users/me/b","type":"user"}"#,
                &format!(r#"{{"text":"{NOTE}"}}"#),
            ],
        );
        transcript(
            dir.path(),
            "-Users-me-c",
            "33333333-cccc",
            &[r#"{"cwd":"/Users/me/c"}"#],
        );
        assert_eq!(
            find_session(dir.path(), NOTE, now),
            Some(Session {
                id: "22222222-bbbb".into(),
                cwd: PathBuf::from("/Users/me/b"),
            })
        );
    }

    #[test]
    fn the_conversation_that_wrote_the_note_wins_over_a_newer_one_that_read_it() {
        let dir = tempfile::tempdir().unwrap();
        let now = SystemTime::now();
        let made = transcript(
            dir.path(),
            "-Users-me-a",
            "11111111-aaaa",
            &[
                r#"{"cwd":"/Users/me/a","type":"assistant","message":{"content":[{"type":"tool_use","id":"toolu_made","name":"mcp__devot__create_note","input":{"title":"Plan"}}]}}"#,
                &format!(
                    r#"{{"type":"user","message":{{"content":[{{"type":"tool_result","tool_use_id":"toolu_made","content":"{{\"id\":\"{NOTE}\"}}"}}]}}}}"#
                ),
            ],
        );
        touch(&made, now - Duration::from_secs(7200));
        let changed = transcript(
            dir.path(),
            "-Users-me-b",
            "22222222-bbbb",
            &[
                r#"{"cwd":"/Users/me/b","type":"user"}"#,
                &format!(
                    r#"{{"message":{{"content":[{{"type":"tool_use","id":"toolu_x","name":"mcp__devot__update_note","input":{{"id":"{NOTE}"}}}}]}}}}"#
                ),
            ],
        );
        touch(&changed, now - Duration::from_secs(3600));
        transcript(
            dir.path(),
            "-Users-me-c",
            "33333333-cccc",
            &[
                r#"{"cwd":"/Users/me/c","type":"user"}"#,
                &format!(
                    r#"{{"message":{{"content":[{{"type":"tool_use","id":"toolu_y","name":"mcp__devot__read_note","input":{{"id":"{NOTE}"}}}}]}}}}"#
                ),
                &format!(
                    r#"{{"type":"user","message":{{"content":"Do not call update_note on {NOTE}"}}}}"#
                ),
                r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"toolu_other","name":"mcp__devot__create_note","input":{"title":"Other"}}]}}"#,
                &format!(
                    r#"{{"type":"user","message":{{"content":[{{"type":"tool_result","tool_use_id":"toolu_other","content":"{{\"id\":\"other\"}}"}},{{"type":"tool_result","tool_use_id":"toolu_y","content":"{NOTE}"}}]}}}}"#
                ),
            ],
        );
        assert_eq!(
            find_session(dir.path(), NOTE, now).map(|session| session.id),
            Some("22222222-bbbb".into())
        );
        fs::remove_file(&changed).unwrap();
        assert_eq!(
            find_session(dir.path(), NOTE, now).map(|session| session.id),
            Some("11111111-aaaa".into())
        );
    }

    #[test]
    fn leaves_out_old_transcripts_and_strange_ids() {
        let dir = tempfile::tempdir().unwrap();
        let now = SystemTime::now();
        let old = transcript(
            dir.path(),
            "-Users-me-a",
            "11111111-aaaa",
            &[r#"{"cwd":"/Users/me/a"}"#, NOTE],
        );
        touch(&old, now - MAX_AGE - Duration::from_secs(60));
        assert_eq!(find_session(dir.path(), NOTE, now), None);
        assert_eq!(find_session(dir.path(), "../etc", now), None);
        assert_eq!(find_session(&dir.path().join("missing"), NOTE, now), None);
    }

    #[test]
    fn a_transcript_without_its_folder_is_skipped() {
        let dir = tempfile::tempdir().unwrap();
        transcript(
            dir.path(),
            "-x",
            "11111111-aaaa",
            &[NOTE, r#"{"cwd":"relative"}"#],
        );
        assert_eq!(find_session(dir.path(), NOTE, SystemTime::now()), None);
    }

    #[test]
    fn transcripts_live_under_the_config_folder() {
        let home = Path::new("/Users/me");
        assert_eq!(projects_dir(home, |_| None), home.join(".claude/projects"));
        let custom = projects_dir(home, |name| {
            (name == "CLAUDE_CONFIG_DIR").then(|| "/elsewhere".into())
        });
        assert_eq!(custom, PathBuf::from("/elsewhere/projects"));
    }

    #[test]
    fn resumes_a_copy_with_only_devots_note_tools() {
        let args = resume_args(
            "22222222-bbbb",
            "/Applications/Devot.app/Contents/MacOS/devot",
        );
        let at = |flag: &str| args.iter().position(|a| a == flag).unwrap();
        assert_eq!(args[at("--resume") + 1], "22222222-bbbb");
        assert_eq!(args[at("--tools") + 1], "");
        assert!(args.contains(&"--fork-session".into()));
        assert!(args.contains(&"--no-session-persistence".into()));
        assert!(args.contains(&"--strict-mcp-config".into()));
        let servers: Value = serde_json::from_str(&args[at("--mcp-config") + 1]).unwrap();
        assert_eq!(
            servers["mcpServers"]["devot"]["args"],
            serde_json::json!(["--cli", "mcp"])
        );
        assert_eq!(args[at("--allowedTools") + 1], ALLOWED_TOOLS);
        let denied = &args[at("--disallowedTools") + 1];
        for tool in [
            "create_note",
            "append_to_note",
            "trash_note",
            "create_notebook",
        ] {
            assert!(denied.contains(&format!("mcp__devot__{tool}")));
        }
        assert!(!denied.contains("read_note") && !denied.contains("update_note"));
        let settings: Value = serde_json::from_str(&args[at("--settings") + 1]).unwrap();
        assert_eq!(settings["disableAllHooks"], true);
        assert_eq!(args[at("--output-format") + 1], "json");
    }

    #[test]
    fn reads_whether_the_turn_failed() {
        assert_eq!(finished(br#"{"is_error":false,"result":"Done"}"#), Ok(()));
        assert_eq!(
            finished(br#"{"is_error":true}"#),
            Err("E_REVISE_SESSION_FAILED")
        );
        assert_eq!(finished(b"not json"), Err("E_REVISE_SESSION_FAILED"));
    }

    #[cfg(unix)]
    #[test]
    fn runs_claude_in_the_conversations_folder_with_the_prompt_on_stdin() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let cli = dir.path().join("claude");
        let seen = dir.path().join("seen");
        fs::write(
            &cli,
            format!(
                "#!/bin/sh\npwd > '{0}'\ncat >> '{0}'\necho '{{\"is_error\":false}}'\n",
                seen.display()
            ),
        )
        .unwrap();
        fs::set_permissions(&cli, fs::Permissions::from_mode(0o755)).unwrap();
        let session = Session {
            id: "22222222-bbbb".into(),
            cwd: dir.path().to_path_buf(),
        };
        assert_eq!(run(&cli, &session, "/bin/devot", "Make it shorter"), Ok(()));
        let text = fs::read_to_string(&seen).unwrap();
        assert!(text.ends_with("Make it shorter"));
        let gone = Session {
            cwd: dir.path().join("gone"),
            ..session
        };
        assert_eq!(
            run(&cli, &gone, "/bin/devot", "x"),
            Err("E_REVISE_SESSION_GONE")
        );
    }
}
