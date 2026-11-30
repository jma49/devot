use super::notes::{
    BACKLINKS_SQL, MAX_HEAD_CHARS, NOTE_BODIES_SQL, NOTE_HEADS_SQL, NOTE_SUMMARIES_SQL,
    NOTES_LIST_SQL, TRASH_LIST_SQL,
};
use super::open::{MIGRATIONS, copy_pages, open_read_only};
use super::search::{
    ScanFolding, body_excerpt, caseless, fold, fold_text, scan_folding, search_sql,
};
use super::*;
use rusqlite::{OpenFlags, params};
use std::io::{BufRead, BufReader, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

fn note(id: &str, title: &str, updated_at: i64) -> NoteRecord {
    NoteRecord {
        id: id.into(),
        title: title.into(),
        title_hlc: format!("{updated_at:013}-0000-test"),
        body_md: format!("# {title}\n"),
        ydoc: vec![1, 2, 3, updated_at as u8],
        body_version: 0,
        book_id: None,
        book_hlc: String::new(),
        status: "none".into(),
        status_hlc: String::new(),
        pinned: false,
        pinned_hlc: String::new(),
        created_at: 1,
        updated_at,
        dates_hlc: String::new(),
        deleted_at: None,
        deleted_hlc: None,
    }
}

fn book(id: &str, name: &str, hlc: &str) -> BookRecord {
    BookRecord {
        id: id.into(),
        name: name.into(),
        name_hlc: hlc.into(),
        parent_id: None,
        parent_hlc: hlc.into(),
        created_at: 1,
        updated_at: 1,
        deleted_at: None,
        deleted_hlc: None,
        ai_access: false,
        ai_access_hlc: String::new(),
        sort_key: "a0".into(),
        sort_key_hlc: hlc.into(),
        icon: None,
        icon_color: None,
        icon_hlc: String::new(),
    }
}

fn version(id: &str, note_id: &str, at: i64, ydoc: &[u8]) -> RevisionRecord {
    RevisionRecord {
        id: id.into(),
        note_id: note_id.into(),
        kind: "body".into(),
        at,
        ydoc: Some(ydoc.to_vec()),
        length: Some(ydoc.len() as i64),
        value: None,
        words: None,
    }
}

fn event(id: &str, note_id: &str, kind: &str, at: i64, value: Option<&str>) -> RevisionRecord {
    RevisionRecord {
        id: id.into(),
        note_id: note_id.into(),
        kind: kind.into(),
        at,
        ydoc: None,
        length: None,
        value: value.map(String::from),
        words: None,
    }
}

fn words(terms: &[&str]) -> NoteQuery {
    NoteQuery {
        text: terms
            .iter()
            .map(|t| TextCondition {
                field: TextField::Any,
                value: t.to_string(),
                negate: false,
            })
            .collect(),
        sets: Vec::new(),
        pinned: None,
    }
}

fn temp_store() -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().expect("temp dir");
    let store = Store::open(&dir.path().join("devot.sqlite")).expect("open");
    (dir, store)
}

#[test]
fn migrates_a_new_database_to_the_current_schema() {
    let (_dir, store) = temp_store();
    assert_eq!(store.schema_version().unwrap(), SCHEMA_VERSION);
    assert!(store.integrity_ok().unwrap());
}

#[test]
fn reopening_does_not_reapply_migrations() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("devot.sqlite");
    let mut store = Store::open(&path).unwrap();
    store.put_note(&note("a", "Kept", 10), &[]).unwrap();
    drop(store);
    let store = Store::open(&path).unwrap();
    assert_eq!(store.schema_version().unwrap(), SCHEMA_VERSION);
    assert_eq!(store.list_notes().unwrap().len(), 1);
}

#[test]
fn refuses_a_database_from_a_newer_pen() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("devot.sqlite");
    drop(Store::open(&path).unwrap());
    let conn = Connection::open(&path).unwrap();
    conn.pragma_update(None, "user_version", SCHEMA_VERSION + 1)
        .unwrap();
    drop(conn);
    assert!(matches!(
        Store::open(&path),
        Err(StorageError::NewerSchema(_))
    ));
}

fn code(error: rusqlite::Error) -> String {
    StorageError::from(error).to_string()
}

#[test]
fn sqlite_failures_keep_their_kind_in_the_code() {
    let dir = tempfile::tempdir().unwrap();
    // Busy: another connection holds the write lock, and this one does not wait.
    let path = dir.path().join("busy.sqlite");
    let holder = Connection::open(&path).unwrap();
    holder
        .execute_batch("CREATE TABLE t(x); BEGIN IMMEDIATE; INSERT INTO t VALUES (1);")
        .unwrap();
    let waiting = Connection::open(&path).unwrap();
    waiting.busy_timeout(Duration::ZERO).unwrap();
    let busy = waiting.execute_batch("BEGIN IMMEDIATE").unwrap_err();
    assert_eq!(code(busy), "E_STORAGE_BUSY");
    drop(holder);
    let read_only = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    let error = read_only
        .execute("INSERT INTO t VALUES (2)", [])
        .unwrap_err();
    assert_eq!(code(error), "E_STORAGE_READONLY");
    let full = Connection::open(dir.path().join("full.sqlite")).unwrap();
    full.execute_batch("CREATE TABLE t(x); PRAGMA max_page_count = 3;")
        .unwrap();
    let error = full
        .execute("INSERT INTO t VALUES (zeroblob(100000))", [])
        .unwrap_err();
    assert_eq!(code(error), "E_STORAGE_FULL");
    let not_a_database = dir.path().join("devot.sqlite");
    std::fs::write(&not_a_database, "buy oat milk ".repeat(512)).unwrap();
    let error = Connection::open(&not_a_database)
        .unwrap()
        .execute_batch("SELECT * FROM sqlite_master")
        .unwrap_err();
    assert_eq!(code(error), "E_STORAGE_CORRUPT");
    let opened = Store::open(&not_a_database).err().unwrap();
    assert_eq!(opened.to_string(), "E_STORAGE_CORRUPT");
    // Cannot open: the file cannot be made or opened where it should be (a
    // folder that is missing or may not be written).
    let error = Connection::open(dir.path().join("missing").join("devot.sqlite")).unwrap_err();
    assert_eq!(code(error), "E_STORAGE_CANTOPEN");
    // An I/O failure comes from the disk itself; it is not made here.
    let io = rusqlite::Error::SqliteFailure(
        rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_IOERR_WRITE),
        None,
    );
    assert_eq!(code(io), "E_STORAGE_IO");
    // Anything else keeps the general code; SQLite's message, which can
    // quote the statement or its data, never shows.
    let other = Connection::open_in_memory()
        .unwrap()
        .execute_batch("SELECT * FROM \"Grocery list\"")
        .unwrap_err();
    assert_eq!(code(other), "E_STORAGE_SQLITE");
    assert_eq!(code(rusqlite::Error::InvalidQuery), "E_STORAGE_SQLITE");
}

#[test]
fn copying_pages_into_a_database_another_process_holds_gives_up_busy() {
    let dir = tempfile::tempdir().unwrap();
    let source_path = dir.path().join("source.sqlite");
    let dest_path = dir.path().join("dest.sqlite");
    Connection::open(&source_path)
        .unwrap()
        .execute_batch("CREATE TABLE t (x); INSERT INTO t VALUES (1);")
        .unwrap();
    let holder = Connection::open(&dest_path).unwrap();
    holder
        .execute_batch("CREATE TABLE u (y); BEGIN IMMEDIATE; INSERT INTO u VALUES (1);")
        .unwrap();
    let source = open_read_only(&source_path).unwrap();
    let mut dest = Connection::open(&dest_path).unwrap();
    dest.busy_timeout(Duration::ZERO).unwrap();
    let started = Instant::now();
    let error = copy_pages(&source, &mut dest, Duration::from_millis(200)).unwrap_err();
    assert_eq!(error.to_string(), "E_STORAGE_BUSY");
    assert!(started.elapsed() < Duration::from_secs(30), "it gave up");
    holder.execute_batch("COMMIT").unwrap();
    copy_pages(&source, &mut dest, Duration::from_millis(200)).unwrap();
}

#[test]
fn restoring_a_damaged_backup_is_refused_and_leaves_the_library_alone() {
    let dir = tempfile::tempdir().unwrap();
    let backup = dir.path().join("backup.sqlite");
    let (live_dir, mut store) = temp_store();
    store.put_note(&note("a", "Before", 10), &[]).unwrap();
    super::snapshot(&live_dir.path().join("devot.sqlite"), &backup).unwrap();
    let mut bytes = std::fs::read(&backup).unwrap();
    assert!(bytes.len() > 3 * 4096);
    bytes[4096..3 * 4096].fill(0xff);
    std::fs::write(&backup, bytes).unwrap();
    store.put_note(&note("b", "After", 20), &[]).unwrap();

    let refused = store.restore_from(&backup).unwrap_err();
    assert_eq!(refused.to_string(), "E_BACKUP_DAMAGED");
    let mut titles: Vec<String> = store
        .list_notes()
        .unwrap()
        .into_iter()
        .map(|n| n.title)
        .collect();
    titles.sort();
    assert_eq!(titles, ["After", "Before"]);
}

#[test]
fn upgrades_the_schema_v1_fixture() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("devot.sqlite");
    let fixture = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/tests/fixtures/schema-v1.sqlite"
    );
    std::fs::copy(fixture, &path).unwrap();
    let store = Store::open(&path).unwrap();
    assert_eq!(store.schema_version().unwrap(), SCHEMA_VERSION);
    let fixture_note = store
        .get_note("0192a6f0-0000-7000-8000-000000000001", false)
        .unwrap()
        .expect("fixture note survives the upgrade");
    assert_eq!(fixture_note.title, "Fixture note");
    assert_eq!(fixture_note.book_id, None, "v1 notes are in no notebook");
    assert_eq!(
        fixture_note.body_version, 0,
        "a body from before body versions is at version 0"
    );
    assert!(store.list_books().unwrap().is_empty());
}

/// Each released schema with every kind of row (see tests/fixtures/schema-fixtures.sql) upgrades
/// and reads back.
#[test]
fn upgrades_the_fixtures_of_released_schemas() {
    const LAUNCH: &str = "0192a6f0-0000-7000-8000-000000000001";
    const INBOX: &str = "0192a6f0-0000-7000-8000-000000000002";
    for name in [
        "schema-v18.sqlite",
        "schema-v19.sqlite",
        "schema-v23.sqlite",
    ] {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("devot.sqlite");
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures")
            .join(name);
        std::fs::copy(fixture, &path).unwrap();
        let store = Store::open(&path).unwrap();
        assert_eq!(store.schema_version().unwrap(), SCHEMA_VERSION, "{name}");
        assert!(store.integrity_ok().unwrap(), "{name}");

        let mut live: Vec<String> = store
            .list_notes()
            .unwrap()
            .into_iter()
            .map(|n| n.title)
            .collect();
        live.sort();
        assert_eq!(live, ["Inbox", "Launch"], "{name}");
        let launch = store.get_note(LAUNCH, false).unwrap().unwrap();
        assert_eq!(launch.status, "active");
        assert_eq!(launch.body_version, 4);
        assert_eq!(
            launch.book_id.as_deref(),
            Some("0192a6f0-0000-7000-8000-00000000b002")
        );
        assert!(store.get_note(INBOX, false).unwrap().unwrap().pinned);
        let trash = store.list_trash().unwrap();
        assert_eq!(trash.len(), 1, "{name}");
        assert_eq!(trash[0].title, "Trashed");
        assert!(
            store
                .get_note("0192a6f0-0000-7000-8000-000000000004", true)
                .unwrap()
                .is_none(),
            "{name}: the purged note stays purged"
        );

        let books = store.list_books().unwrap();
        assert_eq!(books.len(), 2, "{name}");
        assert!(books.iter().any(|b| b.icon.as_deref() == Some("star")));
        assert_eq!(store.list_tags().unwrap().len(), 1);
        assert!(
            store
                .get_note_tag(LAUNCH, "0192a6f0-0000-7000-8000-00000000c001")
                .unwrap()
                .is_some_and(|t| t.present)
        );
        let file = store
            .get_file("0192a6f0-0000-7000-8000-00000000f001")
            .unwrap()
            .unwrap();
        assert_eq!(file.note_id, LAUNCH);
        assert_eq!(file.data.len(), 9);
        let links: i64 = store
            .conn
            .query_row(
                "SELECT count(*) FROM links WHERE source_id = ?1 AND target_id = ?2",
                [LAUNCH, INBOX],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(links, 1, "{name}");
        assert_eq!(store.list_revisions(LAUNCH).unwrap().len(), 2, "{name}");
    }
}

/// v1.1.0's library is a synced one: its sync state, records of every kind and agent writes
/// come through the later migrations as they were.
#[test]
fn upgrades_the_synced_schema_v23_fixture() {
    const LAUNCH: &str = "0192a6f0-0000-7000-8000-000000000001";
    const BOARD: &str = "0192a6f0-0000-7000-8000-00000000f001";
    const PURGED_FILE: &str = "0192a6f0-0000-7000-8000-00000000f002";
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("devot.sqlite");
    let fixture = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/tests/fixtures/schema-v23.sqlite"
    );
    std::fs::copy(fixture, &path).unwrap();
    let store = Store::open(&path).unwrap();
    assert_eq!(store.schema_version().unwrap(), SCHEMA_VERSION);
    assert!(store.integrity_ok().unwrap());

    let state = store.sync_state().unwrap();
    assert!(state.contains(&("since".to_string(), "42".to_string())));
    assert!(state.contains(&("epoch".to_string(), "fixture-epoch".to_string())));
    let mut read = store
        .sync_read(&[LAUNCH.into(), BOARD.into(), PURGED_FILE.into()])
        .unwrap()
        .into_iter();
    let launch = read.next().unwrap().entry.unwrap();
    assert_eq!((launch.kind.as_str(), launch.version), ("note", 5));
    assert_eq!(launch.body_hlc, "0000001790000000010-0000-fixture");
    assert_eq!(
        launch.edits, launch.synced,
        "the note is as synced as it was"
    );
    let board = read.next().unwrap();
    assert_eq!(board.entry.unwrap().version, 8);
    assert_eq!(
        board.file.unwrap().note_hlc,
        "0000001790000000040-0000-fixture"
    );
    let purged = read.next().unwrap();
    assert!(
        purged.file.is_none(),
        "a purged attachment stays a tombstone"
    );
    assert_eq!(
        purged.entry.map(|e| (e.kind, e.version)),
        Some(("file".into(), 9))
    );
    let pending: Vec<String> = store
        .sync_pending("", 100)
        .unwrap()
        .into_iter()
        .map(|p| p.id)
        .collect();
    assert!(!pending.contains(&LAUNCH.to_string()));
    assert!(!pending.contains(&BOARD.to_string()));

    let writes = store.list_agent_writes(10).unwrap();
    assert_eq!(writes.len(), 1);
    assert_eq!((writes[0].write_id.as_str(), writes[0].seen), ("w1", false));
}

#[test]
fn round_trips_a_note() {
    let (_dir, mut store) = temp_store();
    let original = note("a", "First", 10);
    store.put_note(&original, &[]).unwrap();
    assert_eq!(
        store.get_note("a", false).unwrap(),
        Some(based_on(1, original))
    );
    assert_eq!(store.get_note("missing", false).unwrap(), None);
}

#[test]
fn purging_refuses_a_live_note_with_text_and_leaves_it_as_it_was() {
    let (_dir, mut store) = temp_store();
    store.put_note(&note("a", "Kept", 10), &[]).unwrap();
    let untitled = NoteRecord {
        title: String::new(),
        ..note("b", "", 10)
    };
    store.put_note(&untitled, &[]).unwrap();
    for id in ["a", "b"] {
        let refused = store
            .purge_note(id, 20, "0000000000000020-0000-test")
            .unwrap_err();
        assert_eq!(refused.to_string(), "E_NOTE_NOT_TRASHED", "{id}");
    }
    assert_eq!(store.get_note("a", false).unwrap().unwrap().title, "Kept");
    assert_eq!(store.get_note("b", false).unwrap().unwrap().body_md, "# \n");
}

#[test]
fn purges_a_trashed_note_an_empty_note_and_a_purge_from_another_device() {
    let (_dir, mut store) = temp_store();
    let trashed = NoteRecord {
        deleted_at: Some(11),
        deleted_hlc: Some("0000000000011-0000-test".into()),
        ..note("a", "Old", 10)
    };
    let empty = NoteRecord {
        title: String::new(),
        body_md: String::new(),
        ..note("b", "", 10)
    };
    store.put_note(&trashed, &[]).unwrap();
    store.put_note(&empty, &[]).unwrap();
    store.put_note(&note("c", "Synced", 10), &[]).unwrap();
    for id in ["a", "b", "missing"] {
        store
            .purge_note(id, 20, "0000000000000020-0000-test")
            .unwrap();
    }
    store
        .sync_purge("c", 20, "0000000000000020-0000-other")
        .unwrap();
    for id in ["a", "b", "c"] {
        assert_eq!(store.get_note(id, true).unwrap(), None, "{id}");
    }
    store
        .purge_note("a", 30, "0000000000000030-0000-test")
        .unwrap();
}

#[test]
fn reads_bodies_in_one_call_without_purged_or_unknown_notes() {
    let (_dir, mut store) = temp_store();
    for (id, title) in [("a", "First"), ("b", "Second"), ("c", "Third")] {
        store.put_note(&note(id, title, 10), &[]).unwrap();
    }
    let trashed = NoteRecord {
        deleted_at: Some(11),
        deleted_hlc: Some("0000000000011-0000-test".into()),
        ..based_on(1, note("b", "Second", 11))
    };
    store.put_note(&trashed, &[]).unwrap();
    store
        .trash_and_purge("c", 20, "0000000000000020-0000-test")
        .unwrap();
    let ids: Vec<String> = ["b", "missing", "a", "c"].map(String::from).into();
    let body = |id: &str, title: &str| NoteBody {
        id: id.into(),
        title: title.into(),
        body_md: format!("# {title}\n"),
    };
    assert_eq!(
        store.get_bodies(&ids).unwrap(),
        [body("b", "Second"), body("a", "First")]
    );

    let edited = NoteRecord {
        body_md: "- [x] done\n".into(),
        ..based_on(1, note("a", "First", 12))
    };
    store.put_note(&edited, &[]).unwrap();
    assert_eq!(
        store.get_bodies(&["a".to_string()]).unwrap()[0].body_md,
        "- [x] done\n"
    );
}

#[test]
fn reads_front_matter_heads_of_notes_that_open_with_a_fence() {
    let (_dir, mut store) = temp_store();
    let long = format!("---\nk: {}\n---\n", "\u{4e00}".repeat(9_000));
    for (id, body) in [
        ("a", "---\nrating: 4\n---\nBody"),
        ("b", "Body\n---\n"),
        ("c", long.as_str()),
    ] {
        store
            .put_note(
                &NoteRecord {
                    body_md: body.into(),
                    ..note(id, id, 10)
                },
                &[],
            )
            .unwrap();
    }
    let ids: Vec<String> = ["c", "missing", "b", "a"].map(String::from).into();
    let heads = store.get_heads(&ids).unwrap();
    assert_eq!(
        heads.iter().map(|h| h.id.as_str()).collect::<Vec<_>>(),
        ["c", "a"]
    );
    assert_eq!(heads[1].head, "---\nrating: 4\n---\nBody");
    assert_eq!(heads[0].head.chars().count(), MAX_HEAD_CHARS as usize);
}

#[test]
fn put_replaces_an_existing_note_but_keeps_created_at() {
    let (_dir, mut store) = temp_store();
    store.put_note(&note("a", "Old", 10), &[]).unwrap();
    let mut newer = based_on(1, note("a", "New", 20));
    newer.created_at = 999;
    store.put_note(&newer, &[]).unwrap();
    let stored = store.get_note("a", false).unwrap().unwrap();
    assert_eq!(stored.title, "New");
    assert_eq!(stored.created_at, 1, "created_at is set once");
}

#[test]
fn hand_set_dates_with_a_newer_hlc_replace_both_dates() {
    let (_dir, mut store) = temp_store();
    store.put_note(&note("a", "A", 50), &[]).unwrap();
    let mut set = based_on(1, note("a", "A", 50));
    set.created_at = 5;
    set.updated_at = 20;
    set.dates_hlc = "0000000000060-0000-test".into();
    store.put_note(&set, &[]).unwrap();
    let stored = store.get_note("a", false).unwrap().unwrap();
    assert_eq!((stored.created_at, stored.updated_at), (5, 20));

    let mut stale = based_on(2, note("a", "A", 30));
    stale.created_at = 1;
    store.put_note(&stale, &[]).unwrap();
    let stored = store.get_note("a", false).unwrap().unwrap();
    assert_eq!((stored.created_at, stored.updated_at), (5, 30));
    assert_eq!(stored.dates_hlc, "0000000000060-0000-test");
}

#[test]
fn lists_live_notes_newest_first_and_hides_the_trash() {
    let (_dir, mut store) = temp_store();
    store.put_note(&note("old", "Old", 10), &[]).unwrap();
    store.put_note(&note("new", "New", 30), &[]).unwrap();
    let mut trashed = note("gone", "Gone", 20);
    trashed.deleted_at = Some(25);
    trashed.deleted_hlc = Some("0000000000025-0000-test".into());
    store.put_note(&trashed, &[]).unwrap();

    let ids: Vec<_> = store
        .list_notes()
        .unwrap()
        .into_iter()
        .map(|n| n.id)
        .collect();
    assert_eq!(ids, ["new", "old"]);
    assert_eq!(store.get_note("gone", false).unwrap(), None);
}

#[test]
fn lists_a_page_outside_a_notebook_counting_only_what_is_left() {
    let (_dir, mut store) = temp_store();
    let in_book = |id: &str, book: &str, at: i64| NoteRecord {
        book_id: Some(book.into()),
        book_hlc: format!("{at:013}-0000-test"),
        ..note(id, id, at)
    };
    store.put_note(&note("a", "a", 10), &[]).unwrap();
    store.put_note(&in_book("b", "templates", 20), &[]).unwrap();
    store.put_note(&in_book("c", "other", 30), &[]).unwrap();
    store.put_note(&in_book("d", "templates", 40), &[]).unwrap();
    let ids = |book: Option<&str>, limit: Option<u32>| -> Vec<String> {
        store
            .list_notes_page(book, limit)
            .unwrap()
            .into_iter()
            .map(|n| n.id)
            .collect()
    };
    assert_eq!(ids(None, None), ["d", "c", "b", "a"]);
    assert_eq!(ids(None, Some(2)), ["d", "c"]);
    assert_eq!(ids(Some("templates"), None), ["c", "a"]);
    assert_eq!(ids(Some("templates"), Some(1)), ["c"]);
    assert!(ids(None, Some(0)).is_empty());
    assert_eq!(
        store.list_notes().unwrap(),
        store.list_notes_page(None, None).unwrap()
    );
}

#[test]
fn reads_the_list_rows_of_live_notes_by_id_in_list_order() {
    let (_dir, mut store) = temp_store();
    for (id, at) in [("a", 10), ("b", 20), ("c", 30), ("d", 40)] {
        store.put_note(&note(id, id, at), &[]).unwrap();
    }
    let trashed = NoteRecord {
        deleted_at: Some(41),
        deleted_hlc: Some("0000000000041-0000-test".into()),
        ..based_on(1, note("b", "b", 21))
    };
    store.put_note(&trashed, &[]).unwrap();
    store
        .trash_and_purge("c", 50, "0000000000000050-0000-test")
        .unwrap();
    let ids: Vec<String> = ["a", "b", "c", "missing", "d"].map(String::from).into();
    let listed: Vec<NoteSummary> = store
        .list_notes()
        .unwrap()
        .into_iter()
        .filter(|n| n.id == "a" || n.id == "d")
        .collect();
    assert_eq!(store.get_summaries(&ids).unwrap(), listed);
    assert!(store.get_summaries(&[]).unwrap().is_empty());
}

#[test]
fn opens_a_live_note_without_reading_its_body() {
    let (_dir, mut store) = temp_store();
    store.put_note(&note("a", "First", 10), &[]).unwrap();
    let trashed = NoteRecord {
        deleted_at: Some(11),
        deleted_hlc: Some("0000000000011-0000-test".into()),
        ..note("b", "Gone", 10)
    };
    store.put_note(&trashed, &[]).unwrap();
    let full = store.get_note("a", false).unwrap().unwrap();
    assert_eq!(
        store.open_note("a").unwrap(),
        Some(NoteRecord {
            body_md: String::new(),
            ..full
        })
    );
    assert_eq!(store.open_note("b").unwrap(), None);
    assert_eq!(store.open_note("missing").unwrap(), None);
}

#[test]
fn listed_and_found_notes_carry_their_creation_time() {
    let (_dir, mut store) = temp_store();
    let mut a = note("a", "Groceries", 30);
    a.created_at = 7;
    store.put_note(&a, &[]).unwrap();
    let listed = &store.list_notes().unwrap()[0];
    assert_eq!((listed.created_at, listed.updated_at), (7, 30));
    let found = &store.search_notes(&words(&["Groceries"]), 10).unwrap()[0];
    assert_eq!((found.created_at, found.updated_at), (7, 30));
    let short = &store.search_notes(&words(&["gr"]), 10).unwrap()[0];
    assert_eq!(short.created_at, 7);
}

#[test]
fn listed_and_found_notes_carry_their_body_version_though_the_update_time_stays() {
    let (_dir, mut store) = temp_store();
    store.put_note(&note("a", "Groceries", 30), &[]).unwrap();
    let listed = &store.list_notes().unwrap()[0];
    assert_eq!((listed.updated_at, listed.body_version), (30, 1));
    // An older edit merged in: the body moves on, the newer update time stays.
    let mut merged = based_on(1, note("a", "Groceries", 10));
    merged.body_md = "Merged in".into();
    store.put_note(&merged, &[]).unwrap();
    let listed = &store.list_notes().unwrap()[0];
    assert_eq!((listed.updated_at, listed.body_version), (30, 2));
    let found = &store.search_notes(&words(&["Groceries"]), 10).unwrap()[0];
    assert_eq!((found.updated_at, found.body_version), (30, 2));
    let short = &store.search_notes(&words(&["gr"]), 10).unwrap()[0];
    assert_eq!(short.body_version, 2);
}

#[test]
fn keeps_the_newer_value_of_each_note_field() {
    let (_dir, mut store) = temp_store();
    let mut newer = note("a", "New title", 30);
    newer.title_hlc = "0000000000000030-0000-a".into();
    newer.book_id = Some("book-2".into());
    newer.book_hlc = "0000000000000030-0000-a".into();
    store.put_note(&newer, &[]).unwrap();

    let mut stale = based_on(1, note("a", "Old title", 40));
    stale.title_hlc = "0000000000000010-0000-a".into();
    stale.book_id = Some("book-1".into());
    stale.book_hlc = "0000000000000010-0000-a".into();
    store.put_note(&stale, &[]).unwrap();

    let stored = store.get_note("a", false).unwrap().unwrap();
    assert_eq!(stored.title, "New title");
    assert_eq!(stored.book_id.as_deref(), Some("book-2"));
    assert_eq!(
        stored.body_md, stale.body_md,
        "the body is written as given"
    );
    assert_eq!(stored.updated_at, 40);
    assert_eq!(
        store.list_notes().unwrap()[0].book_id.as_deref(),
        Some("book-2")
    );
}

fn based_on(version: i64, note: NoteRecord) -> NoteRecord {
    NoteRecord {
        body_version: version,
        ..note
    }
}

#[test]
fn moves_the_body_version_on_with_each_write_based_on_it() {
    let (_dir, mut store) = temp_store();
    store.put_note(&note("a", "A", 10), &[]).unwrap();
    assert_eq!(store.get_note("a", false).unwrap().unwrap().body_version, 1);
    store
        .put_note(&based_on(1, note("a", "A", 11)), &[])
        .unwrap();
    assert_eq!(store.get_note("a", false).unwrap().unwrap().body_version, 2);
    let trashed = in_trash(based_on(2, note("a", "A", 12)), 12);
    store.put_note(&trashed, &[]).unwrap();
    assert_eq!(store.get_note("a", true).unwrap().unwrap().body_version, 3);
}

#[test]
fn refuses_a_write_based_on_another_body_version_and_one_to_a_purged_note() {
    let (_dir, mut store) = temp_store();
    store.put_note(&note("a", "A", 10), &["b".into()]).unwrap();
    store
        .put_note(&based_on(1, note("a", "A", 11)), &["b".into()])
        .unwrap();
    let before = store.get_note("a", false).unwrap().unwrap();

    // Based on version 1, which a write has moved on from: refused whole,
    // its newer title and pin and its links with it.
    let mut stale = based_on(1, note("a", "Late", 12));
    stale.title_hlc = "0000000000000099-0000-test".into();
    stale.pinned = true;
    stale.pinned_hlc = "0000000000000099-0000-test".into();
    let refused = store.put_note(&stale, &["c".into()]).unwrap_err();
    assert_eq!(refused.to_string(), "E_NOTE_BODY_STALE");
    let ahead = based_on(7, note("a", "A", 13));
    let refused = store.put_note(&ahead, &[]).unwrap_err();
    assert_eq!(refused.to_string(), "E_NOTE_BODY_STALE");
    assert_eq!(store.get_note("a", false).unwrap(), Some(before));
    assert_eq!(link_rows(&store), [("a".to_string(), "b".to_string())]);

    // A purge is final: a write to a purged note is left alone, whatever its version, and its
    // writer is told the note is gone rather than that the write went through.
    store
        .trash_and_purge("a", 20, "0000000000000020-0000-test")
        .unwrap();
    for version in [0, 2, 3] {
        let refused = store
            .put_note(&based_on(version, note("a", "Revived", 30)), &[])
            .unwrap_err();
        assert_eq!(refused.to_string(), "E_NOTE_PURGED");
    }
    // The same with the agent writes a note's own save carries.
    let refused = store
        .put_note_with_writes(&based_on(3, note("a", "Revived", 30)), &[], Some(&[]))
        .unwrap_err();
    assert_eq!(refused.to_string(), "E_NOTE_PURGED");
    assert_eq!(store.get_note("a", true).unwrap(), None);
}

#[test]
fn a_body_written_on_another_connection_makes_a_write_based_on_the_one_before_stale() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("devot.sqlite");
    let mut window = Store::open(&path).unwrap();
    let mut other = Store::open(&path).unwrap();
    window.put_note(&note("a", "A", 10), &[]).unwrap();

    // The window reads the note; the other connection writes it before the
    // window's write lands.
    let read = window.get_note("a", false).unwrap().unwrap();
    let theirs = other.get_note("a", false).unwrap().unwrap();
    let theirs = NoteRecord {
        body_md: "middle end".into(),
        ..theirs
    };
    other.put_note(&theirs, &[]).unwrap();
    let mine = NoteRecord {
        body_md: "start middle".into(),
        ..read
    };
    let refused = window.put_note(&mine, &[]).unwrap_err();
    assert_eq!(refused.to_string(), "E_NOTE_BODY_STALE");
    let stored = window.get_note("a", false).unwrap().unwrap();
    assert_eq!(stored.body_md, "middle end");

    let merged = NoteRecord {
        body_md: "start middle end".into(),
        ..stored
    };
    window.put_note(&merged, &[]).unwrap();
    let stored = window.get_note("a", false).unwrap().unwrap();
    assert_eq!(
        (stored.body_md.as_str(), stored.body_version),
        ("start middle end", 3)
    );
}

#[test]
fn stores_notebooks_and_merges_them_per_field() {
    let (_dir, mut store) = temp_store();
    store
        .put_book(&book("b1", "Work", "0000000000000010-0000-a"))
        .unwrap();
    let mut moved = book("b1", "Stale name", "0000000000000005-0000-a");
    moved.parent_id = Some("b0".into());
    moved.parent_hlc = "0000000000000020-0000-a".into();
    store.put_book(&moved).unwrap();
    let books = store.list_books().unwrap();
    assert_eq!(books.len(), 1);
    assert_eq!(books[0].name, "Work");
    assert_eq!(books[0].parent_id.as_deref(), Some("b0"));
}

#[test]
fn stores_a_batch_of_notebooks_in_order_merging_each_as_one_alone() {
    let (_dir, mut store) = temp_store();
    let mut moved = book("b1", "Stale name", "0000000000000005-0000-a");
    moved.parent_id = Some("b0".into());
    moved.parent_hlc = "0000000000000020-0000-a".into();
    store
        .put_books(&[
            book("b0", "Home", "0000000000000010-0000-a"),
            book("b1", "Work", "0000000000000010-0000-a"),
            moved,
        ])
        .unwrap();
    let books = store.list_books().unwrap();
    assert_eq!(books.len(), 2);
    assert_eq!(books[1].name, "Work");
    assert_eq!(books[1].parent_id.as_deref(), Some("b0"));
}

#[test]
fn tells_a_live_notebook_from_a_deleted_or_unknown_one() {
    let (_dir, mut store) = temp_store();
    let mut deleted = book("b2", "Gone", "0000000000000010-0000-a");
    deleted.deleted_at = Some(5);
    deleted.deleted_hlc = Some("0000000000000011-0000-a".into());
    store
        .put_books(&[book("b1", "Work", "0000000000000010-0000-a"), deleted])
        .unwrap();
    assert!(store.book_is_live("b1").unwrap());
    assert!(!store.book_is_live("b2").unwrap());
    assert!(!store.book_is_live("b3").unwrap());
}

#[test]
fn notebooks_keep_ai_access_off_by_default_and_merge_it_per_field() {
    let (_dir, mut store) = temp_store();
    store
        .put_book(&book("b1", "Work", "0000000000000010-0000-a"))
        .unwrap();
    assert!(!store.list_books().unwrap()[0].ai_access, "off by default");

    let mut on = book("b1", "Work", "0000000000000010-0000-a");
    on.ai_access = true;
    on.ai_access_hlc = "0000000000000030-0000-a".into();
    store.put_book(&on).unwrap();

    let mut stale = book("b1", "Job", "0000000000000040-0000-a");
    stale.ai_access = false;
    stale.ai_access_hlc = "0000000000000020-0000-a".into();
    store.put_book(&stale).unwrap();

    let books = store.list_books().unwrap();
    assert_eq!(books[0].name, "Job");
    assert!(books[0].ai_access, "the newer switch wins");
    assert_eq!(books[0].ai_access_hlc, "0000000000000030-0000-a");
}

#[test]
fn notebooks_merge_their_sort_key_per_field() {
    let (_dir, mut store) = temp_store();
    store
        .put_book(&book("b1", "Work", "0000000000000010-0000-a"))
        .unwrap();

    let mut moved = book("b1", "Work", "0000000000000010-0000-a");
    moved.sort_key = "a0V".into();
    moved.sort_key_hlc = "0000000000000030-0000-a".into();
    store.put_book(&moved).unwrap();

    let mut stale = book("b1", "Job", "0000000000000040-0000-a");
    stale.sort_key = "a5".into();
    stale.sort_key_hlc = "0000000000000020-0000-a".into();
    store.put_book(&stale).unwrap();

    let books = store.list_books().unwrap();
    assert_eq!(books[0].name, "Job");
    assert_eq!(books[0].sort_key, "a0V", "the newer place wins");
    assert_eq!(books[0].sort_key_hlc, "0000000000000030-0000-a");
}

#[test]
fn notebooks_have_no_icon_by_default_and_merge_icon_and_colour_together() {
    let (_dir, mut store) = temp_store();
    store
        .put_book(&book("b1", "Work", "0000000000000010-0000-a"))
        .unwrap();
    let plain = &store.list_books().unwrap()[0];
    assert_eq!((plain.icon.clone(), plain.icon_color.clone()), (None, None));
    assert_eq!(plain.icon_hlc, "");

    let mut iconed = book("b1", "Work", "0000000000000010-0000-a");
    iconed.icon = Some("leaf".into());
    iconed.icon_color = Some("green".into());
    iconed.icon_hlc = "0000000000000030-0000-a".into();
    store.put_book(&iconed).unwrap();

    let mut stale = book("b1", "Job", "0000000000000040-0000-b");
    stale.icon = Some("star".into());
    stale.icon_hlc = "0000000000000020-0000-b".into();
    store.put_book(&stale).unwrap();
    let books = store.list_books().unwrap();
    assert_eq!(books[0].name, "Job");
    assert_eq!(
        books[0].icon.as_deref(),
        Some("leaf"),
        "the newer icon wins"
    );
    assert_eq!(books[0].icon_color.as_deref(), Some("green"));
    assert_eq!(books[0].icon_hlc, "0000000000000030-0000-a");

    let mut reverted = book("b1", "Job", "0000000000000040-0000-b");
    reverted.icon_hlc = "0000000000000050-0000-b".into();
    store.put_book(&reverted).unwrap();
    let books = store.list_books().unwrap();
    assert_eq!(
        (books[0].icon.clone(), books[0].icon_color.clone()),
        (None, None)
    );
    assert_eq!(books[0].icon_hlc, "0000000000000050-0000-b");
}

#[test]
fn notebooks_read_an_unknown_icon_or_colour_as_unset() {
    let (_dir, mut store) = temp_store();
    store
        .put_book(&book("b1", "Work", "0000000000000010-0000-a"))
        .unwrap();
    // Written by a later catalog and palette, through sync.
    store
        .conn
        .execute(
            "UPDATE books SET icon = 'some.future.symbol', icon_color = 'teal',
                              icon_hlc = '0000000000000030-0000-a'",
            [],
        )
        .unwrap();
    let books = store.list_books().unwrap();
    assert_eq!(
        (books[0].icon.clone(), books[0].icon_color.clone()),
        (None, None)
    );
    let mut renamed = book("b1", "Job", "0000000000000040-0000-a");
    renamed.icon_hlc = books[0].icon_hlc.clone();
    store.put_book(&renamed).unwrap();
    let icon: (String, String) = store
        .conn
        .query_row("SELECT icon, icon_color FROM books", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .unwrap();
    assert_eq!(icon, ("some.future.symbol".into(), "teal".into()));
}

#[test]
fn notebooks_read_lucide_icons_and_merge_them_like_any_icon() {
    let (_dir, mut store) = temp_store();
    let mut iconed = book("b1", "Work", "0000000000000010-0000-a");
    iconed.icon = Some("lucide:book-open".into());
    iconed.icon_hlc = "0000000000000030-0000-a".into();
    store.put_book(&iconed).unwrap();
    assert_eq!(
        store.list_books().unwrap()[0].icon.as_deref(),
        Some("lucide:book-open")
    );

    // A version without this catalog reads none and writes none back at the same HLC.
    let mut older = book("b1", "Job", "0000000000000040-0000-b");
    older.icon_hlc = iconed.icon_hlc.clone();
    store.put_book(&older).unwrap();
    assert_eq!(
        store.list_books().unwrap()[0].icon.as_deref(),
        Some("lucide:book-open")
    );

    store
        .conn
        .execute(
            "UPDATE books SET icon = 'lucide:from-a-later-catalog',
                              icon_hlc = '0000000000000050-0000-a'",
            [],
        )
        .unwrap();
    let read = store.list_books().unwrap();
    assert_eq!(read[0].icon, None);
    assert_eq!(read[0].icon_hlc, "0000000000000050-0000-a");
}

#[test]
fn the_book_icon_migration_keeps_the_notebooks() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("devot.sqlite");
    {
        let conn = Connection::open(&path).unwrap();
        for (index, sql) in MIGRATIONS.iter().take(17).enumerate() {
            conn.execute_batch(sql).unwrap();
            conn.pragma_update(None, "user_version", index as u32 + 1)
                .unwrap();
        }
        conn.execute(
            "INSERT INTO books (id, name, name_hlc, parent_id, parent_hlc, created_at,
                                updated_at, deleted_at, deleted_hlc, sort_key, sort_key_hlc)
             VALUES ('b1', 'Work', 'h', NULL, 'h', 1, 1, NULL, NULL, 'a0', 'h')",
            [],
        )
        .unwrap();
    }
    let store = Store::open(&path).unwrap();
    assert_eq!(store.schema_version().unwrap(), SCHEMA_VERSION);
    let books = store.list_books().unwrap();
    assert_eq!(books.len(), 1);
    assert_eq!(books[0].name, "Work");
    assert_eq!(
        (books[0].icon.clone(), books[0].icon_color.clone()),
        (None, None)
    );
    assert_eq!(books[0].icon_hlc, "");
}

#[test]
fn the_sync_files_migration_pulls_again_from_the_start_and_keeps_the_epoch() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("devot.sqlite");
    {
        let conn = Connection::open(&path).unwrap();
        for (index, sql) in MIGRATIONS.iter().take(21).enumerate() {
            conn.execute_batch(sql).unwrap();
            conn.pragma_update(None, "user_version", index as u32 + 1)
                .unwrap();
        }
        conn.execute(
            "INSERT INTO sync_state (key, value) VALUES ('since', '60'), ('epoch', 'e1')",
            [],
        )
        .unwrap();
    }
    let store = Store::open(&path).unwrap();
    assert_eq!(store.schema_version().unwrap(), SCHEMA_VERSION);
    assert_eq!(
        store.sync_state().unwrap(),
        vec![("epoch".to_string(), "e1".to_string())]
    );
}

#[test]
fn equal_sort_key_clocks_merge_to_the_greater_key_in_any_order() {
    // Two devices gave the same old notebook different keys (no clock).
    let migrated = |key: &str| {
        let mut b = book("b1", "Work", "0000000000000010-0000-a");
        b.sort_key = key.into();
        b.sort_key_hlc = String::new();
        b
    };
    for order in [["a1", "a3"], ["a3", "a1"]] {
        let (_dir, mut store) = temp_store();
        for key in order {
            store.put_book(&migrated(key)).unwrap();
        }
        assert_eq!(store.list_books().unwrap()[0].sort_key, "a3");
    }
}

#[test]
fn the_book_order_migration_adds_unset_keys_and_keeps_the_rows() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("devot.sqlite");
    let id = |n: u32| format!("0192a6f0-0000-7000-8000-{:012}", 999 - n);
    {
        let conn = Connection::open(&path).unwrap();
        for (index, sql) in MIGRATIONS.iter().take(9).enumerate() {
            conn.execute_batch(sql).unwrap();
            conn.pragma_update(None, "user_version", index as u32 + 1)
                .unwrap();
        }
        let mut insert = conn
            .prepare(
                "INSERT INTO books (id, name, name_hlc, parent_id, parent_hlc, created_at,
                                    updated_at, deleted_at, deleted_hlc)
                 VALUES (?1, ?2, 'h', ?3, 'h', 1, 1, NULL, NULL)",
            )
            .unwrap();
        insert
            .execute(params![id(0), "beta", None::<String>])
            .unwrap();
        insert.execute(params![id(1), "Zed", Some(id(0))]).unwrap();
    }
    let store = Store::open(&path).unwrap();
    assert_eq!(store.schema_version().unwrap(), SCHEMA_VERSION);
    let books = store.list_books().unwrap();
    assert_eq!(books.len(), 2);
    let zed = books.iter().find(|b| b.id == id(1)).unwrap();
    assert_eq!(
        (zed.name.as_str(), zed.parent_id.clone()),
        ("Zed", Some(id(0)))
    );
    // The core keys them in the order the sidebar showed (by name in the
    // locale's collation); SQL cannot compare names that way.
    assert!(
        books
            .iter()
            .all(|b| b.sort_key.is_empty() && b.sort_key_hlc.is_empty())
    );
}

#[test]
fn tags_have_no_colour_by_default_and_merge_it_per_field() {
    let (_dir, mut store) = temp_store();
    let tag = |name: &str, name_hlc: &str| TagRecord {
        id: "t".into(),
        name: name.into(),
        name_hlc: name_hlc.into(),
        created_at: 1,
        updated_at: 1,
        deleted_at: None,
        deleted_hlc: None,
        color: None,
        color_hlc: String::new(),
    };
    store
        .put_tag(&tag("idea", "0000000000000010-0000-a"))
        .unwrap();
    assert_eq!(store.list_tags().unwrap()[0].color, None, "none by default");

    let mut red = tag("idea", "0000000000000010-0000-a");
    red.color = Some("red".into());
    red.color_hlc = "0000000000000030-0000-a".into();
    store.put_tag(&red).unwrap();

    let mut stale = tag("ideas", "0000000000000040-0000-b");
    stale.color = Some("blue".into());
    stale.color_hlc = "0000000000000020-0000-b".into();
    store.put_tag(&stale).unwrap();
    let tags = store.list_tags().unwrap();
    assert_eq!(tags[0].name, "ideas");
    assert_eq!(
        tags[0].color.as_deref(),
        Some("red"),
        "the newer colour wins"
    );
    assert_eq!(tags[0].color_hlc, "0000000000000030-0000-a");

    let mut cleared = tag("ideas", "0000000000000040-0000-b");
    cleared.color_hlc = "0000000000000050-0000-b".into();
    store.put_tag(&cleared).unwrap();
    let tags = store.list_tags().unwrap();
    assert_eq!(tags[0].color, None);
    assert_eq!(tags[0].color_hlc, "0000000000000050-0000-b");
}

#[test]
fn keeps_a_custom_tag_colour_and_merges_it_by_hlc() {
    let (_dir, mut store) = temp_store();
    let tag = |color: Option<&str>, color_hlc: &str| TagRecord {
        id: "t".into(),
        name: "idea".into(),
        name_hlc: "0000000000000001-0000-a".into(),
        created_at: 1,
        updated_at: 1,
        deleted_at: None,
        deleted_hlc: None,
        color: color.map(String::from),
        color_hlc: color_hlc.into(),
    };
    store
        .put_tag(&tag(Some("#ff00aa"), "0000000000000030-0000-a"))
        .unwrap();
    assert_eq!(
        store.list_tags().unwrap()[0].color.as_deref(),
        Some("#ff00aa")
    );

    // What an older Devot writes back after renaming: it read the custom colour as none, with its HLC.
    store
        .put_tag(&tag(None, "0000000000000030-0000-a"))
        .unwrap();
    assert_eq!(
        store.list_tags().unwrap()[0].color.as_deref(),
        Some("#ff00aa"),
        "the same HLC never clears it"
    );

    store
        .put_tag(&tag(Some("red"), "0000000000000020-0000-b"))
        .unwrap();
    assert_eq!(
        store.list_tags().unwrap()[0].color.as_deref(),
        Some("#ff00aa"),
        "an older palette write loses"
    );

    store
        .put_tag(&tag(Some("red"), "0000000000000040-0000-b"))
        .unwrap();
    assert_eq!(store.list_tags().unwrap()[0].color.as_deref(), Some("red"));
}

#[test]
fn lists_a_tag_colour_it_does_not_know_as_none() {
    // A palette ID from a later Devot (through sync) reads as no colour; its
    // HLC stays, so an older write still cannot replace it.
    let (_dir, mut store) = temp_store();
    store
        .put_tag(&TagRecord {
            id: "t".into(),
            name: "idea".into(),
            name_hlc: "0000000000000001-0000-a".into(),
            created_at: 1,
            updated_at: 1,
            deleted_at: None,
            deleted_hlc: None,
            color: Some("ultraviolet".into()),
            color_hlc: "0000000000000030-0000-a".into(),
        })
        .unwrap();
    let tags = store.list_tags().unwrap();
    assert_eq!(tags[0].color, None);
    assert_eq!(tags[0].color_hlc, "0000000000000030-0000-a");
}

#[test]
fn data_version_moves_only_for_commits_from_other_connections() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("devot.sqlite");
    let mut store = Store::open(&path).unwrap();
    let start = store.data_version().unwrap();

    store.put_note(&note("own", "Own", 10), &[]).unwrap();
    assert_eq!(store.data_version().unwrap(), start);

    let other = Connection::open(&path).unwrap();
    other
        .execute(
            "INSERT INTO notes (id, title, title_hlc, body_md, ydoc, created_at, updated_at)
             VALUES ('ext', 'From outside', 'h', '', x'00', 1, 1)",
            [],
        )
        .unwrap();
    let after = store.data_version().unwrap();
    assert_ne!(after, start);
    assert_eq!(
        store.data_version().unwrap(),
        after,
        "stable until the next change"
    );
    assert_eq!(store.list_notes().unwrap().len(), 2);
}

/// How long another writer holds the database in these tests: well within
/// the busy timeout.
const HOLD: Duration = Duration::from_millis(250);

/// Holds the write lock for `hold`, as an outside writer does while it writes; returns once the lock is
/// held. Joining the thread waits for its commit.
fn another_writer(path: &Path, hold: Duration) -> std::thread::JoinHandle<()> {
    let path = path.to_owned();
    let (held, holding) = std::sync::mpsc::channel();
    let writer = std::thread::spawn(move || {
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch("BEGIN IMMEDIATE").unwrap();
        held.send(()).unwrap();
        std::thread::sleep(hold);
        conn.execute_batch("COMMIT").unwrap();
    });
    holding.recv().unwrap();
    writer
}

#[test]
fn the_first_note_save_after_launch_waits_out_another_writer() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("devot.sqlite");
    drop(Store::open(&path).unwrap());
    // A launch: a new connection to the database, which has not used the
    // search index yet.
    let mut store = Store::open(&path).unwrap();
    let writer = another_writer(&path, HOLD);
    store
        .put_note(&note("a", "Waited", 10), &[])
        .expect("the save waits for the other writer");
    writer.join().unwrap();
    assert_eq!(store.get_note("a", false).unwrap().unwrap().title, "Waited");
}

#[test]
fn every_write_waits_out_another_writer() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("devot.sqlite");
    let mut store = Store::open(&path).unwrap();
    store.put_note(&note("a", "Source", 10), &[]).unwrap();
    store.put_note(&note("b", "Copy", 11), &[]).unwrap();
    store
        .put_note(&in_trash(note("c", "Gone", 12), 20), &[])
        .unwrap();
    let copies = [FileCopy {
        from: F1.into(),
        to: F2.into(),
    }];
    type Write = Box<dyn Fn(&mut Store) -> Result<()>>;
    let writes: Vec<(&str, Write)> = vec![
        (
            "put_note",
            Box::new(|s| s.put_note(&based_on(1, note("a", "Renamed", 30)), &[])),
        ),
        (
            "put_file",
            Box::new(|s| s.put_file(&attachment(F1, "a")).map(|live| assert!(live))),
        ),
        (
            "copy_files",
            Box::new(move |s| s.copy_files("b", &copies, 40).map(|live| assert!(live))),
        ),
        (
            "put_book",
            Box::new(|s| s.put_book(&book("k", "Inbox", "0000000000000050-0000-a"))),
        ),
        (
            "put_revision",
            Box::new(|s| s.put_revision(&version("r", "a", 60, &[1]))),
        ),
        (
            "delete_revisions",
            Box::new(|s| s.delete_revisions("a", &["r".into()])),
        ),
        (
            "purge_note",
            Box::new(|s| s.trash_and_purge("c", 70, "0000000000000070-0000-a")),
        ),
    ];
    for (name, write) in &writes {
        let writer = another_writer(&path, HOLD);
        if let Err(error) = write(&mut store) {
            panic!("{name} failed while another connection wrote: {error}");
        }
        writer.join().unwrap();
    }
    assert_eq!(owner(&store, F2).as_deref(), Some("b"));
}

#[test]
fn a_deleted_notebook_stays_deleted_against_stale_copies() {
    let (_dir, mut store) = temp_store();
    let live = book("b1", "Gone", "0000000000000010-0000-a");
    store.put_book(&live).unwrap();
    let mut deleted = live.clone();
    deleted.deleted_at = Some(20);
    deleted.deleted_hlc = Some("0000000000000020-0000-a".into());
    store.put_book(&deleted).unwrap();
    store.put_book(&live).unwrap();
    assert!(store.list_books().unwrap().is_empty());
}

#[test]
fn a_newer_live_stamp_brings_a_deleted_notebook_back() {
    let (_dir, mut store) = temp_store();
    let mut deleted = book("b1", "Back", "0000000000000010-0000-a");
    deleted.deleted_at = Some(20);
    deleted.deleted_hlc = Some("0000000000000020-0000-b".into());
    store.put_book(&deleted).unwrap();
    let mut kept = book("b1", "Back", "0000000000000010-0000-a");
    kept.deleted_hlc = Some("0000000000000030-0000-a".into());
    store.put_book(&kept).unwrap();
    let books = store.list_books().unwrap();
    assert_eq!(books.len(), 1);
    assert_eq!(books[0].deleted_at, None);
    assert_eq!(
        books[0].deleted_hlc.as_deref(),
        Some("0000000000000030-0000-a")
    );
    store.put_book(&deleted).unwrap();
    assert_eq!(
        store.list_books().unwrap().len(),
        1,
        "the older delete loses"
    );
}

#[test]
fn a_newer_live_stamp_brings_a_deleted_tag_back() {
    let (_dir, mut store) = temp_store();
    let tag = |deleted_at: Option<i64>, deleted_hlc: &str| TagRecord {
        id: "t1".into(),
        name: "back".into(),
        name_hlc: "0000000000000010-0000-a".into(),
        created_at: 1,
        updated_at: 1,
        deleted_at,
        deleted_hlc: Some(deleted_hlc.into()),
        color: None,
        color_hlc: String::new(),
    };
    store
        .put_tag(&tag(Some(20), "0000000000000020-0000-b"))
        .unwrap();
    assert!(store.list_tags().unwrap().is_empty());
    store
        .put_tag(&tag(None, "0000000000000030-0000-a"))
        .unwrap();
    let tags = store.list_tags().unwrap();
    assert_eq!(tags.len(), 1);
    assert_eq!(tags[0].deleted_at, None);
    store
        .put_tag(&tag(Some(20), "0000000000000020-0000-b"))
        .unwrap();
    assert_eq!(
        store.list_tags().unwrap().len(),
        1,
        "the older delete loses"
    );
}

#[test]
fn a_newer_live_stamp_brings_a_deleted_saved_search_back() {
    let (_dir, mut store) = temp_store();
    let mut deleted = saved_search("s1", "Back", "0000000000000010-0000-a");
    deleted.deleted_at = Some(20);
    deleted.deleted_hlc = Some("0000000000000020-0000-b".into());
    store.put_saved_search(&deleted).unwrap();
    assert!(store.list_saved_searches().unwrap().is_empty());
    let mut kept = saved_search("s1", "Back", "0000000000000010-0000-a");
    kept.deleted_hlc = Some("0000000000000030-0000-a".into());
    store.put_saved_search(&kept).unwrap();
    let searches = store.list_saved_searches().unwrap();
    assert_eq!(searches.len(), 1);
    assert_eq!(searches[0].deleted_at, None);
    store.put_saved_search(&deleted).unwrap();
    assert_eq!(
        store.list_saved_searches().unwrap().len(),
        1,
        "the older delete loses"
    );
}

#[test]
fn merges_status_and_pinning_per_field() {
    let (_dir, mut store) = temp_store();
    let mut newer = note("a", "A", 10);
    newer.status = "active".into();
    newer.status_hlc = "0000000000000030-0000-a".into();
    newer.pinned = true;
    newer.pinned_hlc = "0000000000000010-0000-a".into();
    store.put_note(&newer, &[]).unwrap();
    let mut other = based_on(1, note("a", "A", 10));
    other.status = "dropped".into();
    other.status_hlc = "0000000000000020-0000-b".into();
    other.pinned = false;
    other.pinned_hlc = "0000000000000040-0000-b".into();
    store.put_note(&other, &[]).unwrap();
    let stored = store.get_note("a", false).unwrap().unwrap();
    assert_eq!((stored.status.as_str(), stored.pinned), ("active", false));
    let listed = &store.list_notes().unwrap()[0];
    assert_eq!((listed.status.as_str(), listed.pinned), ("active", false));
}

#[test]
fn the_schema_refuses_unknown_statuses() {
    let (_dir, mut store) = temp_store();
    let mut bad = note("a", "A", 10);
    bad.status = "urgent".into();
    assert!(store.put_note(&bad, &[]).is_err());
}

#[test]
fn lists_live_tags_on_notes_and_merges_membership() {
    let (_dir, mut store) = temp_store();
    store.put_note(&note("n", "N", 10), &[]).unwrap();
    let tag = |id: &str| TagRecord {
        id: id.into(),
        name: id.into(),
        name_hlc: "0000000000000001-0000-a".into(),
        created_at: 1,
        updated_at: 1,
        deleted_at: None,
        deleted_hlc: None,
        color: None,
        color_hlc: String::new(),
    };
    store.put_tag(&tag("t1")).unwrap();
    store.put_tag(&tag("t2")).unwrap();
    let link = |tag_id: &str, present: bool, hlc: &str| NoteTagRecord {
        note_id: "n".into(),
        tag_id: tag_id.into(),
        present,
        hlc: hlc.into(),
    };
    store
        .put_note_tag(&link("t1", true, "0000000000000010-0000-a"))
        .unwrap();
    store
        .put_note_tag(&link("t2", true, "0000000000000010-0000-a"))
        .unwrap();
    store
        .put_note_tag(&link("t1", false, "0000000000000005-0000-b"))
        .unwrap();
    store
        .put_note_tag(&link("t2", false, "0000000000000020-0000-b"))
        .unwrap();
    assert_eq!(
        store.list_notes().unwrap()[0].tag_ids,
        vec!["t1".to_string()]
    );
    let mut gone = tag("t1");
    gone.deleted_at = Some(30);
    gone.deleted_hlc = Some("0000000000000030-0000-a".into());
    store.put_tag(&gone).unwrap();
    assert!(store.list_notes().unwrap()[0].tag_ids.is_empty());
    assert!(store.list_tags().unwrap().iter().all(|t| t.id != "t1"));
}

#[test]
fn reads_a_membership_row_with_its_clock() {
    let (_dir, mut store) = temp_store();
    store.put_note(&note("n", "N", 10), &[]).unwrap();
    assert_eq!(store.get_note_tag("n", "t1").unwrap(), None);
    let on = NoteTagRecord {
        note_id: "n".into(),
        tag_id: "t1".into(),
        present: true,
        hlc: "0000000000000010-0000-a".into(),
    };
    store.put_note_tag(&on).unwrap();
    assert_eq!(store.get_note_tag("n", "t1").unwrap(), Some(on.clone()));
    let off = NoteTagRecord {
        present: false,
        hlc: "0000000000000020-0000-b".into(),
        ..on
    };
    store.put_note_tag(&off).unwrap();
    assert_eq!(store.get_note_tag("n", "t1").unwrap(), Some(off));
    assert_eq!(store.get_note_tag("n", "t2").unwrap(), None);
    assert_eq!(store.get_note_tag("m", "t1").unwrap(), None);
}

#[test]
fn lists_the_trash_and_purges_for_good() {
    let (_dir, mut store) = temp_store();
    let mut a = note("a", "A", 10);
    a.deleted_at = Some(20);
    a.deleted_hlc = Some("0000000000000020-0000-a".into());
    store.put_note(&a, &[]).unwrap();
    store.put_note(&note("b", "B", 10), &[]).unwrap();
    assert_eq!(store.list_trash().unwrap().len(), 1);
    assert!(store.get_note("a", false).unwrap().is_none());
    assert!(store.get_note("a", true).unwrap().is_some());

    store
        .trash_and_purge("a", 30, "0000000000000030-0000-a")
        .unwrap();
    assert!(store.list_trash().unwrap().is_empty());
    assert!(store.get_note("a", true).unwrap().is_none());
    // A purge is final: the write is refused with a code, not taken as one that changed nothing.
    let mut stale = note("a", "Revived", 40);
    stale.title_hlc = "9999999999999999-0000-z".into();
    assert!(matches!(
        store.put_note(&stale, &[]),
        Err(StorageError::Purged)
    ));
    assert!(store.get_note("a", true).unwrap().is_none());
    assert_eq!(store.list_notes().unwrap().len(), 1);
}

#[test]
fn searches_titles_and_bodies_in_any_script() {
    let (_dir, mut store) = temp_store();
    let mut a = note("a", "Relay design", 10);
    a.body_md = "WebSocket hibernation".into();
    store.put_note(&a, &[]).unwrap();
    let mut b = note("b", "\u{540c}\u{6b65}\u{65b9}\u{6848}", 20);
    b.body_md = "Yjs".into();
    store.put_note(&b, &[]).unwrap();
    let mut gone = note("c", "Relay trash", 30);
    gone.deleted_at = Some(31);
    gone.deleted_hlc = Some("0000000000000031-0000-a".into());
    store.put_note(&gone, &[]).unwrap();

    let ids = |terms: &[&str]| -> Vec<String> {
        store
            .search_notes(&words(terms), 50)
            .unwrap()
            .into_iter()
            .map(|n| n.id)
            .collect()
    };
    assert_eq!(ids(&["relay"]), ["a"], "trashed notes never match");
    assert_eq!(ids(&["hibernat"]), ["a"]);
    assert_eq!(ids(&["\u{540c}\u{6b65}\u{65b9}"]), ["b"]);
    assert_eq!(
        ids(&["\u{540c}\u{6b65}"]),
        ["b"],
        "two characters are scanned"
    );
    assert_eq!(ids(&["relay", "yjs"]), Vec::<String>::new());
    assert_eq!(ids(&["NEAR(", "\"x"]), Vec::<String>::new());
}

#[test]
fn short_search_terms_ignore_case_in_every_script() {
    let (_dir, mut store) = temp_store();
    let mut a = note("a", "\u{c9}mile and the \u{c9}COLE", 10);
    a.body_md = "\u{dc}nal \u{410}\u{411} \u{c5}ngstr\u{f6}m".into();
    store.put_note(&a, &[]).unwrap();
    let mut b = note("b", "Plain", 20);
    b.body_md = "ascii only".into();
    store.put_note(&b, &[]).unwrap();

    let ids = |query: NoteQuery| -> Vec<String> {
        store
            .search_notes(&query, 50)
            .unwrap()
            .into_iter()
            .map(|n| n.id)
            .collect()
    };
    // Two characters are scanned, three or more use the trigram index: both
    // find a note in any case.
    for term in [
        "\u{e9}m",
        "\u{c9}M",
        "\u{e9}c",
        "\u{c9}c",
        "\u{fc}n",
        "\u{dc}N",
        "\u{430}\u{431}",
        "\u{e5}n",
        "\u{c5}N",
        "\u{e9}mi",
        "\u{c9}MI",
        "\u{e9}cole",
    ] {
        assert_eq!(ids(words(&[term])), ["a"], "{term}");
    }
    assert!(ids(words(&["\u{e9}x"])).is_empty());
    // An accent is not ignored: e is not \u{e9}.
    assert_eq!(ids(words(&["em"])), Vec::<String>::new());
    let field = |field: TextField, term: &str, negate: bool| NoteQuery {
        text: vec![TextCondition {
            field,
            value: term.into(),
            negate,
        }],
        sets: Vec::new(),
        pinned: None,
    };
    assert_eq!(ids(field(TextField::Any, "\u{c9}M", true)), ["b"]);
    assert_eq!(ids(field(TextField::Title, "\u{e9}m", false)), ["a"]);
    assert!(ids(field(TextField::Body, "\u{e9}m", false)).is_empty());
    assert_eq!(ids(field(TextField::Body, "\u{fc}n", false)), ["a"]);
}

#[test]
fn scans_without_folding_only_text_that_folding_cannot_change() {
    for c in (0..=0x10ffff_u32).filter_map(char::from_u32) {
        let f = fold(c);
        if caseless(f) {
            assert_eq!(c, f, "U+{:04X} folds to a caseless character", c as u32);
        }
        if caseless(c) {
            assert_eq!(f, c, "caseless U+{:04X} folds", c as u32);
        }
        if f.is_ascii() && !c.is_ascii() {
            assert_eq!(c, '\u{212a}', "U+{:04X} folds to ASCII", c as u32);
        }
    }
    assert_eq!(scan_folding("\u{9884}\u{89c8}"), ScanFolding::None);
    assert_eq!(scan_folding("1-"), ScanFolding::None);
    assert_eq!(scan_folding("a\u{9884}"), ScanFolding::Ascii);
    assert_eq!(scan_folding("Qz"), ScanFolding::Ascii);
    assert_eq!(scan_folding("\u{e9}m"), ScanFolding::Fold);
    assert_eq!(scan_folding("\u{212a}"), ScanFolding::Fold);
    assert_eq!(scan_folding("\u{ff21}"), ScanFolding::Fold);
    // SQLite's lower() folds A-Z alone, so the `Ascii` scan folds no more.
    let (_dir, store) = temp_store();
    let others: String = (0x80..=0x10ffff_u32).filter_map(char::from_u32).collect();
    let same: bool = store
        .conn
        .query_row("SELECT lower(?1) = ?1", [&others], |row| row.get(0))
        .unwrap();
    assert!(same);
    let ascii: String = (0..0x80_u8).map(char::from).collect();
    let lower: String = store
        .conn
        .query_row("SELECT lower(?1)", [&ascii], |row| row.get(0))
        .unwrap();
    assert_eq!(lower, ascii.to_ascii_lowercase());
}

#[test]
fn short_terms_find_what_folding_finds_in_every_way_of_scanning() {
    let (_dir, mut store) = temp_store();
    let bodies = [
        ("a", "Merge AB", "the \u{9884}\u{89c8} pane"),
        ("b", "merge", "THE \u{212a}elvin a\u{9884} line"),
        ("c", "Merge \u{ff21}\u{ff22}", "ab\nkb"),
        ("d", "merge ends a", "\u{9884}\u{89c8}"),
        ("e", "plain", "merge only 1-2"),
    ];
    for (i, (id, title, body)) in bodies.iter().enumerate() {
        let mut n = note(id, title, 10 + i as i64);
        n.body_md = (*body).into();
        store.put_note(&n, &[]).unwrap();
    }
    let ids = |query: NoteQuery, limit: u32| -> Vec<String> {
        store
            .search_notes(&query, limit)
            .unwrap()
            .into_iter()
            .map(|n| n.id)
            .collect()
    };
    let expected = |term: &str, field: TextField, negate: bool, ranked: &[String]| {
        let wanted = fold_text(term);
        ranked
            .iter()
            .filter(|id| {
                let (_, title, body) = bodies.iter().find(|b| b.0 == id.as_str()).unwrap();
                let haystack = match field {
                    TextField::Any => format!("{title}\n{body}"),
                    TextField::Title => title.to_string(),
                    TextField::Body => body.to_string(),
                };
                fold_text(&haystack).contains(&wanted) != negate
            })
            .cloned()
            .collect::<Vec<_>>()
    };
    let by_rank = ids(words(&["merge"]), 50);
    let listed = ids(
        NoteQuery {
            text: vec![],
            sets: vec![],
            pinned: None,
        },
        50,
    );
    for term in [
        "\u{9884}\u{89c8}",
        "a\u{9884}",
        "ab",
        "AB",
        "k",
        "K",
        "\u{ff41}",
        "1-",
        "a\n",
        "s a",
        "e\n",
    ] {
        for field in [TextField::Any, TextField::Title, TextField::Body] {
            for negate in [false, true] {
                let query = |ranked: bool| NoteQuery {
                    text: [
                        ranked.then(|| text(TextField::Any, "merge", false)),
                        Some(text(field, term, negate)),
                    ]
                    .into_iter()
                    .flatten()
                    .collect(),
                    sets: vec![],
                    pinned: None,
                };
                let want = expected(term, field, negate, &by_rank);
                assert_eq!(
                    ids(query(true), 50),
                    want,
                    "merge {term:?} {field:?} {negate}"
                );
                let first: Vec<String> = want.iter().take(1).cloned().collect();
                assert_eq!(
                    ids(query(true), 1),
                    first,
                    "merge {term:?} {field:?} {negate}"
                );
                let want = expected(term, field, negate, &listed);
                assert_eq!(ids(query(false), 50), want, "{term:?} {field:?} {negate}");
            }
        }
    }
}

#[test]
fn a_ranked_search_reads_bodies_only_up_to_a_page_of_results() {
    // Every note has the ranked word and the short text: a page of 5 reads
    // about 5 bodies (and titles), not 1,000. The term needs devot_fold, so
    // counting its calls counts the texts read.
    use rusqlite::functions::FunctionFlags;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};
    let (_dir, mut store) = temp_store();
    for i in 0..1000 {
        let mut n = note(&format!("n{i:04}"), &format!("note {i}"), i);
        n.body_md = format!("merge \u{e9}a {}", "word ".repeat(i as usize % 7));
        store.put_note(&n, &[]).unwrap();
    }
    let reads = Arc::new(AtomicUsize::new(0));
    let counter = Arc::clone(&reads);
    store
        .conn
        .create_scalar_function(
            "devot_fold",
            1,
            FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
            move |ctx| {
                counter.fetch_add(1, Ordering::Relaxed);
                Ok(fold_text(&ctx.get::<String>(0)?))
            },
        )
        .unwrap();
    let found = store
        .search_notes(&words(&["merge", "\u{e9}a"]), 5)
        .unwrap();
    assert_eq!(found.len(), 5);
    let reads = reads.load(Ordering::Relaxed);
    assert!(reads < 30, "{reads} texts read");
}

#[test]
fn devot_fold_agrees_with_the_shared_cases() {
    #[derive(serde::Deserialize)]
    struct Case {
        why: String,
        text: String,
        folded: String,
    }
    let cases: Vec<Case> =
        serde_json::from_str(include_str!("../../../tests/support/folds.json")).unwrap();
    assert!(cases.len() > 10);
    let (_dir, store) = temp_store();
    for case in cases {
        let folded: String = store
            .conn
            .query_row("SELECT devot_fold(?1)", [&case.text], |row| row.get(0))
            .unwrap();
        assert_eq!(folded, case.folded, "{}", case.why);
        assert_eq!(fold_text(&case.text), case.folded, "{}", case.why);
    }
    let none: Option<String> = store
        .conn
        .query_row("SELECT devot_fold(NULL)", [], |row| row.get(0))
        .unwrap();
    assert_eq!(none, None);
}

#[test]
fn the_search_index_follows_edits_and_purges() {
    let (_dir, mut store) = temp_store();
    let mut a = note("a", "Draft", 10);
    a.body_md = "first words".into();
    store.put_note(&a, &[]).unwrap();
    let mut edited = based_on(1, a.clone());
    edited.body_md = "second words".into();
    edited.updated_at = 20;
    store.put_note(&edited, &[]).unwrap();
    let found = |store: &Store, t: &str| store.search_notes(&words(&[t]), 10).unwrap().len();
    assert_eq!(found(&store, "first"), 0);
    assert_eq!(found(&store, "second"), 1);
    store
        .trash_and_purge("a", 30, "0000000000000030-0000-a")
        .unwrap();
    assert_eq!(found(&store, "second"), 0);
}

fn search_world() -> (tempfile::TempDir, Store) {
    let (dir, mut store) = temp_store();
    let mut put = |id: &str, title: &str, body: &str, book: Option<&str>, status: &str| {
        let mut n = note(id, title, 10);
        n.body_md = body.into();
        n.book_id = book.map(String::from);
        n.book_hlc = if book.is_some() {
            "0000000000000002-0000-a".into()
        } else {
            String::new()
        };
        n.status = status.into();
        store.put_note(&n, &[]).unwrap();
    };
    put(
        "relay",
        "Relay plan",
        "hibernation plan for the relay",
        Some("w"),
        "active",
    );
    put(
        "editor",
        "Editor plan",
        "a plan with Yjs and the relay",
        Some("p"),
        "none",
    );
    put(
        "week",
        "Week 41",
        "plan the week; relay later",
        Some("k"),
        "on_hold",
    );
    put(
        "loose",
        "Loose plan",
        "a \u{540c}\u{6b65} plan",
        None,
        "none",
    );
    store
        .put_tag(&TagRecord {
            id: "t".into(),
            name: "sync".into(),
            name_hlc: "0000000000000001-0000-a".into(),
            created_at: 1,
            updated_at: 1,
            deleted_at: None,
            deleted_hlc: None,
            color: None,
            color_hlc: String::new(),
        })
        .unwrap();
    for id in ["relay", "editor"] {
        store
            .put_note_tag(&NoteTagRecord {
                note_id: id.into(),
                tag_id: "t".into(),
                present: true,
                hlc: "0000000000000010-0000-a".into(),
            })
            .unwrap();
    }
    (dir, store)
}

fn text(field: TextField, value: &str, negate: bool) -> TextCondition {
    TextCondition {
        field,
        value: value.into(),
        negate,
    }
}

fn set(kind: SetKind, ids: &[&str], negate: bool) -> SetCondition {
    SetCondition {
        kind,
        ids: ids.iter().map(|s| s.to_string()).collect(),
        negate,
    }
}

fn found(store: &Store, text: Vec<TextCondition>, sets: Vec<SetCondition>) -> Vec<String> {
    let mut ids: Vec<String> = store
        .search_notes(
            &NoteQuery {
                text,
                sets,
                pinned: None,
            },
            50,
        )
        .unwrap()
        .into_iter()
        .map(|n| n.id)
        .collect();
    ids.sort();
    ids
}

#[test]
fn combines_notebook_tag_and_status_conditions_with_full_text_search() {
    let (_dir, store) = search_world();
    let plan = || vec![text(TextField::Any, "plan", false)];
    assert_eq!(
        found(&store, plan(), vec![set(SetKind::Book, &["w", "p"], false)]),
        ["editor", "relay"]
    );
    assert_eq!(
        found(&store, plan(), vec![set(SetKind::Book, &["w", "p"], true)]),
        ["loose", "week"],
        "notes in no notebook are outside every notebook"
    );
    assert_eq!(
        found(&store, plan(), vec![set(SetKind::Tag, &["t"], false)]),
        ["editor", "relay"]
    );
    assert_eq!(
        found(&store, plan(), vec![set(SetKind::Tag, &["t"], true)]),
        ["loose", "week"]
    );
    assert_eq!(
        found(&store, plan(), vec![set(SetKind::Status, &["none"], true)]),
        ["relay", "week"]
    );
    assert_eq!(
        found(
            &store,
            vec![],
            vec![set(SetKind::Status, &["active", "on_hold"], false)]
        ),
        ["relay", "week"],
        "conditions alone are a query"
    );
    assert_eq!(
        found(
            &store,
            vec![
                text(TextField::Body, "plan with", false),
                text(TextField::Title, "relay", true),
            ],
            vec![
                set(SetKind::Book, &["w", "p"], false),
                set(SetKind::Tag, &["t"], false),
                set(SetKind::Status, &["active"], true),
            ]
        ),
        ["editor"]
    );
}

#[test]
fn searches_titles_or_bodies_only_and_excludes_text() {
    let (_dir, store) = search_world();
    assert_eq!(
        found(&store, vec![text(TextField::Title, "relay", false)], vec![]),
        ["relay"]
    );
    assert_eq!(
        found(&store, vec![text(TextField::Body, "relay", false)], vec![]),
        ["editor", "relay", "week"]
    );
    assert_eq!(
        found(
            &store,
            vec![
                text(TextField::Any, "relay", false),
                text(TextField::Title, "relay", true)
            ],
            vec![]
        ),
        ["editor", "week"]
    );
    assert_eq!(
        found(&store, vec![text(TextField::Any, "relay", true)], vec![]),
        ["loose"]
    );
    assert_eq!(
        found(&store, vec![text(TextField::Title, "41", false)], vec![]),
        ["week"]
    );
    assert_eq!(
        found(
            &store,
            vec![
                text(TextField::Any, "plan", false),
                text(TextField::Body, "\u{540c}\u{6b65}", true)
            ],
            vec![]
        ),
        ["editor", "relay", "week"]
    );
    assert!(found(&store, vec![text(TextField::Title, "NEAR(", false)], vec![]).is_empty());
}

#[test]
fn keeps_only_pinned_notes_when_asked() {
    let (_dir, mut store) = search_world();
    let mut pinned = store.get_note("week", false).unwrap().unwrap();
    pinned.pinned = true;
    pinned.pinned_hlc = "0000000000000020-0000-a".into();
    store.put_note(&pinned, &[]).unwrap();
    let query = NoteQuery {
        text: vec![text(TextField::Any, "plan", false)],
        sets: vec![],
        pinned: Some(true),
    };
    let ids: Vec<String> = store
        .search_notes(&query, 50)
        .unwrap()
        .into_iter()
        .map(|n| n.id)
        .collect();
    assert_eq!(ids, ["week"]);
}

#[test]
fn keeps_only_unpinned_notes_when_asked() {
    let (_dir, mut store) = search_world();
    let mut pinned = store.get_note("week", false).unwrap().unwrap();
    pinned.pinned = true;
    pinned.pinned_hlc = "0000000000000020-0000-a".into();
    store.put_note(&pinned, &[]).unwrap();
    let ids = |pinned| -> Vec<String> {
        let query = NoteQuery {
            text: vec![text(TextField::Any, "plan", false)],
            sets: vec![],
            pinned,
        };
        let mut ids: Vec<String> = store
            .search_notes(&query, 50)
            .unwrap()
            .into_iter()
            .map(|n| n.id)
            .collect();
        ids.sort();
        ids
    };
    let all = ids(None);
    let unpinned = ids(Some(false));
    assert!(all.contains(&"week".to_string()));
    assert!(!unpinned.contains(&"week".to_string()));
    assert_eq!(unpinned.len() + 1, all.len());
    assert_eq!(ids(Some(true)), ["week"]);
}

#[test]
fn applies_every_condition_before_the_limit() {
    let (_dir, mut store) = search_world();
    for i in 0..60 {
        let mut n = note(&format!("filler{i}"), "Filler", 1_000 + i);
        n.body_md = "plan plan plan".into();
        store.put_note(&n, &[]).unwrap();
    }
    let query = |sets| NoteQuery {
        text: vec![text(TextField::Any, "plan", false)],
        sets,
        pinned: None,
    };
    assert_eq!(store.search_notes(&query(vec![]), 50).unwrap().len(), 50);
    let mut ids: Vec<String> = store
        .search_notes(&query(vec![set(SetKind::Book, &["w", "p"], false)]), 50)
        .unwrap()
        .into_iter()
        .map(|n| n.id)
        .collect();
    ids.sort();
    assert_eq!(ids, ["editor", "relay"]);
}

#[test]
fn returns_the_body_around_the_first_searched_word_found() {
    let (_dir, mut store) = temp_store();
    let mut long = note("long", "Long", 10);
    long.body_md = format!(
        "{}the hibernation plan{}",
        "lorem ipsum ".repeat(20),
        " dolor".repeat(40)
    );
    store.put_note(&long, &[]).unwrap();
    let mut short = note("short", "Short", 20);
    short.body_md = "one\nRelay here".into();
    store.put_note(&short, &[]).unwrap();
    let mut german = note("german", "German", 30);
    german.body_md = "Kein \u{c4}rger im Team".into();
    store.put_note(&german, &[]).unwrap();
    let excerpt = |query: NoteQuery| store.search_notes(&query, 10).unwrap()[0].excerpt.clone();

    let found = excerpt(words(&["hibernation"])).unwrap();
    assert!(
        found.starts_with('\u{2026}'),
        "a cut start shows an ellipsis"
    );
    assert!(found.contains("ipsum the hibernation plan dolor"));
    assert_eq!(found.chars().count(), 161);
    assert_eq!(
        excerpt(words(&["relay"])).as_deref(),
        Some("one Relay here")
    );
    assert_eq!(
        excerpt(words(&["\u{e4}RGER"])).as_deref(),
        Some("Kein \u{c4}rger im Team")
    );
    assert_eq!(
        excerpt(NoteQuery {
            text: vec![text(TextField::Title, "short", false)],
            sets: vec![],
            pinned: None,
        }),
        None,
        "a title search shows no excerpt"
    );
    assert!(
        store
            .list_notes()
            .unwrap()
            .iter()
            .all(|n| n.excerpt.is_none())
    );
}

#[test]
fn a_write_rewrites_the_search_index_only_when_title_or_markdown_changes() {
    let (_dir, mut store) = temp_store();
    let mut plan = note("plan", "Launch plan", 1);
    plan.body_md = "The relay goes first.".into();
    store.put_note(&plan, &[]).unwrap();
    let cost = |store: &mut Store, record: &NoteRecord| {
        let before = store.conn.total_changes();
        store.put_note(record, &[]).unwrap();
        store.conn.total_changes() - before
    };
    let mut pinned = based_on(1, plan.clone());
    pinned.pinned = true;
    pinned.pinned_hlc = "0000000000002-0000-test".into();
    pinned.updated_at = 2;
    assert_eq!(
        cost(&mut store, &pinned),
        2,
        "a pin writes the row and moves its sync entry on, nothing more"
    );
    let mut trashed = based_on(2, pinned.clone());
    trashed.deleted_at = Some(3);
    trashed.deleted_hlc = Some("0000000000003-0000-test".into());
    assert_eq!(cost(&mut store, &trashed), 2, "so does the Trash");
    let mut restored = based_on(3, trashed.clone());
    restored.deleted_at = None;
    restored.deleted_hlc = Some("0000000000004-0000-test".into());
    assert_eq!(cost(&mut store, &restored), 2, "and a restore");
    let found = |store: &Store, t: &str| store.search_notes(&words(&[t]), 10).unwrap().len();
    assert_eq!((found(&store, "relay"), found(&store, "launch")), (1, 1));

    let mut renamed = based_on(4, restored.clone());
    renamed.title = "Launch day".into();
    renamed.title_hlc = "0000000000005-0000-test".into();
    assert!(cost(&mut store, &renamed) > 2, "a new title is indexed");
    assert_eq!((found(&store, "plan"), found(&store, "day")), (0, 1));
    let mut edited = based_on(5, renamed.clone());
    edited.body_md = "Snapshot first.".into();
    assert!(cost(&mut store, &edited) > 2, "a new body is indexed");
    assert_eq!((found(&store, "relay"), found(&store, "snapshot")), (0, 1));
    store
        .conn
        .execute_batch("INSERT INTO notes_fts (notes_fts) VALUES ('integrity-check')")
        .unwrap();
}

#[test]
fn lists_and_searches_read_covering_indexes() {
    let (_dir, store) = temp_store();
    let plan = |sql: &str, values: &[String]| -> String {
        let mut statement = store
            .conn
            .prepare(&format!("EXPLAIN QUERY PLAN {sql}"))
            .unwrap();
        let rows = statement
            .query_map(rusqlite::params_from_iter(values.iter()), |row| {
                row.get::<_, String>(3)
            })
            .unwrap();
        rows.map(|r| r.unwrap()).collect::<Vec<_>>().join("\n")
    };
    for page in [
        NOTES_LIST_SQL
            .replace("@excludeBook", "NULL")
            .replace("@limit", "-1"),
        NOTES_LIST_SQL
            .replace("@excludeBook", "'b'")
            .replace("@limit", "21"),
    ] {
        let list = plan(&page, &[]);
        assert!(
            list.starts_with("SCAN notes USING COVERING INDEX notes_list"),
            "{list}"
        );
        assert!(!list.contains("TEMP B-TREE"), "{list}");
    }
    for by_id in [NOTE_SUMMARIES_SQL, NOTE_BODIES_SQL, NOTE_HEADS_SQL] {
        let read = plan(&by_id.replace("@ids", "'[]'").replace("@chars", "8"), &[]);
        assert!(
            read.contains("USING INDEX sqlite_autoindex_notes_1 (id=?)"),
            "{read}"
        );
        assert!(!read.contains("notes_list"), "{read}");
    }
    assert!(plan(TRASH_LIST_SQL, &[]).starts_with("SEARCH notes USING COVERING INDEX notes_trash"));
    let backlinks = plan(
        &BACKLINKS_SQL
            .replace("@id", "''")
            .replace("@excludeBook", "''")
            .replace("@limit", "200"),
        &[],
    );
    assert!(
        backlinks.starts_with("SCAN notes USING COVERING INDEX notes_list"),
        "{backlinks}"
    );
    assert!(
        backlinks.contains("SEARCH links USING COVERING INDEX links_target (target_id=?)"),
        "{backlinks}"
    );
    assert!(!backlinks.contains("TEMP B-TREE"), "{backlinks}");
    let (sql, values) = search_sql(&words(&["snapshot"]), 200);
    let ranked = plan(&sql, &values);
    assert!(ranked.contains("MATERIALIZE hits"), "{ranked}");
    assert!(
        ranked.contains("SCAN n USING COVERING INDEX notes_list"),
        "{ranked}"
    );
    assert!(
        ranked.contains("AUTOMATIC COVERING INDEX (rid=?)"),
        "{ranked}"
    );
    assert!(!ranked.contains("INTEGER PRIMARY KEY"), "{ranked}");
    // Ranked text and a scan: the matches in rank order first, and the scan
    // reads them in that order (one sort, none after the scan), so a page
    // stops it early.
    let (sql, values) = search_sql(&words(&["snapshot", "\u{540c}\u{6b65}"]), 200);
    let scanned = plan(&sql, &values);
    assert!(scanned.contains("MATERIALIZE ranked"), "{scanned}");
    let sorts: Vec<String> = {
        let mut statement = store
            .conn
            .prepare(&format!("EXPLAIN QUERY PLAN {sql}"))
            .unwrap();
        let rows: Vec<(i64, i64, String)> = statement
            .query_map(rusqlite::params_from_iter(values.iter()), |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(3)?))
            })
            .unwrap()
            .map(|r| r.unwrap())
            .collect();
        let parent = |id: i64| rows.iter().find(|r| r.0 == id);
        rows.iter()
            .filter(|r| r.2.contains("TEMP B-TREE"))
            .map(|r| {
                let mut at = r;
                while let Some(up) = parent(at.1) {
                    at = up;
                }
                if std::ptr::eq(at, r) {
                    String::new()
                } else {
                    at.2.clone()
                }
            })
            .collect()
    };
    assert_eq!(sorts, ["MATERIALIZE ranked"], "{scanned}");
    let qualifiers = NoteQuery {
        text: vec![],
        sets: vec![set(SetKind::Status, &["active"], false)],
        pinned: Some(true),
    };
    let (sql, values) = search_sql(&qualifiers, 200);
    let sets = plan(&sql, &values);
    assert!(
        sets.starts_with("SCAN n USING COVERING INDEX notes_list"),
        "{sets}"
    );
    assert!(!sets.contains("TEMP B-TREE"), "{sets}");
}

#[test]
fn search_orders_notes_saved_at_the_same_moment_by_id_as_the_list() {
    let (_dir, mut store) = temp_store();
    for id in ["a", "c", "b"] {
        let mut same = note(id, &format!("note {id}"), 5);
        same.body_md = "same words".into();
        store.put_note(&same, &[]).unwrap();
    }
    let ids = |found: Vec<NoteSummary>| found.into_iter().map(|n| n.id).collect::<Vec<_>>();
    assert_eq!(ids(store.list_notes().unwrap()), ["c", "b", "a"]);
    assert_eq!(
        ids(store.search_notes(&words(&["same"]), 10).unwrap()),
        ["c", "b", "a"]
    );
    let none = NoteQuery {
        text: vec![],
        sets: vec![],
        pinned: None,
    };
    assert_eq!(ids(store.search_notes(&none, 2).unwrap()), ["c", "b"]);
}

#[test]
fn excerpts_of_long_bodies_agree_with_the_shared_cases() {
    #[derive(serde::Deserialize)]
    struct Case {
        name: String,
        parts: Vec<(String, usize)>,
        terms: Vec<String>,
        excerpt: Option<String>,
    }
    let cases: Vec<Case> =
        serde_json::from_str(include_str!("../../../tests/support/excerpts.json")).unwrap();
    assert!(cases.len() > 10);
    for case in cases {
        let body: String = case.parts.iter().map(|(t, n)| t.repeat(*n)).collect();
        let terms: Vec<&str> = case.terms.iter().map(String::as_str).collect();
        assert_eq!(body_excerpt(&body, &terms), case.excerpt, "{}", case.name);
    }
}

#[test]
fn excerpts_read_only_a_stretch_of_a_long_body() {
    let line = "lorem ipsum **dolor** sit [amet](https://devot.app/amet) consectetur\n";
    let body = format!(
        "{}\nthe needle here\n\n{}",
        line.repeat(800),
        line.repeat(800)
    );
    let found = body_excerpt(&body, &["needle"]).unwrap();
    assert!(found.contains("amet consectetur the needle here lorem"));
    // A page of results reads each body whole, unless an excerpt reads only
    // the stretches around the places it looks at.
    let read = |work: &dyn Fn()| {
        readable::READ_BYTES.with(|read| read.set(0));
        work();
        readable::READ_BYTES.with(|read| read.get())
    };
    let found = read(&|| {
        body_excerpt(&body, &["needle"]);
    });
    let absent = read(&|| {
        body_excerpt(&body, &["absent"]);
    });
    let whole = read(&|| {
        readable::readable_text(&body);
    });
    assert!(
        (found + absent) * 4 < whole,
        "two excerpts read {found} and {absent} bytes, against {whole} to read the body"
    );
}

#[test]
fn excerpts_skip_front_matter_and_markdown_markers() {
    let (_dir, mut store) = temp_store();
    let mut plan = note("plan", "Launch", 10);
    plan.body_md = "---\ntitle: Launch plan\ntags: [work, q4]\n---\n\
        ![Board](board.png)\n# Inbox\nSee [[Plan]] and the **launch** list"
        .into();
    store.put_note(&plan, &[]).unwrap();
    let excerpt = |terms: &[&str]| {
        store.search_notes(&words(terms), 10).unwrap()[0]
            .excerpt
            .clone()
    };
    assert_eq!(
        excerpt(&["launch"]).as_deref(),
        Some("Board Inbox See Plan and the launch list")
    );
    // A word only the front matter holds finds the note but shows no excerpt.
    assert_eq!(excerpt(&["work"]), None);
}

#[test]
fn stores_attachments_for_live_notes_and_purges_them_with_the_note() {
    let (_dir, mut store) = temp_store();
    store.put_note(&note("n", "Note", 10), &[]).unwrap();
    let file = |id: &str, note_id: &str| FileRecord {
        id: id.into(),
        note_id: note_id.into(),
        name: "a.png".into(),
        mime: "image/png".into(),
        data: vec![1, 2, 3],
        created_at: 1,
    };
    assert!(store.put_file(&file("f1", "n")).unwrap());
    assert!(
        !store.put_file(&file("f2", "missing")).unwrap(),
        "no note, no file"
    );
    assert_eq!(store.get_file("f1").unwrap().unwrap().data, vec![1, 2, 3]);
    assert!(store.get_file("f2").unwrap().is_none());

    let mut trashed = based_on(1, note("n", "Note", 10));
    trashed.deleted_at = Some(20);
    trashed.deleted_hlc = Some("0000000000000020-0000-a".into());
    store.put_note(&trashed, &[]).unwrap();
    assert!(store.get_file("f1").unwrap().is_some());
    store
        .trash_and_purge("n", 30, "0000000000000030-0000-a")
        .unwrap();
    assert!(store.get_file("f1").unwrap().is_none());
}

#[test]
fn reads_bodies_of_live_notes_and_names_of_attachments_for_the_mirror() {
    let (_dir, mut store) = temp_store();
    store.put_note(&note("a", "Alive", 10), &[]).unwrap();
    store.put_note(&note("b", "Trashed", 10), &[]).unwrap();
    store.put_note(&note("c", "Purged", 10), &[]).unwrap();
    let mut trashed = based_on(1, note("b", "Trashed", 10));
    trashed.deleted_at = Some(20);
    trashed.deleted_hlc = Some("0000000000000020-0000-a".into());
    store.put_note(&trashed, &[]).unwrap();
    let mut purged = based_on(1, note("c", "Purged", 10));
    purged.deleted_at = Some(20);
    purged.deleted_hlc = Some("0000000000000020-0000-a".into());
    store.put_note(&purged, &[]).unwrap();
    store
        .trash_and_purge("c", 30, "0000000000000030-0000-a")
        .unwrap();
    let ids = ["a", "b", "c", "missing"].map(String::from);
    assert_eq!(
        store.note_bodies(&ids).unwrap(),
        vec![("a".to_string(), "# Alive\n".to_string())]
    );
    assert!(store.note_bodies(&[]).unwrap().is_empty());

    store
        .put_file(&FileRecord {
            id: "f1".into(),
            note_id: "a".into(),
            name: "board.png".into(),
            mime: "image/png".into(),
            data: vec![1, 2, 3],
            created_at: 1,
        })
        .unwrap();
    assert_eq!(
        store.file_names(&["f1".into(), "f2".into()]).unwrap(),
        vec![(
            "f1".to_string(),
            "board.png".to_string(),
            "image/png".to_string()
        )]
    );
}

#[test]
fn copies_attachments_to_a_live_note_and_keeps_them_when_the_source_is_purged() {
    let (_dir, mut store) = temp_store();
    store.put_note(&note("a", "Source", 10), &[]).unwrap();
    store.put_note(&note("b", "Extracted", 11), &[]).unwrap();
    let original = FileRecord {
        id: "f1".into(),
        note_id: "a".into(),
        name: "shot.png".into(),
        mime: "image/png".into(),
        data: vec![1, 2, 3],
        created_at: 1,
    };
    assert!(store.put_file(&original).unwrap());
    let copy = |from: &str, to: &str| FileCopy {
        from: from.into(),
        to: to.into(),
    };
    assert!(
        store
            .copy_files("b", &[copy("f1", "f2"), copy("gone", "f3")], 50)
            .unwrap()
    );
    assert_eq!(
        store.get_file("f2").unwrap(),
        Some(FileRecord {
            id: "f2".into(),
            note_id: "b".into(),
            created_at: 50,
            ..original.clone()
        })
    );
    assert!(store.get_file("f3").unwrap().is_none(), "nothing to copy");
    assert!(
        !store
            .copy_files("missing", &[copy("f1", "f4")], 50)
            .unwrap(),
        "no note, no copy"
    );
    assert!(store.get_file("f4").unwrap().is_none());

    store
        .trash_and_purge("a", 60, "0000000000000060-0000-a")
        .unwrap();
    assert!(store.get_file("f1").unwrap().is_none());
    assert_eq!(store.get_file("f2").unwrap().unwrap().data, vec![1, 2, 3]);

    let mut trashed = based_on(1, note("b", "Extracted", 11));
    trashed.deleted_at = Some(70);
    trashed.deleted_hlc = Some("0000000000000070-0000-a".into());
    store.put_note(&trashed, &[]).unwrap();
    assert!(!store.copy_files("b", &[copy("f2", "f5")], 80).unwrap());
    assert!(store.get_file("f5").unwrap().is_none());
}

fn note_showing(id: &str, body: &str) -> NoteRecord {
    NoteRecord {
        body_md: body.into(),
        ..note(id, id, 10)
    }
}

fn in_trash(mut record: NoteRecord, at: i64) -> NoteRecord {
    record.deleted_at = Some(at);
    record.deleted_hlc = Some(format!("{at:016}-0000-a"));
    record
}

fn attachment(id: &str, note_id: &str) -> FileRecord {
    FileRecord {
        id: id.into(),
        note_id: note_id.into(),
        name: "shot.png".into(),
        mime: "image/png".into(),
        data: vec![1, 2, 3],
        created_at: 1,
    }
}

fn owner(store: &Store, file: &str) -> Option<String> {
    store.get_file(file).unwrap().map(|f| f.note_id)
}

const F1: &str = "0192a6f0-0000-7000-8000-00000000f001";
const F2: &str = "0192a6f0-0000-7000-8000-00000000f002";
const F3: &str = "0192a6f0-0000-7000-8000-00000000f003";
const F4: &str = "0192a6f0-0000-7000-8000-00000000f004";

#[test]
fn purging_a_note_keeps_the_attachments_other_notes_still_show() {
    let (_dir, mut store) = temp_store();
    let shows = |ids: &[&str]| -> String {
        ids.iter()
            .map(|id| format!("![shot](devot://file/{id})\n"))
            .collect()
    };
    store
        .put_note(&note_showing("a", &shows(&[F1, F2, F3, F4])), &[])
        .unwrap();
    for id in [F1, F2, F3, F4] {
        assert!(store.put_file(&attachment(id, "a")).unwrap());
    }
    store
        .put_note(&in_trash(note_showing("b", &shows(&[F1, F2])), 20), &[])
        .unwrap();
    let pasted = format!("Pasted at a size ![](devot://file/{F1}#half) and bare devot://file/{F1}");
    store.put_note(&note_showing("d", &pasted), &[]).unwrap();
    store
        .put_note(&note_showing("c", &shows(&[F1])), &[])
        .unwrap();
    let near = format!(
        "DEVOT://FILE/{} devot://file/{} {F4}",
        F3.to_uppercase(),
        &F3[..30]
    );
    store.put_note(&note_showing("e", &near), &[]).unwrap();
    let mut titled = note_showing("f", "No images");
    titled.title = format!("devot://file/{F4}");
    store.put_note(&titled, &[]).unwrap();

    store
        .trash_and_purge("a", 30, "0000000000000030-0000-a")
        .unwrap();
    assert_eq!(owner(&store, F1).as_deref(), Some("c"));
    assert_eq!(owner(&store, F2).as_deref(), Some("b"));
    assert_eq!(owner(&store, F3), None);
    assert_eq!(owner(&store, F4), None);
    assert_eq!(store.get_file(F1).unwrap().unwrap().data, vec![1, 2, 3]);

    store
        .trash_and_purge("b", 40, "0000000000000040-0000-a")
        .unwrap();
    assert_eq!(owner(&store, F2), None);
    assert_eq!(owner(&store, F1).as_deref(), Some("c"));
    store
        .trash_and_purge("c", 50, "0000000000000050-0000-a")
        .unwrap();
    assert_eq!(owner(&store, F1).as_deref(), Some("d"));
    store
        .trash_and_purge("d", 60, "0000000000000060-0000-a")
        .unwrap();
    assert_eq!(owner(&store, F1), None);
}

#[test]
fn an_attachment_no_other_note_shows_any_more_goes_with_its_note() {
    let (_dir, mut store) = temp_store();
    store
        .put_note(&note_showing("a", &format!("![](devot://file/{F1})")), &[])
        .unwrap();
    assert!(store.put_file(&attachment(F1, "a")).unwrap());
    store
        .put_note(&note_showing("b", &format!("![](devot://file/{F1})")), &[])
        .unwrap();
    store
        .put_note(
            &based_on(1, note_showing("b", "The image was removed")),
            &[],
        )
        .unwrap();
    store
        .trash_and_purge("a", 30, "0000000000000030-0000-a")
        .unwrap();
    assert_eq!(owner(&store, F1), None);
}

#[test]
fn lists_the_live_notes_linking_to_a_note_outside_a_notebook_newest_first() {
    let (_dir, mut store) = temp_store();
    let target = "0192a6f0-0000-7000-8000-000000000001";
    let templates = "00000000-0000-7000-8000-000000000001";
    let links = [target.to_string()];
    store.put_note(&note(target, "Target", 1), &links).unwrap();
    store.put_note(&note("older", "Older", 50), &links).unwrap();
    store.put_note(&note("b-newer", "B", 70), &links).unwrap();
    store.put_note(&note("c-newer", "C", 70), &links).unwrap();
    store
        .put_note(&note("unrelated", "Unrelated", 90), &[])
        .unwrap();
    let mut template = note("template", "Template", 80);
    template.book_id = Some(templates.into());
    store.put_note(&template, &links).unwrap();
    let mut trashed = note("trashed", "Trashed", 60);
    trashed.deleted_at = Some(61);
    trashed.deleted_hlc = Some("0000000000061-0000-test".into());
    store.put_note(&trashed, &links).unwrap();
    store
        .put_note(&note("purged", "Purged", 65), &links)
        .unwrap();
    store
        .trash_and_purge("purged", 66, "0000000000066-0000-test")
        .unwrap();

    let ids = |limit| -> Vec<String> {
        store
            .list_backlinks(target, templates, limit)
            .unwrap()
            .into_iter()
            .map(|n| n.id)
            .collect()
    };
    assert_eq!(ids(200), ["c-newer", "b-newer", "older"]);
    assert_eq!(ids(2), ["c-newer", "b-newer"]);
    let first = &store.list_backlinks(target, templates, 1).unwrap()[0];
    assert_eq!(first.title, "C");
    assert_eq!(first.updated_at, 70);
    assert_eq!(first.body_version, 1);
    assert_eq!(first.excerpt, None);
}

#[test]
fn gives_the_links_between_live_notes_outside_a_notebook_with_their_titles() {
    let (_dir, mut store) = temp_store();
    let templates = "00000000-0000-7000-8000-000000000001";
    let to = |ids: &[&str]| ids.iter().map(|id| id.to_string()).collect::<Vec<_>>();
    store
        .put_note(&note("a", "A", 1), &to(&["b", "c", "a", "gone"]))
        .unwrap();
    store.put_note(&note("b", "B", 2), &to(&["a"])).unwrap();
    store
        .put_note(&note("c", "C", 3), &to(&["template"]))
        .unwrap();
    let mut template = note("template", "Template", 4);
    template.book_id = Some(templates.into());
    store.put_note(&template, &to(&["a"])).unwrap();
    let mut trashed = note("trashed", "Trashed", 5);
    trashed.deleted_at = Some(6);
    trashed.deleted_hlc = Some("0000000000006-0000-test".into());
    store.put_note(&trashed, &to(&["a"])).unwrap();

    let graph = store.link_graph(templates, 20_000).unwrap();
    let pair = |s: &str, t: &str| (s.to_string(), t.to_string());
    assert_eq!(
        graph.links,
        [pair("a", "b"), pair("a", "c"), pair("b", "a")]
    );
    let titles: Vec<_> = graph
        .notes
        .iter()
        .map(|n| (n.id.as_str(), n.title.as_str()))
        .collect();
    assert_eq!(titles, [("a", "A"), ("b", "B"), ("c", "C")]);
    assert_eq!(
        store.link_graph(templates, 1).unwrap().links,
        [pair("a", "b")]
    );
}

fn link_rows(store: &Store) -> Vec<(String, String)> {
    let mut stmt = store
        .conn
        .prepare("SELECT source_id, target_id FROM links ORDER BY source_id, target_id")
        .unwrap();
    stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap()
}

#[test]
fn keeps_each_notes_link_rows_with_its_latest_body() {
    let (_dir, mut store) = temp_store();
    let pair = |s: &str, t: &str| (s.to_string(), t.to_string());
    store
        .put_note(&note("a", "A", 10), &["b".into(), "c".into()])
        .unwrap();
    store.put_note(&note("b", "B", 10), &["a".into()]).unwrap();
    assert_eq!(
        link_rows(&store),
        [pair("a", "b"), pair("a", "c"), pair("b", "a")]
    );
    store
        .put_note(&based_on(1, note("a", "A", 11)), &["d".into()])
        .unwrap();
    let mut trashed = based_on(1, note("b", "B", 12));
    trashed.deleted_at = Some(12);
    trashed.deleted_hlc = Some("0000000000000012-0000-a".into());
    store.put_note(&trashed, &["a".into()]).unwrap();
    assert_eq!(link_rows(&store), [pair("a", "d"), pair("b", "a")]);
    store
        .trash_and_purge("b", 13, "0000000000000013-0000-a")
        .unwrap();
    assert_eq!(link_rows(&store), [pair("a", "d")]);
    // A write to the purged note is refused, and leaves the links as they were.
    assert!(matches!(
        store.put_note(&note("b", "B", 14), &["a".into()]),
        Err(StorageError::Purged)
    ));
    assert_eq!(link_rows(&store), [pair("a", "d")]);
}

#[test]
fn the_link_migration_indexes_existing_bodies_like_the_core() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("devot.sqlite");
    let a = "0192a6f0-0000-7000-8000-00000000000a";
    let b = "0192a6f0-0000-7000-8000-00000000000b";
    {
        // A version 6 database with bodies written before the index existed.
        let conn = Connection::open(&path).unwrap();
        for (index, sql) in MIGRATIONS.iter().take(6).enumerate() {
            conn.execute_batch(sql).unwrap();
            conn.pragma_update(None, "user_version", index as u32 + 1)
                .unwrap();
        }
        let body = format!(
            "[x](devot://note/{b}) [y](devot://note/{a}) devot://note/{b}\n\
             ![](devot://file/{a}) devot://note/{}  devot://note/{a}0 devot://note/{}",
            a.to_uppercase(),
            &a[..30]
        );
        conn.execute(
            "INSERT INTO notes (id, title, title_hlc, body_md, ydoc, created_at, updated_at)
             VALUES ('src', '', '', ?1, x'', 1, 1)",
            [body],
        )
        .unwrap();
    }
    let store = Store::open(&path).unwrap();
    let pair = |t: &str| ("src".to_string(), t.to_string());
    // Same as noteLinks in src/core/links.ts: a and b once each, nothing else.
    assert_eq!(link_rows(&store), [pair(a), pair(b)]);
}

#[derive(Debug, PartialEq)]
struct Contents {
    notes: Vec<NoteSummary>,
    records: Vec<Option<NoteRecord>>,
    trash: Vec<TrashedNote>,
    books: Vec<BookRecord>,
    tags: Vec<TagRecord>,
    file: Option<FileRecord>,
    found: Vec<NoteSummary>,
}

fn contents(store: &Store) -> Contents {
    let ids = ["a", "b", "c", "late"];
    Contents {
        notes: store.list_notes().unwrap(),
        records: ids
            .iter()
            .flat_map(|id| {
                [
                    store.get_note(id, false).unwrap(),
                    store.get_note(id, true).unwrap(),
                ]
            })
            .collect(),
        trash: store.list_trash().unwrap(),
        books: store.list_books().unwrap(),
        tags: store.list_tags().unwrap(),
        file: store.get_file("f1").unwrap(),
        found: store.search_notes(&words(&["Groceries"]), 50).unwrap(),
    }
}

fn filled_store() -> (tempfile::TempDir, Store) {
    let (dir, mut store) = temp_store();
    store
        .put_book(&book("bk", "Home", "0000000000000001-0000-a"))
        .unwrap();
    let mut a = note("a", "Groceries", 10);
    a.book_id = Some("bk".into());
    a.pinned = true;
    store.put_note(&a, &[]).unwrap();
    store.put_note(&note("b", "Ideas", 11), &[]).unwrap();
    let mut c = note("c", "Old", 12);
    c.deleted_at = Some(13);
    c.deleted_hlc = Some("0000000000000013-0000-a".into());
    store.put_note(&c, &[]).unwrap();
    store
        .put_tag(&TagRecord {
            id: "t".into(),
            name: "home".into(),
            name_hlc: "0000000000000001-0000-a".into(),
            created_at: 1,
            updated_at: 1,
            deleted_at: None,
            deleted_hlc: None,
            color: None,
            color_hlc: String::new(),
        })
        .unwrap();
    store
        .put_note_tag(&NoteTagRecord {
            note_id: "a".into(),
            tag_id: "t".into(),
            present: true,
            hlc: "0000000000000010-0000-a".into(),
        })
        .unwrap();
    store
        .put_file(&FileRecord {
            id: "f1".into(),
            note_id: "a".into(),
            name: "a.png".into(),
            mime: "image/png".into(),
            data: vec![9; 70_000],
            created_at: 1,
        })
        .unwrap();
    (dir, store)
}

#[test]
fn restoring_a_snapshot_brings_back_every_record() {
    let (dir, mut store) = filled_store();
    let before = contents(&store);
    let snapshot = dir.path().join("snapshot.sqlite");
    super::snapshot(&dir.path().join("devot.sqlite"), &snapshot).unwrap();

    store
        .put_note(&note("late", "Groceries later", 20), &[])
        .unwrap();
    store
        .put_note(&based_on(1, note("b", "Ideas renamed", 21)), &[])
        .unwrap();
    store
        .trash_and_purge("a", 22, "0000000000000022-0000-a")
        .unwrap();
    store
        .trash_and_purge("c", 22, "0000000000000022-0000-a")
        .unwrap();
    store
        .put_book(&book("bk", "Work", "0000000000000023-0000-a"))
        .unwrap();
    assert_ne!(contents(&store), before);

    store.restore_from(&snapshot).unwrap();
    assert_eq!(contents(&store), before);
    // A snapshot is one self-contained file: reading it leaves nothing beside it.
    for side in ["snapshot.sqlite-wal", "snapshot.sqlite-shm"] {
        assert!(!dir.path().join(side).exists(), "{side}");
    }
    assert!(store.integrity_ok().unwrap());
    assert_eq!(store.schema_version().unwrap(), SCHEMA_VERSION);
    store
        .put_note(&note("late", "After restore", 30), &[])
        .unwrap();
    assert_eq!(store.list_notes().unwrap()[0].title, "After restore");
}

#[test]
fn a_restore_refuses_a_snapshot_from_a_newer_devot() {
    let (dir, mut store) = filled_store();
    let snapshot = dir.path().join("snapshot.sqlite");
    super::snapshot(&dir.path().join("devot.sqlite"), &snapshot).unwrap();
    Connection::open(&snapshot)
        .unwrap()
        .pragma_update(None, "user_version", SCHEMA_VERSION + 1)
        .unwrap();
    let before = contents(&store);
    assert!(matches!(
        store.restore_from(&snapshot),
        Err(StorageError::NewerSchema(_))
    ));
    assert_eq!(contents(&store), before);
}

#[test]
fn a_snapshot_of_a_missing_database_fails() {
    let dir = tempfile::tempdir().unwrap();
    assert!(
        super::snapshot(
            &dir.path().join("none.sqlite"),
            &dir.path().join("s.sqlite")
        )
        .is_err()
    );
    assert!(!dir.path().join("s.sqlite").exists());
}

#[test]
fn a_snapshot_compacts_committed_sync_purges_before_copying() {
    let (dir, mut store) = temp_store();
    let secret = "qxjzvwkpfyb";
    let mut doomed = note("doomed", "", 10);
    doomed.body_md = secret.repeat(400);
    store.put_note(&doomed, &[]).unwrap();
    store.put_note(&note("kept", "Retained", 10), &[]).unwrap();
    store.catch_up_search_index(None).unwrap();
    store
        .sync_purge_deferred("doomed", 20, "0000000000000020-0000-remote")
        .unwrap();
    assert!(super::purge::sync_purges_pending(&store.conn).unwrap());
    let backup = dir.path().join("snapshot.sqlite");
    super::snapshot(&dir.path().join("devot.sqlite"), &backup).unwrap();
    assert!(!super::purge::sync_purges_pending(&store.conn).unwrap());
    let copy = open_read_only(&backup).unwrap();
    assert_eq!(
        copy.query_row("SELECT title FROM notes WHERE id = 'kept'", [], |row| {
            row.get::<_, String>(0)
        })
        .unwrap(),
        "Retained"
    );
    drop(copy);
    let bytes = std::fs::read(&backup).unwrap();
    for trigram in secret.as_bytes().windows(3) {
        assert!(!bytes.windows(3).any(|window| window == trigram));
    }
}

#[test]
fn a_failed_pending_compaction_prevents_a_snapshot_and_keeps_the_marker() {
    let (dir, mut store) = temp_store();
    store
        .put_note(&note("doomed", "Confidential", 10), &[])
        .unwrap();
    store.catch_up_search_index(None).unwrap();
    store
        .sync_purge_deferred("doomed", 20, "0000000000000020-0000-remote")
        .unwrap();
    store
        .conn
        .execute_batch(
            "CREATE TRIGGER refuse_compaction BEFORE DELETE ON sync_state
        WHEN old.key = 'searchCompactionPending' BEGIN SELECT RAISE(ABORT, 'E_TEST'); END",
        )
        .unwrap();
    let backup = dir.path().join("snapshot.sqlite");
    assert_eq!(
        super::snapshot(&dir.path().join("devot.sqlite"), &backup)
            .unwrap_err()
            .code(),
        "E_STORAGE_SNAPSHOT_CHECK_FAILED"
    );
    assert!(super::purge::sync_purges_pending(&store.conn).unwrap());
    assert!(!backup.exists());
}

#[test]
fn snapshot_compaction_preserves_only_locks_and_interrupts() {
    use rusqlite::ffi;
    let error =
        |code| StorageError::Sqlite(rusqlite::Error::SqliteFailure(ffi::Error::new(code), None));
    for code in [
        ffi::SQLITE_CORRUPT,
        ffi::SQLITE_NOTADB,
        ffi::SQLITE_FULL,
        ffi::SQLITE_IOERR,
        ffi::SQLITE_READONLY,
        ffi::SQLITE_CONSTRAINT,
        ffi::SQLITE_ERROR,
    ] {
        assert!(matches!(
            super::open::snapshot_compaction_error(error(code)),
            StorageError::SnapshotCheckFailed
        ));
    }
    for code in [ffi::SQLITE_BUSY, ffi::SQLITE_LOCKED, ffi::SQLITE_INTERRUPT] {
        let StorageError::Sqlite(rusqlite::Error::SqliteFailure(actual, _)) =
            super::open::snapshot_compaction_error(error(code))
        else {
            panic!("not a SQLite error")
        };
        assert_eq!(actual.extended_code, code);
    }
    assert!(matches!(
        super::open::snapshot_compaction_error(StorageError::Refused("E_TEST")),
        StorageError::SnapshotCheckFailed
    ));
}

/// Child half of the crash-safety test: writes notes until killed and
/// reports each one only after its transaction committed.
#[test]
#[ignore = "run by crash_safety_keeps_every_committed_note"]
fn crash_child_writer() {
    let Ok(path) = std::env::var("DEVOT_CRASH_DB") else {
        return;
    };
    let mut store = Store::open(Path::new(&path)).unwrap();
    let mut out = std::io::stdout().lock();
    for i in 0..1_000_000_i64 {
        let id = format!("note-{i:07}");
        let mut record = note(&id, "Crash", i);
        record.ydoc = vec![7; 4096];
        store.put_note(&record, &[]).unwrap();
        writeln!(out, "committed {id}").unwrap();
        out.flush().unwrap();
    }
}

#[test]
fn crash_safety_keeps_every_committed_note() {
    let exe = std::env::current_exe().unwrap();
    for (round, kill_after_ms) in [37_u64, 113, 251, 409].into_iter().enumerate() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("devot.sqlite");
        let mut child = Command::new(&exe)
            .args([
                "--exact",
                "storage::tests::crash_child_writer",
                "--ignored",
                "--nocapture",
                "--test-threads=1",
            ])
            .env("DEVOT_CRASH_DB", &path)
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let stdout = child.stdout.take().unwrap();
        let (first_tx, first_rx) = std::sync::mpsc::channel();
        let reader = std::thread::spawn(move || {
            let mut committed = Vec::new();
            for line in BufReader::new(stdout)
                .lines()
                .map_while(std::result::Result::ok)
            {
                if let Some(id) = line.strip_prefix("committed ") {
                    if committed.is_empty() {
                        let _ = first_tx.send(());
                    }
                    committed.push(id.to_owned());
                }
            }
            committed
        });

        // Start the clock at the first commit, so slow machines (CI) still
        // kill the writer mid-stream rather than before it starts.
        first_rx
            .recv_timeout(Duration::from_secs(30))
            .expect("the child never committed a note");
        let started = Instant::now();
        while started.elapsed() < Duration::from_millis(kill_after_ms) {
            std::thread::sleep(Duration::from_millis(5));
        }
        child.kill().unwrap();
        child.wait().unwrap();
        let committed = reader.join().unwrap();
        assert!(
            !committed.is_empty(),
            "round {round}: the child wrote nothing"
        );

        let store = Store::open(&path).unwrap();
        assert!(
            store.integrity_ok().unwrap(),
            "round {round}: integrity check failed"
        );
        for id in &committed {
            assert!(
                store.get_note(id, false).unwrap().is_some(),
                "round {round}: committed note {id} is missing"
            );
        }
    }
}

#[test]
fn keeps_revisions_per_note_newest_first() {
    let (_dir, mut store) = temp_store();
    store.put_note(&note("a", "A", 10), &[]).unwrap();
    store.put_note(&note("b", "B", 10), &[]).unwrap();
    store
        .put_revision(&version("r1", "a", 100, &[1, 2]))
        .unwrap();
    store
        .put_revision(&event("r2", "a", "title", 200, Some("A")))
        .unwrap();
    store.put_revision(&version("r3", "b", 300, &[3])).unwrap();
    store
        .put_revision(&event("r4", "a", "book", 200, None))
        .unwrap();

    let listed = store.list_revisions("a").unwrap();
    let ids: Vec<&str> = listed.iter().map(|r| r.id.as_str()).collect();
    assert_eq!(ids, ["r4", "r2", "r1"]);
    assert_eq!(listed[2].length, Some(2));
    assert_eq!(
        store.get_revision("r1").unwrap(),
        Some(version("r1", "a", 100, &[1, 2]))
    );
    assert_eq!(store.get_revision("missing").unwrap(), None);
}

#[test]
fn updates_a_revision_only_for_its_own_note_and_kind() {
    let (_dir, mut store) = temp_store();
    store.put_note(&note("a", "A", 10), &[]).unwrap();
    store.put_note(&note("b", "B", 10), &[]).unwrap();
    store
        .put_revision(&event("t", "a", "title", 100, Some("Dra")))
        .unwrap();
    store
        .put_revision(&event("t", "a", "title", 150, Some("Draft")))
        .unwrap();
    assert_eq!(
        store.get_revision("t").unwrap(),
        Some(event("t", "a", "title", 150, Some("Draft")))
    );
    store
        .put_revision(&event("t", "b", "title", 160, Some("Other")))
        .unwrap();
    store
        .put_revision(&event("t", "a", "status", 170, Some("active")))
        .unwrap();
    assert_eq!(
        store.get_revision("t").unwrap(),
        Some(event("t", "a", "title", 150, Some("Draft")))
    );
}

#[test]
fn compaction_deletes_only_the_named_revisions_of_the_note() {
    let (_dir, mut store) = temp_store();
    store.put_note(&note("a", "A", 10), &[]).unwrap();
    store.put_note(&note("b", "B", 10), &[]).unwrap();
    for (id, note_id) in [("r1", "a"), ("r2", "a"), ("r3", "b")] {
        store.put_revision(&version(id, note_id, 1, &[1])).unwrap();
    }
    store
        .delete_revisions("a", &["r1".into(), "r3".into()])
        .unwrap();
    assert_eq!(store.list_revisions("a").unwrap().len(), 1);
    assert_eq!(store.list_revisions("b").unwrap().len(), 1);
}

fn compaction_world() -> (tempfile::TempDir, Store) {
    let (dir, mut store) = temp_store();
    for id in ["a", "b", "c", "d", "e"] {
        store.put_note(&note(id, id, 10), &[]).unwrap();
    }
    for (id, note_id, at) in [
        ("r1", "a", 100),
        ("r2", "a", 250),
        ("r3", "b", 250),
        ("r4", "b", 400),
        ("r5", "c", 100),
        ("r6", "c", 150),
        ("r7", "d", 250),
        ("r10", "e", 250),
    ] {
        store.put_revision(&version(id, note_id, at, &[1])).unwrap();
    }
    store
        .put_revision(&event("r8", "d", "title", 260, Some("D")))
        .unwrap();
    let mut baseline = version("r9", "e", 100, &[1]);
    baseline.value = Some(BASELINE.into());
    store.put_revision(&baseline).unwrap();
    // What an accepted AI edit wrote is kept like a baseline.
    let mut ai = version("r11", "e", 120, &[1]);
    ai.value = Some(AI_EDIT.into());
    store.put_revision(&ai).unwrap();
    (dir, store)
}

#[test]
fn lists_every_plain_version_of_the_notes_a_sweep_weighs() {
    let (_dir, store) = compaction_world();
    let page = |from, to, after: &str, limit| -> Vec<String> {
        store
            .compactable_versions(from, to, after, limit)
            .unwrap()
            .into_iter()
            .map(|v| format!("{}/{}@{}", v.note_id, v.id, v.at))
            .collect()
    };
    let listed = |from, to| page(from, to, "", 500);
    assert_eq!(listed(200, 300), ["a/r2@250", "a/r1@100"]);
    assert_eq!(
        listed(0, 300),
        ["a/r2@250", "a/r1@100", "c/r6@150", "c/r5@100"]
    );
    assert_eq!(
        listed(0, 500),
        [
            "a/r2@250", "a/r1@100", "b/r4@400", "b/r3@250", "c/r6@150", "c/r5@100"
        ]
    );
    assert_eq!(listed(300, 500), ["b/r4@400", "b/r3@250"]);
    assert_eq!(page(0, 500, "", 1), ["a/r2@250", "a/r1@100"]);
    assert_eq!(
        page(0, 500, "a", 2),
        ["b/r4@400", "b/r3@250", "c/r6@150", "c/r5@100"]
    );
    assert!(page(0, 500, "c", 2).is_empty());
}

#[test]
fn compaction_deletes_only_plain_versions_and_records_the_sweep() {
    let (_dir, mut store) = compaction_world();
    let ids = |store: &Store, note_id| -> Vec<String> {
        store
            .list_revisions(note_id)
            .unwrap()
            .into_iter()
            .map(|r| r.id)
            .collect()
    };
    assert_eq!(store.last_compaction().unwrap(), None);
    let named = ["r1", "r8", "r9", "r11", "zz"].map(String::from);
    store.compact_revisions(&named, None).unwrap();
    assert_eq!(ids(&store, "a"), ["r2"]);
    assert_eq!(ids(&store, "d"), ["r8", "r7"]);
    assert_eq!(ids(&store, "e"), ["r10", "r11", "r9"]);
    assert_eq!(store.last_compaction().unwrap(), None);
    store.compact_revisions(&[], Some(5000)).unwrap();
    assert_eq!(store.last_compaction().unwrap(), Some(5000));
    // A clock set back records the earlier time: the next sweep starts there.
    store
        .compact_revisions(&["r2".to_string()], Some(4000))
        .unwrap();
    assert_eq!(store.last_compaction().unwrap(), Some(4000));
    assert!(ids(&store, "a").is_empty());
}

#[test]
fn trashing_keeps_revisions_and_purging_deletes_them_for_good() {
    let (_dir, mut store) = temp_store();
    store.put_note(&note("a", "A", 10), &[]).unwrap();
    store.put_revision(&version("r1", "a", 1, &[1])).unwrap();
    let mut trashed = based_on(1, note("a", "A", 11));
    trashed.deleted_at = Some(11);
    trashed.deleted_hlc = Some("0000000000000011-0000-a".into());
    store.put_note(&trashed, &[]).unwrap();
    assert_eq!(store.list_revisions("a").unwrap().len(), 1);

    store
        .trash_and_purge("a", 30, "0000000000000030-0000-a")
        .unwrap();
    assert!(store.list_revisions("a").unwrap().is_empty());
    store.put_revision(&version("r2", "a", 31, &[1])).unwrap();
    store.put_revision(&version("r3", "zz", 31, &[1])).unwrap();
    assert!(store.list_revisions("a").unwrap().is_empty());
    assert!(store.list_revisions("zz").unwrap().is_empty());
}

#[test]
fn lists_activity_since_a_time() {
    let (_dir, mut store) = temp_store();
    let mut a = note("a", "A", 500);
    a.created_at = 10;
    store.put_note(&a, &[]).unwrap();
    store
        .put_revision(&version("r1", "a", 50, &[1, 2, 3, 4, 5]))
        .unwrap();
    store
        .put_revision(&version("r2", "a", 200, &[1, 2]))
        .unwrap();
    // Taken at the same time: ordered by length, then as stored.
    store
        .put_revision(&version("r3", "a", 250, &[1, 2, 3]))
        .unwrap();
    store.put_revision(&version("r4", "a", 250, &[1])).unwrap();
    store
        .put_revision(&event("r5", "a", "title", 300, Some(BASELINE)))
        .unwrap();
    store
        .put_revision(&event("r6", "a", "status", 300, Some("active")))
        .unwrap();
    let mut b = note("b", "B", 150);
    b.created_at = 150;
    store.put_note(&b, &[]).unwrap();
    // A baseline is left out, but is the version before the next one.
    store
        .put_revision(&RevisionRecord {
            value: Some(BASELINE.into()),
            ..version("r8", "b", 160, &[1, 2, 3, 4])
        })
        .unwrap();
    store
        .put_revision(&version("r9", "b", 180, &[1, 2, 3, 4, 5, 6]))
        .unwrap();
    let mut d = note("d", "D", 170);
    d.created_at = 160;
    d.deleted_at = Some(170);
    d.deleted_hlc = Some("0000000000000170-0000-a".into());
    store.put_note(&d, &[]).unwrap();
    let mut c = note("c", "C", 400);
    c.created_at = 400;
    store.put_note(&c, &[]).unwrap();
    store.put_revision(&version("r7", "c", 400, &[1])).unwrap();
    store
        .trash_and_purge("c", 450, "0000000000000450-0000-a")
        .unwrap();

    let mut data = store.list_activity(100).unwrap();
    data.notes.sort_by(|x, y| x.id.cmp(&y.id));
    data.revisions.sort_by_key(|r| (r.at, r.length, r.previous));
    let created = |id: &str, created_at| ActivityNote {
        id: id.into(),
        created_at,
    };
    assert_eq!(data.notes, [created("b", 150), created("d", 160)]);
    let revision = |note_id: &str, kind: &str, at, length, previous| ActivityRevision {
        note_id: note_id.into(),
        kind: kind.into(),
        at,
        length,
        words: None,
        previous,
        previous_words: None,
    };
    assert_eq!(
        data.revisions,
        [
            revision("b", "body", 180, Some(6), Some(4)),
            revision("a", "body", 200, Some(2), Some(5)),
            revision("a", "body", 250, Some(1), Some(2)),
            revision("a", "body", 250, Some(3), Some(1)),
            revision("a", "title", 300, None, None),
        ]
    );
    assert_eq!(
        store.list_activity(1_000).unwrap(),
        ActivityData {
            notes: Vec::new(),
            revisions: Vec::new()
        }
    );
}

#[test]
fn lists_the_activity_of_the_notes_asked_for() {
    let (_dir, mut store) = temp_store();
    for id in ["a", "b"] {
        store.put_note(&note(id, id, 500), &[]).unwrap();
    }
    store
        .put_revision(&version("r1", "a", 50, &[1, 2]))
        .unwrap();
    store
        .put_revision(&version("r2", "a", 200, &[1, 2, 3, 4, 5]))
        .unwrap();
    store
        .put_revision(&event("r3", "a", "title", 300, Some("A")))
        .unwrap();
    store
        .put_revision(&event("r4", "a", "pinned", 300, Some("1")))
        .unwrap();
    store
        .put_revision(&RevisionRecord {
            value: Some(BASELINE.into()),
            ..version("r5", "a", 310, &[1])
        })
        .unwrap();
    store.put_revision(&version("r6", "b", 250, &[1])).unwrap();
    let revision = |note_id: &str, kind: &str, at, length, previous| ActivityRevision {
        note_id: note_id.into(),
        kind: kind.into(),
        at,
        length,
        words: None,
        previous,
        previous_words: None,
    };
    let mut found = store
        .list_note_activity(&["a".into(), "zz".into()], 100)
        .unwrap();
    found.sort_by_key(|r| r.at);
    assert_eq!(
        found,
        [
            revision("a", "body", 200, Some(5), Some(2)),
            revision("a", "title", 300, None, None),
        ]
    );
    assert!(store.list_note_activity(&[], 0).unwrap().is_empty());
    assert_eq!(store.list_note_activity(&["b".into()], 0).unwrap().len(), 1);
}

#[test]
fn rebuilding_the_search_index_restores_search() {
    let (_dir, mut store) = temp_store();
    store.put_note(&note("a", "Relay plan", 10), &[]).unwrap();
    store.put_note(&note("b", "Launch day", 20), &[]).unwrap();
    let found = |store: &Store, t: &str| store.search_notes(&words(&[t]), 10).unwrap().len();
    assert_eq!((found(&store, "relay"), found(&store, "launch")), (1, 1));

    store
        .conn
        .execute_batch("INSERT INTO notes_fts (notes_fts) VALUES ('delete-all')")
        .unwrap();
    assert_eq!((found(&store, "relay"), found(&store, "launch")), (0, 0));

    assert_eq!(store.rebuild_search_index(|| false).unwrap(), 2);
    assert_eq!((found(&store, "relay"), found(&store, "launch")), (1, 1));
    store
        .conn
        .execute_batch("INSERT INTO notes_fts (notes_fts) VALUES ('integrity-check')")
        .unwrap();
    assert_eq!(store.rebuild_search_index(|| false).unwrap(), 2);
    assert_eq!(found(&store, "relay"), 1);
}

#[test]
fn rebuilding_an_empty_or_only_purged_library_keeps_all_index_rows() {
    let (_dir, mut store) = temp_store();
    assert_eq!(store.rebuild_search_index(|| false).unwrap(), 0);
    store.put_note(&note("gone", "Gone", 10), &[]).unwrap();
    store
        .trash_and_purge("gone", 20, "0000000000020-0000-test")
        .unwrap();
    assert_eq!(store.rebuild_search_index(|| false).unwrap(), 0);
    let indexed: i64 = store
        .conn
        .query_row("SELECT count(*) FROM notes_fts", [], |row| row.get(0))
        .unwrap();
    assert_eq!(indexed, 1);
    check_search_index(&store.conn);
}

#[test]
fn a_stopped_rebuild_rolls_back_and_leaves_the_index_as_it_was() {
    let (_dir, mut store) = temp_store();
    for i in 0..200 {
        let id = format!("n{i}");
        store.put_note(&note(&id, "Relay", i + 1), &[]).unwrap();
    }
    let found = |store: &Store, t: &str| store.search_notes(&words(&[t]), 500).unwrap().len();
    assert_eq!(found(&store, "relay"), 200);
    store
        .conn
        .execute_batch("INSERT INTO notes_fts (notes_fts) VALUES ('delete-all')")
        .unwrap();
    assert_eq!(found(&store, "relay"), 0);

    let mut asked = 0;
    let stopped = store.rebuild_search_index(move || {
        asked += 1;
        asked > 3
    });
    assert!(
        matches!(stopped, Err(StorageError::RebuildStopped)),
        "{stopped:?}"
    );
    assert!(store.conn.is_autocommit(), "no transaction left open");
    assert_eq!(found(&store, "relay"), 0);
    assert!(store.integrity_ok().unwrap());

    store.put_note(&note("later", "Later", 500), &[]).unwrap();
    assert_eq!(found(&store, "later"), 1);
    assert_eq!(store.rebuild_search_index(|| false).unwrap(), 201);
    assert_eq!(found(&store, "relay"), 200);
}

fn agent_write(write_id: &str, kind: &str, at: i64) -> AgentWriteRow {
    AgentWriteRow {
        write_id: write_id.into(),
        kind: kind.into(),
        name: if kind == "aiEdit" { "" } else { "Claude Code" }.into(),
        at,
        created: false,
    }
}

fn listed_writes(store: &Store) -> Vec<(String, String, bool)> {
    store
        .list_agent_writes(100)
        .unwrap()
        .into_iter()
        .map(|w| (w.note_id, w.write_id, w.seen))
        .collect()
}

#[test]
fn replaces_a_notes_agent_writes_with_each_write_that_carries_them_keeping_seen() {
    let (_dir, mut store) = temp_store();
    let first = [agent_write("AAAAAAAAAAA", "mcp", 5)];
    store
        .put_note_with_writes(&note("a", "A", 10), &[], Some(&first))
        .unwrap();
    store
        .mark_agent_writes_seen("a", &["AAAAAAAAAAA".into(), "unknown0000".into()])
        .unwrap();
    // A write without rows leaves them alone.
    store
        .put_note(&based_on(1, note("a", "A", 11)), &[])
        .unwrap();
    let next = [
        agent_write("BBBBBBBBBBB", "aiEdit", 7),
        agent_write("AAAAAAAAAAA", "mcp", 5),
        agent_write("CCCCCCCCCCC", "http", 6),
    ];
    store
        .put_note_with_writes(&based_on(2, note("a", "A", 12)), &[], Some(&next))
        .unwrap();
    assert_eq!(
        listed_writes(&store),
        [
            ("a".into(), "BBBBBBBBBBB".into(), true),
            ("a".into(), "CCCCCCCCCCC".into(), false),
            ("a".into(), "AAAAAAAAAAA".into(), true),
        ]
    );
    let [newest, ..] = &store.list_agent_writes(1).unwrap()[..] else {
        panic!("no rows");
    };
    assert_eq!((newest.kind.as_str(), newest.name.as_str()), ("aiEdit", ""));
    // A stale write changes no rows either.
    let refused = store.put_note_with_writes(&based_on(0, note("a", "A", 13)), &[], Some(&[]));
    assert!(matches!(refused, Err(StorageError::BodyStale)));
    assert_eq!(listed_writes(&store).len(), 3);
    store
        .put_note_with_writes(&based_on(3, note("a", "A", 14)), &[], Some(&[]))
        .unwrap();
    assert_eq!(listed_writes(&store), []);
}

#[test]
fn recovery_requires_a_creation_record_and_an_exact_marker_in_the_granted_book() {
    let (_dir, mut store) = temp_store();
    let mut b = book("b", "Reading", "1");
    b.ai_access = true;
    store.put_book(&b).unwrap();
    let marker = "<!-- devot-capture abc -->";
    let mut n = note("n", "Article", 10);
    n.book_id = Some("b".into());
    n.body_md = marker.into();
    store.put_note(&n, &[]).unwrap();
    assert!(!store.matches_capture("n", "b", marker).unwrap());
    let mut w = agent_write("AAAAAAAAAAA", "mcp", 10);
    w.name = "Grok Bot".into();
    w.created = true;
    store
        .put_note_with_writes(&based_on(1, n), &[], Some(&[w]))
        .unwrap();
    assert!(store.matches_capture("n", "b", marker).unwrap());
    assert!(
        !store
            .matches_capture("n", "b", "<!-- devot-capture xyz -->")
            .unwrap()
    );
    assert!(!store.matches_capture("n", "other", marker).unwrap());
}

#[test]
fn lists_unseen_agent_writes_older_than_the_newest_limit() {
    let (_dir, mut store) = temp_store();
    store.put_note(&note("a", "A", 10), &[]).unwrap();
    let rows = [
        agent_write("AAAAAAAAAAA", "mcp", 1),
        agent_write("BBBBBBBBBBB", "mcp", 2),
        agent_write("CCCCCCCCCCC", "mcp", 3),
        agent_write("DDDDDDDDDDD", "mcp", 4),
    ];
    store
        .put_note_with_writes(&based_on(1, note("a", "A", 11)), &[], Some(&rows))
        .unwrap();
    // The oldest is seen, then one unseen; the two newest are seen.
    store
        .mark_agent_writes_seen(
            "a",
            &[
                "AAAAAAAAAAA".into(),
                "CCCCCCCCCCC".into(),
                "DDDDDDDDDDD".into(),
            ],
        )
        .unwrap();
    let listed: Vec<(String, bool)> = store
        .list_agent_writes(2)
        .unwrap()
        .into_iter()
        .map(|w| (w.write_id, w.seen))
        .collect();
    assert_eq!(
        listed,
        [
            ("DDDDDDDDDDD".into(), true),
            ("CCCCCCCCCCC".into(), true),
            ("BBBBBBBBBBB".into(), false),
        ]
    );
}

#[test]
fn names_every_authored_note_past_the_rows_the_list_keeps() {
    let (_dir, mut store) = temp_store();
    let rows = [agent_write("AAAAAAAAAAA", "mcp", 1)];
    store
        .put_note_with_writes(&note("a", "A", 10), &[], Some(&rows))
        .unwrap();
    let newer = [agent_write("BBBBBBBBBBB", "mcp", 2)];
    store
        .put_note_with_writes(&note("b", "B", 10), &[], Some(&newer))
        .unwrap();
    store
        .mark_agent_writes_seen("a", &["AAAAAAAAAAA".into()])
        .unwrap();
    store
        .mark_agent_writes_seen("b", &["BBBBBBBBBBB".into()])
        .unwrap();
    // The list keeps the newest row only; the older note is authored all the same.
    assert_eq!(store.list_agent_writes(1).unwrap().len(), 1);
    let mut authored = store.authored_notes().unwrap();
    authored.sort();
    assert_eq!(authored, ["a".to_string(), "b".to_string()]);
    store
        .put_note(&in_trash(based_on(1, note("b", "B", 11)), 11), &[])
        .unwrap();
    assert_eq!(store.authored_notes().unwrap(), ["a".to_string()]);
}

#[test]
fn lists_agent_writes_of_live_notes_and_purging_deletes_them() {
    let (_dir, mut store) = temp_store();
    let rows = [agent_write("AAAAAAAAAAA", "mcp", 5)];
    store
        .put_note_with_writes(&note("a", "A", 10), &[], Some(&rows))
        .unwrap();
    store
        .put_note_with_writes(&note("b", "B", 10), &[], Some(&rows))
        .unwrap();
    store
        .put_note(&in_trash(based_on(1, note("b", "B", 11)), 11), &[])
        .unwrap();
    assert_eq!(
        listed_writes(&store),
        [("a".into(), "AAAAAAAAAAA".into(), false)]
    );
    store
        .trash_and_purge("b", 20, "0000000000020-0000-test")
        .unwrap();
    store
        .trash_and_purge("a", 20, "0000000000020-0000-test")
        .unwrap();
    let left: i64 = store
        .conn
        .query_row("SELECT count(*) FROM agent_writes", [], |row| row.get(0))
        .unwrap();
    assert_eq!(left, 0);
}

/// A note deleted for good leaves no readable copy of its text in the file's free pages, which
/// every later backup would copy.
#[test]
fn a_purged_note_leaves_no_text_in_the_file() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("devot.sqlite");
    let secret = "Qxjzvwkpfyb ".repeat(400);
    {
        let mut store = Store::open(&path).unwrap();
        let mut gone = note("a", "Gone", 10);
        gone.body_md = secret.clone();
        gone.ydoc = secret.clone().into_bytes();
        store.put_note(&gone, &[]).unwrap();
        store
            .put_revision(&version("r1", "a", 11, secret.as_bytes()))
            .unwrap();
        store.put_note(&note("b", "Kept", 10), &[]).unwrap();
        assert_eq!(
            store
                .search_notes(&words(&["qxjzvwkpfyb"]), 10)
                .unwrap()
                .len(),
            1
        );
        store
            .trash_and_purge("a", 30, "0000000000000030-0000-a")
            .unwrap();
        let secure: i64 = store
            .conn
            .query_row(
                "SELECT v FROM notes_fts_config WHERE k = 'secure-delete'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(
            secure, 0,
            "only a purge takes text out of the index's pages"
        );
        assert!(
            store
                .search_notes(&words(&["qxjzvwkpfyb"]), 10)
                .unwrap()
                .is_empty()
        );
        store
            .conn
            .execute_batch(
                "CREATE VIRTUAL TABLE temp.purge_vocab USING fts5vocab(main, notes_fts, 'row')",
            )
            .unwrap();
        for trigram in b"qxjzvwkpfyb".windows(3) {
            let count: i64 = store
                .conn
                .query_row(
                    "SELECT count(*) FROM purge_vocab WHERE term = ?1",
                    [std::str::from_utf8(trigram).unwrap()],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(count, 0, "the purged trigram is still in the vocabulary");
        }
    }
    let bytes = std::fs::read(&path).unwrap();
    let found = bytes
        .windows(b"Qxjzvwkpfyb".len())
        .any(|w| w == b"Qxjzvwkpfyb");
    assert!(!found, "the purged text is still in the file");
    // The search index keeps a note's text as trigrams, most of them stored whole.
    let left: Vec<&[u8]> = b"qxjzvwkpfyb"
        .windows(3)
        .filter(|trigram| bytes.windows(3).any(|w| w == *trigram))
        .collect();
    assert!(
        left.is_empty(),
        "the search index keeps {} trigrams",
        left.len()
    );
}

#[test]
fn batch_purge_rolls_back_on_live_notes_and_database_errors() {
    let (_dir, mut store) = temp_store();
    store
        .put_note(&in_trash(note("a", "Orchard", 10), 20), &[])
        .unwrap();
    store.put_note(&note("b", "Snapshot", 10), &[]).unwrap();
    assert!(matches!(
        store.purge_notes(&["a".into(), "b".into()], 30, "0000000000000030-0000-a"),
        Err(StorageError::Refused("E_NOTE_NOT_TRASHED"))
    ));
    assert_eq!(store.list_trash().unwrap().len(), 1);
    let body: String = store
        .conn
        .query_row("SELECT body_md FROM notes WHERE id = 'a'", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(body, "# Orchard\n");
    store
        .put_note(&in_trash(based_on(1, note("b", "Snapshot", 21)), 22), &[])
        .unwrap();
    store.conn.execute_batch("CREATE TRIGGER refuse_purge BEFORE UPDATE OF purged_at ON notes WHEN new.id = 'b' BEGIN SELECT RAISE(ABORT, 'E_TEST_PURGE'); END").unwrap();
    assert!(
        store
            .purge_notes(&["a".into(), "b".into()], 30, "0000000000000030-0000-a")
            .is_err()
    );
    assert_eq!(store.list_trash().unwrap().len(), 2);
    store
        .conn
        .execute_batch("DROP TRIGGER refuse_purge")
        .unwrap();
    store
        .purge_notes(
            &["missing".into(), "a".into(), "a".into(), "b".into()],
            30,
            "0000000000000030-0000-a",
        )
        .unwrap();
    assert!(store.list_trash().unwrap().is_empty());
    store
        .purge_notes(&[], 31, "0000000000000031-0000-a")
        .unwrap();
}

#[test]
fn purging_a_cleared_note_after_another_sync_compaction_removes_old_postings() {
    let (dir, mut store) = temp_store();
    let secret = "qxjzvwkpfyb";
    let mut draft = note("draft", "", 10);
    draft.body_md = secret.repeat(400);
    store.put_note(&draft, &[]).unwrap();
    store
        .put_note(&note("other", "Temporary", 10), &[])
        .unwrap();
    store.catch_up_search_index(None).unwrap();
    store
        .conn
        .execute("UPDATE notes SET body_md = '' WHERE id = 'draft'", [])
        .unwrap();
    store
        .sync_purge("other", 20, "0000000000000020-0000-remote")
        .unwrap();
    store.catch_up_search_index(None).unwrap();
    store
        .purge_note("draft", 30, "0000000000000030-0000-test")
        .unwrap();
    store
        .conn
        .execute_batch(
            "CREATE VIRTUAL TABLE temp.purge_vocab USING fts5vocab(main, notes_fts, 'row')",
        )
        .unwrap();
    for trigram in secret.as_bytes().windows(3) {
        let count: i64 = store
            .conn
            .query_row(
                "SELECT count(*) FROM purge_vocab WHERE term = ?1",
                [std::str::from_utf8(trigram).unwrap()],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 0);
    }
    drop(store);
    let bytes = std::fs::read(dir.path().join("devot.sqlite")).unwrap();
    for trigram in secret.as_bytes().windows(3) {
        assert!(!bytes.windows(3).any(|w| w == trigram));
    }
}

#[test]
fn synced_purges_compact_together_and_recover_after_reopen() {
    for reopen in [false, true] {
        let (dir, mut store) = temp_store();
        let secret = "qxjzvwkpfyb";
        for id in ["a", "b"] {
            let mut row = note(id, "Gone", 10);
            row.body_md = secret.repeat(400);
            store.put_note(&row, &[]).unwrap();
        }
        store.put_note(&note("kept", "Orchard", 10), &[]).unwrap();
        store.catch_up_search_index(None).unwrap();
        for id in ["a", "b"] {
            store
                .sync_purge_deferred(id, 30, "0000000000000030-0000-remote")
                .unwrap();
        }
        assert_eq!(
            store
                .sync_state()
                .unwrap()
                .iter()
                .find_map(
                    |(key, value)| (key == "searchCompactionPending").then_some(value.as_str())
                ),
            Some("1")
        );
        if reopen {
            drop(store);
            store = Store::open(&dir.path().join("devot.sqlite")).unwrap();
        } else {
            store.conn.execute_batch("CREATE TRIGGER refuse_compaction BEFORE DELETE ON sync_state WHEN old.key = 'searchCompactionPending' BEGIN SELECT RAISE(ABORT, 'E_TEST_COMPACT'); END").unwrap();
            assert!(store.compact_sync_purges().is_err());
            assert!(
                store
                    .sync_state()
                    .unwrap()
                    .iter()
                    .any(|(key, _)| key == "searchCompactionPending")
            );
            store
                .conn
                .execute_batch("DROP TRIGGER refuse_compaction")
                .unwrap();
            store.compact_sync_purges().unwrap();
        }
        assert!(
            !store
                .sync_state()
                .unwrap()
                .iter()
                .any(|(key, _)| key == "searchCompactionPending")
        );
        store.compact_sync_purges().unwrap();
        store
            .conn
            .execute_batch(
                "CREATE VIRTUAL TABLE temp.purge_vocab USING fts5vocab(main, notes_fts, 'row')",
            )
            .unwrap();
        let matches: i64 = store
            .conn
            .query_row(
                "SELECT count(*) FROM notes_fts WHERE notes_fts MATCH ?1",
                [secret],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(matches, 0);
        for trigram in secret.as_bytes().windows(3) {
            let count: i64 = store
                .conn
                .query_row(
                    "SELECT count(*) FROM purge_vocab WHERE term = ?1",
                    [std::str::from_utf8(trigram).unwrap()],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(count, 0);
        }
        assert_eq!(
            store.search_notes(&words(&["orchard"]), 10).unwrap().len(),
            1
        );
        drop(store);
        let bytes = std::fs::read(dir.path().join("devot.sqlite")).unwrap();
        for trigram in secret.as_bytes().windows(3) {
            assert!(!bytes.windows(3).any(|w| w == trigram));
        }
    }
}

#[test]
fn batch_purge_removes_deleted_versions_and_trigrams_from_the_file() {
    let (dir, mut store) = temp_store();
    let secret = "qxjzvwkpfyb";
    for id in ["a", "b"] {
        let mut gone = note(id, "Gone", 10);
        gone.body_md = secret.repeat(400);
        gone.ydoc = secret.repeat(400).into_bytes();
        store.put_note(&gone, &[]).unwrap();
    }
    store.put_note(&note("kept", "Orchard", 10), &[]).unwrap();
    assert_eq!(store.search_notes(&words(&[secret]), 10).unwrap().len(), 2);
    store
        .conn
        .execute("UPDATE notes SET body_md = 'snapshot' WHERE id = 'a'", [])
        .unwrap();
    assert_eq!(store.search_notes(&words(&[secret]), 10).unwrap().len(), 1);
    store
        .conn
        .execute(
            "UPDATE notes SET deleted_at = 20 WHERE id IN ('a', 'b')",
            [],
        )
        .unwrap();
    store
        .purge_notes(&["a".into(), "b".into()], 30, "0000000000000030-0000-a")
        .unwrap();
    assert!(
        store
            .search_notes(&words(&[secret]), 10)
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        store.search_notes(&words(&["orchard"]), 10).unwrap().len(),
        1
    );
    store
        .conn
        .execute_batch(
            "CREATE VIRTUAL TABLE temp.purge_vocab USING fts5vocab(main, notes_fts, 'row')",
        )
        .unwrap();
    for trigram in secret.as_bytes().windows(3) {
        let count: i64 = store
            .conn
            .query_row(
                "SELECT count(*) FROM purge_vocab WHERE term = ?1",
                [std::str::from_utf8(trigram).unwrap()],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 0);
    }
    let secure: i64 = store
        .conn
        .query_row(
            "SELECT v FROM notes_fts_config WHERE k = 'secure-delete'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(secure, 0);
    drop(store);
    let bytes = std::fs::read(dir.path().join("devot.sqlite")).unwrap();
    for trigram in secret.as_bytes().windows(3) {
        assert!(!bytes.windows(3).any(|window| window == trigram));
    }
}

#[test]
fn migration_24_leaves_old_versions_without_a_word_count() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("devot.sqlite");
    {
        let conn = Connection::open(&path).unwrap();
        for (index, sql) in MIGRATIONS.iter().take(23).enumerate() {
            conn.execute_batch(sql).unwrap();
            conn.pragma_update(None, "user_version", index as u32 + 1)
                .unwrap();
        }
        conn.execute(
            "INSERT INTO notes (id, title, title_hlc, body_md, ydoc, created_at, updated_at)
             VALUES ('a', 'A', 'h', 'x', x'00', 1, 1)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO revisions (id, note_id, kind, at, ydoc, length, value)
             VALUES ('r1', 'a', 'body', 10, x'01', 40, NULL)",
            [],
        )
        .unwrap();
    }
    let mut store = Store::open(&path).unwrap();
    assert_eq!(store.schema_version().unwrap(), SCHEMA_VERSION);
    assert_eq!(store.get_revision("r1").unwrap().unwrap().words, None);

    store
        .put_revision(&RevisionRecord {
            words: Some(9),
            ..version("r2", "a", 20, &[1, 2, 3])
        })
        .unwrap();
    assert_eq!(store.get_revision("r2").unwrap().unwrap().words, Some(9));

    let revisions = store.list_activity(0).unwrap().revisions;
    let old = revisions.iter().find(|r| r.at == 10).unwrap();
    assert_eq!(
        (old.words, old.previous, old.previous_words),
        (None, None, None)
    );
    let after = revisions.iter().find(|r| r.at == 20).unwrap();
    assert_eq!(after.words, Some(9));
    assert_eq!(after.previous, Some(40));
    assert_eq!(after.previous_words, None);
}

#[test]
fn a_revision_written_again_keeps_its_new_word_count() {
    let (_dir, mut store) = temp_store();
    store.put_note(&note("a", "A", 1), &[]).unwrap();
    let first = RevisionRecord {
        words: Some(1),
        ..version("r1", "a", 10, &[1])
    };
    store.put_revision(&first).unwrap();
    store
        .put_revision(&RevisionRecord {
            words: Some(5),
            ..first.clone()
        })
        .unwrap();
    let revisions = store.list_note_activity(&["a".to_string()], 0).unwrap();
    assert_eq!(revisions.len(), 1);
    assert_eq!(revisions[0].words, Some(5));
}

#[test]
fn notebooks_tags_and_saved_searches_keep_the_earlier_creation_time() {
    let (_dir, mut store) = temp_store();
    let hlc = "0000000000000010-0000-a";
    let tag = |created_at: i64| TagRecord {
        id: "t".into(),
        name: "idea".into(),
        name_hlc: hlc.into(),
        created_at,
        updated_at: created_at,
        deleted_at: None,
        deleted_hlc: None,
        color: None,
        color_hlc: String::new(),
    };
    for created_at in [900, 100, 500] {
        let mut b = book("b1", "Templates", hlc);
        b.created_at = created_at;
        store.put_book(&b).unwrap();
        store.put_tag(&tag(created_at)).unwrap();
        let mut s = saved_search("s1", "Open", hlc);
        s.created_at = created_at;
        store.put_saved_search(&s).unwrap();
    }
    assert_eq!(store.list_books().unwrap()[0].created_at, 100);
    assert_eq!(store.list_tags().unwrap()[0].created_at, 100);
    assert_eq!(store.list_saved_searches().unwrap()[0].created_at, 100);
}

fn saved_search(id: &str, name: &str, name_hlc: &str) -> SavedSearchRecord {
    SavedSearchRecord {
        id: id.into(),
        name: name.into(),
        name_hlc: name_hlc.into(),
        query: "is:active".into(),
        query_hlc: name_hlc.into(),
        sort_key: "a0".into(),
        sort_key_hlc: name_hlc.into(),
        created_at: 1,
        updated_at: 1,
        deleted_at: None,
        deleted_hlc: None,
    }
}

#[test]
fn stores_saved_searches_in_key_order_and_merges_them_per_field() {
    let (_dir, mut store) = temp_store();
    let mut second = saved_search("s2", "Reading", "0000000000000010-0000-a");
    second.sort_key = "a1".into();
    store.put_saved_search(&second).unwrap();
    store
        .put_saved_search(&saved_search("s1", "Open work", "0000000000000010-0000-a"))
        .unwrap();
    let names: Vec<String> = store
        .list_saved_searches()
        .unwrap()
        .into_iter()
        .map(|s| s.name)
        .collect();
    assert_eq!(names, ["Open work", "Reading"], "by sort key, then ID");

    let mut renamed = saved_search("s1", "Work", "0000000000000030-0000-b");
    renamed.query = "stale".into();
    renamed.query_hlc = "0000000000000005-0000-b".into();
    store.put_saved_search(&renamed).unwrap();
    let kept = &store.list_saved_searches().unwrap()[0];
    assert_eq!(kept.name, "Work", "the newer name wins");
    assert_eq!(kept.query, "is:active", "the older query loses");
    assert_eq!(kept.query_hlc, "0000000000000010-0000-a");

    let mut moved = saved_search("s1", "Old", "0000000000000001-0000-a");
    moved.sort_key = "a2".into();
    moved.sort_key_hlc = "0000000000000030-0000-b".into();
    store.put_saved_search(&moved).unwrap();
    let kept = &store.list_saved_searches().unwrap()[1];
    assert_eq!(kept.name, "Work");
    assert_eq!(kept.sort_key, "a2", "equal clocks take the greater key");

    let mut deleted = saved_search("s1", "Work", "0000000000000030-0000-b");
    deleted.deleted_at = Some(9);
    deleted.deleted_hlc = Some("0000000000000040-0000-b".into());
    store.put_saved_search(&deleted).unwrap();
    assert_eq!(store.list_saved_searches().unwrap().len(), 1);
    let entry: String = store
        .conn
        .query_row("SELECT kind FROM sync_records WHERE id = 's1'", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(entry, "search", "every write marks the record for sync");
}

#[test]
fn renaming_a_tag_writes_it_and_its_saved_searches_together() {
    let (_dir, mut store) = temp_store();
    let hlc = "0000000000000010-0000-a";
    let newer = "0000000000000020-0000-a";
    let tag = |name: &str, name_hlc: &str| TagRecord {
        id: "t1".into(),
        name: name.into(),
        name_hlc: name_hlc.into(),
        created_at: 1,
        updated_at: 1,
        deleted_at: None,
        deleted_hlc: None,
        color: None,
        color_hlc: String::new(),
    };
    store.put_tag(&tag("work", hlc)).unwrap();
    store
        .put_saved_search(&saved_search("s1", "Work", hlc))
        .unwrap();
    let mut rewritten = saved_search("s1", "Work", hlc);
    rewritten.query = "tag:office".into();
    rewritten.query_hlc = newer.into();
    store
        .rename_tag(&tag("office", newer), &[rewritten.clone()])
        .unwrap();
    assert_eq!(store.list_tags().unwrap()[0].name, "office");
    assert_eq!(store.list_saved_searches().unwrap()[0].query, "tag:office");

    let mut broken = rewritten.clone();
    broken.id = "s2".into();
    broken.sort_key = "a1".into();
    broken.query = "tag:later".into();
    let mut clash = tag("later", "0000000000000030-0000-a");
    clash.id = "t1".into();
    // A refused search write takes the tag write back with it.
    store.conn.execute_batch("CREATE TRIGGER fail_search BEFORE INSERT ON saved_searches WHEN NEW.id = 's2' BEGIN SELECT RAISE(ABORT, 'refused'); END;").unwrap();
    assert!(store.rename_tag(&clash, &[broken]).is_err());
    assert_eq!(
        store.list_tags().unwrap()[0].name,
        "office",
        "the tag write was rolled back"
    );
    assert_eq!(store.list_saved_searches().unwrap().len(), 1);
}

#[test]
fn the_saved_searches_migration_keeps_the_sync_state_and_records() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("devot.sqlite");
    {
        let conn = Connection::open(&path).unwrap();
        for (index, sql) in MIGRATIONS.iter().take(24).enumerate() {
            conn.execute_batch(sql).unwrap();
            conn.pragma_update(None, "user_version", index as u32 + 1)
                .unwrap();
        }
        conn.execute(
            "INSERT INTO sync_state (key, value) VALUES ('since', '60'), ('epoch', 'e1')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO sync_records (id, kind, version, fingerprint, synced)
             VALUES ('t1', 'tag', 3, 'f', 1)",
            [],
        )
        .unwrap();
    }
    let store = Store::open(&path).unwrap();
    assert_eq!(store.schema_version().unwrap(), SCHEMA_VERSION);
    assert_eq!(
        store.sync_state().unwrap(),
        vec![
            ("epoch".to_string(), "e1".to_string()),
            ("hasSynced".to_string(), "1".to_string()),
            ("since".to_string(), "60".to_string())
        ]
    );
    let entry = store.sync_read(&["t1".to_string()]).unwrap().remove(0);
    assert_eq!(
        entry.entry.map(|e| (e.kind, e.version)),
        Some(("tag".into(), 3))
    );
    assert!(store.sync_pending("", 10).unwrap().is_empty());
}

/// A library at schema v25 (the release before change tags), with its sync state as the relay left it.
fn library_at_v25(since: Option<&str>, version: i64) -> (tempfile::TempDir, std::path::PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("devot.sqlite");
    let conn = Connection::open(&path).unwrap();
    for (index, sql) in MIGRATIONS.iter().take(25).enumerate() {
        conn.execute_batch(sql).unwrap();
        conn.pragma_update(None, "user_version", index as u32 + 1)
            .unwrap();
    }
    conn.execute(
        "INSERT INTO sync_state (key, value) VALUES ('epoch', 'e1'), ('lastSync', '1730000000000')",
        [],
    )
    .unwrap();
    if let Some(since) = since {
        conn.execute(
            "INSERT INTO sync_state (key, value) VALUES ('since', ?1)",
            [since],
        )
        .unwrap();
    }
    conn.execute(
        "INSERT INTO sync_records (id, kind, version, fingerprint, body_hlc, body_fp, edits, synced)
         VALUES ('0192a6f0-0000-7000-8000-000000000001', 'note', ?1, 'f', 'h', 'b', 3, 3)",
        [version],
    )
    .unwrap();
    (dir, path)
}

#[test]
fn the_change_tag_migration_keeps_every_entry_and_its_cursor() {
    let (_dir, path) = library_at_v25(Some("60"), 7);
    let mut store = Store::open(&path).unwrap();
    assert_eq!(store.schema_version().unwrap(), SCHEMA_VERSION);
    let id = "0192a6f0-0000-7000-8000-000000000001".to_string();
    let entry = store
        .sync_read(std::slice::from_ref(&id))
        .unwrap()
        .remove(0)
        .entry
        .unwrap();
    assert_eq!(
        (
            entry.version,
            entry.tag.as_str(),
            entry.fingerprint.as_str()
        ),
        (7, "", "f")
    );
    assert!(
        store.sync_pending("", 10).unwrap().is_empty(),
        "nothing uploads again"
    );
    let state: std::collections::BTreeMap<_, _> = store.sync_state().unwrap().into_iter().collect();
    assert_eq!(state.get("since").map(String::as_str), Some("60"));
    assert_eq!(state.get("epoch").map(String::as_str), Some("e1"));
    assert_eq!(state.get("hasSynced").map(String::as_str), Some("1"));
    store
        .sync_put(&SyncEntry {
            tag: "c2VydmVy".into(),
            ..entry
        })
        .unwrap();
    let again = store.sync_read(&[id]).unwrap().remove(0).entry.unwrap();
    assert_eq!(again.tag, "c2VydmVy");
    store.sync_reset().unwrap();
    let reset = store
        .sync_read(&["0192a6f0-0000-7000-8000-000000000001".to_string()])
        .unwrap()
        .remove(0)
        .entry
        .unwrap();
    assert_eq!((reset.version, reset.tag.as_str()), (0, ""));
}

#[test]
fn the_change_tag_migration_counts_only_a_library_that_got_past_the_start_as_synced() {
    for since in [None, Some("0"), Some(""), Some("007x")] {
        let (_dir, path) = library_at_v25(since, 0);
        let store = Store::open(&path).unwrap();
        let state = store.sync_state().unwrap();
        assert!(
            !state.iter().any(|(key, _)| key == "hasSynced"),
            "{since:?} has not synced"
        );
    }
}

#[test]
fn a_library_that_pushed_but_never_pulled_counts_as_synced() {
    let (_dir, path) = library_at_v25(None, 7);
    let state = Store::open(&path).unwrap().sync_state().unwrap();
    assert!(
        state
            .iter()
            .any(|(key, value)| key == "hasSynced" && value == "1")
    );
}

#[test]
fn counts_the_owner_s_notes_without_purged_or_untouched_first_launch_ones() {
    let (_dir, mut store) = temp_store();
    assert_eq!(store.own_note_count().unwrap(), 0);
    for id in [
        "00000000-0000-7000-8000-000000000011",
        "00000000-0000-7000-8000-000000000012",
        "00000000-0000-7000-8000-000000000000",
    ] {
        store.put_note(&note(id, "First launch", 1), &[]).unwrap();
    }
    assert_eq!(store.own_note_count().unwrap(), 0, "as seeded");
    let mut rewritten = note("00000000-0000-7000-8000-000000000011", "Rewritten", 10);
    rewritten.body_version = 1;
    store.put_note(&rewritten, &[]).unwrap();
    assert_eq!(
        store.own_note_count().unwrap(),
        1,
        "a first-launch note changed since it was seeded is the owner's"
    );
    for id in ["a", "b", "c"] {
        store.put_note(&note(id, "Mine", 10), &[]).unwrap();
    }
    let mut trashed = note("d", "Trashed", 10);
    trashed.deleted_at = Some(15);
    trashed.deleted_hlc = Some("0000000000015-0000-test".into());
    store.put_note(&trashed, &[]).unwrap();
    store
        .trash_and_purge("c", 20, "0000000000000020-0000-test")
        .unwrap();
    assert_eq!(
        store.own_note_count().unwrap(),
        4,
        "a, b, the trashed d and the rewritten first-launch note"
    );
}

fn search_stale(store: &Store) -> i64 {
    store
        .conn
        .query_row("SELECT count(*) FROM search_stale", [], |row| row.get(0))
        .unwrap()
}

fn index_blocks(conn: &Connection) -> Vec<(i64, Vec<u8>)> {
    let mut statement = conn
        .prepare("SELECT id, block FROM notes_fts_data ORDER BY id")
        .unwrap();
    statement
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .map(|row| row.unwrap())
        .collect()
}

fn check_search_index(conn: &Connection) {
    conn.execute_batch("INSERT INTO notes_fts (notes_fts) VALUES ('integrity-check')")
        .unwrap();
}

#[test]
fn a_save_leaves_the_search_index_alone_until_it_catches_up() {
    let (_dir, mut store) = temp_store();
    let mut plan = note("plan", "Launch plan", 1);
    plan.body_md = "The relay goes first.".into();
    store.put_note(&plan, &[]).unwrap();
    let found = |store: &Store, t: &str| store.search_notes(&words(&[t]), 10).unwrap().len();
    assert_eq!(found(&store, "relay"), 1);
    let indexed = index_blocks(&store.conn);

    let mut edited = based_on(1, plan.clone());
    edited.body_md = "Snapshot first.".into();
    store.put_note(&edited, &[]).unwrap();
    let mut renamed = based_on(2, edited.clone());
    renamed.title = "Launch day".into();
    renamed.title_hlc = "0000000000002-0000-test".into();
    store.put_note(&renamed, &[]).unwrap();
    assert_eq!(index_blocks(&store.conn), indexed, "no save tokenizes");
    assert_eq!(search_stale(&store), 1);

    assert_eq!(
        [
            found(&store, "snapshot"),
            found(&store, "relay"),
            found(&store, "day"),
            found(&store, "plan")
        ],
        [1, 0, 1, 0]
    );
    assert_eq!(search_stale(&store), 0);
    check_search_index(&store.conn);
}

#[test]
fn only_a_search_that_reads_the_index_catches_it_up() {
    let (_dir, mut store) = temp_store();
    let mut plan = note("plan", "Launch plan", 1);
    plan.body_md = "The relay goes first.".into();
    store.put_note(&plan, &[]).unwrap();
    let mut pinned = words(&["re"]);
    pinned.pinned = Some(false);
    assert_eq!(store.search_notes(&pinned, 10).unwrap().len(), 1);
    assert_eq!(
        search_stale(&store),
        1,
        "a filter or text under three characters scans"
    );

    let mut without = words(&["orbit"]);
    without.text[0].negate = true;
    assert_eq!(store.search_notes(&without, 10).unwrap().len(), 1);
    assert_eq!(search_stale(&store), 0, "a negated word reads the index");
}

#[test]
fn catching_up_on_a_budget_indexes_at_least_one_note_and_says_whether_more_are_left() {
    let (_dir, mut store) = temp_store();
    for id in ["a", "b", "c"] {
        store.put_note(&note(id, "Relay", 1), &[]).unwrap();
    }
    assert_eq!(search_stale(&store), 3);
    assert!(store.catch_up_search_index(Some(Duration::ZERO)).unwrap());
    assert_eq!(search_stale(&store), 2);
    assert!(!store.catch_up_search_index(None).unwrap());
    assert_eq!(search_stale(&store), 0);
    assert!(!store.catch_up_search_index(Some(Duration::ZERO)).unwrap());
    check_search_index(&store.conn);
}

#[test]
fn rebuilding_the_search_index_settles_the_notes_waiting_for_it() {
    let (_dir, mut store) = temp_store();
    store.put_note(&note("a", "Relay plan", 10), &[]).unwrap();
    store.put_note(&note("b", "Launch day", 20), &[]).unwrap();
    assert_eq!(search_stale(&store), 2);
    assert_eq!(store.rebuild_search_index(|| false).unwrap(), 2);
    assert_eq!(search_stale(&store), 0);
    check_search_index(&store.conn);
    let found = |store: &Store, t: &str| store.search_notes(&words(&[t]), 10).unwrap().len();
    assert_eq!((found(&store, "relay"), found(&store, "launch")), (1, 1));
}

/// The index of a note that changed since it was indexed holds the earlier text, which a purge
/// must take out of its pages as well.
#[test]
fn a_purge_takes_the_text_the_index_holds_out_of_the_file_after_later_edits() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("devot.sqlite");
    let indexed = "Qxjzvwkpfyb ".repeat(400);
    let edited = "Mbvtrqzhwkd ".repeat(400);
    {
        let mut store = Store::open(&path).unwrap();
        let mut gone = note("a", "Gone", 10);
        gone.body_md = indexed.clone();
        store.put_note(&gone, &[]).unwrap();
        store.put_note(&note("b", "Kept", 10), &[]).unwrap();
        assert_eq!(
            store
                .search_notes(&words(&["qxjzvwkpfyb"]), 10)
                .unwrap()
                .len(),
            1
        );
        let mut later = based_on(1, gone.clone());
        later.body_md = edited.clone();
        store.put_note(&later, &[]).unwrap();
        store
            .trash_and_purge("a", 30, "0000000000000030-0000-a")
            .unwrap();
        assert_eq!(search_stale(&store), 0);
        check_search_index(&store.conn);
        assert!(store.search_notes(&words(&["kept"]), 10).unwrap().len() == 1);
    }
    let bytes = std::fs::read(&path).unwrap();
    for word in [b"Qxjzvwkpfyb", b"Mbvtrqzhwkd"] {
        assert!(
            !bytes.windows(word.len()).any(|w| w == word),
            "the purged text is still in the file"
        );
        let lower = word.to_ascii_lowercase();
        let left: Vec<&[u8]> = lower
            .windows(3)
            .filter(|trigram| bytes.windows(3).any(|w| w == *trigram))
            .collect();
        assert!(
            left.is_empty(),
            "the search index keeps {} trigrams",
            left.len()
        );
    }
}

#[test]
fn purging_an_indexed_note_with_no_text_leaves_the_search_index_whole() {
    let (_dir, mut store) = temp_store();
    let mut empty = note("a", "", 10);
    empty.body_md = String::new();
    store.put_note(&empty, &[]).unwrap();
    store.put_note(&note("b", "Kept", 10), &[]).unwrap();
    assert!(!store.catch_up_search_index(None).unwrap());
    check_search_index(&store.conn);
    store
        .trash_and_purge("a", 30, "0000000000000030-0000-a")
        .unwrap();
    assert_eq!(search_stale(&store), 0);
    check_search_index(&store.conn);
    assert_eq!(store.search_notes(&words(&["kept"]), 10).unwrap().len(), 1);
}

/// A database as schema `version` left it, written by that version's triggers.
fn open_at_schema(path: &Path, version: usize) -> Connection {
    let conn = Connection::open(path).unwrap();
    super::search::register_fold(&conn).unwrap();
    conn.pragma_update(None, "journal_mode", "WAL").unwrap();
    for (index, sql) in MIGRATIONS.iter().take(version).enumerate() {
        conn.execute_batch(sql).unwrap();
        conn.pragma_update(None, "user_version", index as u32 + 1)
            .unwrap();
    }
    conn
}

const BEFORE_CATCH_UP: usize = 28;

#[test]
fn contentless_migration_reindexes_v31_notes_and_stale_rows() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("devot.sqlite");
    {
        let conn = open_at_schema(&path, 31);
        conn.execute_batch(
            "INSERT INTO notes (id, title, title_hlc, body_md, ydoc, created_at, updated_at)
             VALUES ('old', 'Original', '', 'orchard', x'00', 1, 1),
                    ('edited', 'Edited', '', 'obsolete', x'00', 1, 1),
                    ('deleted', 'Deleted', '', 'vanished', x'00', 1, 1);
             INSERT INTO notes_fts (rowid, title, body_md) SELECT rowid, title, body_md FROM notes;
             DELETE FROM search_stale;
             UPDATE notes SET body_md = 'snapshot' WHERE id = 'edited';
             DELETE FROM notes WHERE id = 'deleted';",
        )
        .unwrap();
    }
    let store = Store::open(&path).unwrap();
    assert_eq!(search_stale(&store), 0);
    for (term, id) in [
        ("orchard", Some("old")),
        ("snapshot", Some("edited")),
        ("obsolete", None),
        ("vanished", None),
    ] {
        let found = store.search_notes(&words(&[term]), 10).unwrap();
        assert_eq!(found.first().map(|n| n.id.as_str()), id);
        assert_eq!(found.len(), usize::from(id.is_some()));
    }
    check_search_index(&store.conn);
}

#[test]
fn the_catch_up_migration_keeps_the_index_of_an_existing_library() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("devot.sqlite");
    let indexed = {
        let conn = open_at_schema(&path, BEFORE_CATCH_UP);
        for (id, title) in [("a", "Relay plan"), ("b", "Launch day")] {
            conn.execute(
                "INSERT INTO notes (id, title, title_hlc, body_md, ydoc, created_at, updated_at)
                 VALUES (?1, ?2, '0000000000001-0000-test', ?2 || ' body', x'00', 1, 1)",
                [id, title],
            )
            .unwrap();
        }
        conn.execute(
            "UPDATE notes SET body_md = 'Snapshot first' WHERE id = 'a'",
            [],
        )
        .unwrap();
        let indexed = index_blocks(&conn);
        conn.execute_batch(MIGRATIONS[BEFORE_CATCH_UP]).unwrap();
        assert_eq!(index_blocks(&conn), indexed, "v29 re-indexes nothing");
        conn.execute_batch(MIGRATIONS[BEFORE_CATCH_UP]).unwrap();
        assert_eq!(index_blocks(&conn), indexed, "v29 is idempotent");
        indexed
    };
    let store = Store::open(&path).unwrap();
    assert_eq!(store.schema_version().unwrap(), SCHEMA_VERSION);
    assert!(!indexed.is_empty());
    assert_eq!(search_stale(&store), 0);
    check_search_index(&store.conn);
    let found = |store: &Store, t: &str| store.search_notes(&words(&[t]), 10).unwrap().len();
    assert_eq!(
        [
            found(&store, "snapshot"),
            found(&store, "relay"),
            found(&store, "launch")
        ],
        [1, 1, 1]
    );

    drop(store);
    let store = Store::open(&path).unwrap();
    assert_eq!(store.schema_version().unwrap(), SCHEMA_VERSION);
    check_search_index(&store.conn);
}

/// Deterministic edits for comparing two databases.
struct Edits(u64);

impl Edits {
    fn next(&mut self, below: usize) -> usize {
        self.0 = self
            .0
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        ((self.0 >> 33) as usize) % below
    }

    fn text(&mut self, vocabulary: &[&str], words: usize) -> String {
        (0..words)
            .map(|_| vocabulary[self.next(vocabulary.len())])
            .collect::<Vec<_>>()
            .join(" ")
    }
}

/// The index caught up later holds what an index written on every save holds: the same notes
/// match every query, in the same order, with bit-identical bm25 scores.
#[test]
fn the_index_caught_up_later_ranks_exactly_as_one_written_on_every_save() {
    let vocabulary = [
        "relay",
        "launch",
        "kiwi",
        "orbit",
        "Snapshot",
        "garden",
        "\u{7b14}\u{8bb0}\u{672c}",
        "\u{641c}\u{7d22}\u{5f15}",
        "caf\u{e9}",
        "Stra\u{df}e",
        "plan",
        "planet",
        "plank",
    ];
    let dir = tempfile::tempdir().unwrap();
    let before = open_at_schema(&dir.path().join("before.sqlite"), BEFORE_CATCH_UP);
    // Today's search reads the text in images too, which schema v30 brought (none here).
    before
        .execute_batch(
            "CREATE VIRTUAL TABLE note_image_text USING fts5(text, version UNINDEXED, tokenize = 'trigram')",
        )
        .unwrap();
    let store = Store::open(&dir.path().join("after.sqlite")).unwrap();
    let both = |sql: &str, values: &[&dyn rusqlite::ToSql]| {
        before.execute(sql, values).unwrap();
        store.conn.execute(sql, values).unwrap();
    };
    let ranks = |conn: &Connection, fts: &str| -> Vec<(i64, f64)> {
        let mut statement = conn
            .prepare(
                "SELECT rowid, bm25(notes_fts) FROM notes_fts WHERE notes_fts MATCH ?1
                 ORDER BY rowid",
            )
            .unwrap();
        statement
            .query_map([fts], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .map(|row| row.unwrap())
            .collect()
    };
    let found_before = |query: &NoteQuery| -> Vec<String> {
        let (sql, values) = search_sql(query, 1000);
        let mut statement = before.prepare(&sql).unwrap();
        statement
            .query_map(rusqlite::params_from_iter(values.iter()), |row| row.get(0))
            .unwrap()
            .map(|row| row.unwrap())
            .collect()
    };
    let queries: Vec<NoteQuery> = vocabulary
        .iter()
        .flat_map(|word| {
            let mut title = words(&[word]);
            title.text[0].field = TextField::Title;
            let mut not = words(&[word, "plan"]);
            not.text[0].negate = true;
            [words(&[word]), words(&[word, "relay"]), title, not]
        })
        .collect();
    let mut edits = Edits(7);
    let mut notes = 0;
    let mut matched = 0;
    for step in 0..600 {
        let id = format!("n{}", edits.next(notes.max(1)));
        match edits.next(20) {
            0..=1 => {
                notes += 1;
                let title = edits.text(&vocabulary, 2);
                let body = edits.text(&vocabulary, 40);
                both(
                    "INSERT INTO notes (id, title, title_hlc, body_md, ydoc, created_at, updated_at)
                     VALUES (?1, ?2, '0000000000001-0000-test', ?3, x'00', 1, ?4)",
                    &[&format!("n{}", notes - 1), &title, &body, &step],
                );
            }
            2..=11 => {
                let length = 5 + edits.next(60);
                let body = edits.text(&vocabulary, length);
                both(
                    "UPDATE notes SET body_md = ?2, updated_at = ?3 WHERE id = ?1",
                    &[&id, &body, &step],
                );
            }
            12..=14 => {
                let length = 1 + edits.next(3);
                let title = edits.text(&vocabulary, length);
                both("UPDATE notes SET title = ?2 WHERE id = ?1", &[&id, &title]);
            }
            15..=16 => both(
                "UPDATE notes SET deleted_at = CASE WHEN deleted_at IS NULL THEN ?2 END
                 WHERE id = ?1",
                &[&id, &step],
            ),
            17 => both("DELETE FROM notes WHERE id = ?1", &[&id]),
            _ => {}
        }
        if step % 37 == 0 {
            store.catch_up_search_index(Some(Duration::ZERO)).unwrap();
        }
        if step % 100 == 99 {
            for query in &queries {
                let after: Vec<String> = store
                    .search_notes(query, 1000)
                    .unwrap()
                    .into_iter()
                    .map(|n| n.id)
                    .collect();
                assert_eq!(after, found_before(query), "step {step}: {query:?}");
                matched += after.len();
                for t in &query.text {
                    let fts = t.field.fts(&t.value);
                    assert_eq!(ranks(&store.conn, &fts), ranks(&before, &fts), "{fts}");
                }
            }
            check_search_index(&store.conn);
        }
    }
    assert!(
        notes > 20 && matched > 1000,
        "{notes} notes, {matched} matches"
    );
}

fn wal_len(path: &std::path::Path) -> u64 {
    std::fs::metadata(path.with_extension("sqlite-wal")).map_or(0, |meta| meta.len())
}

fn big_note(version: u32) -> NoteRecord {
    let mut record = note("big", "Big", 10 + i64::from(version));
    record.body_md = format!("{version} {}", "word ".repeat(50_000));
    record.ydoc = vec![version as u8; 250_000];
    record.body_version = version.into();
    record
}

#[test]
fn the_wal_is_checkpointed_late_and_trimmed_after_a_reset() {
    let (_dir, store) = temp_store();
    let pragma = |name: &str| -> i64 {
        store
            .conn
            .pragma_query_value(None, name, |row| row.get(0))
            .unwrap()
    };
    assert_eq!(pragma("wal_autocheckpoint"), 4000);
    assert_eq!(pragma("journal_size_limit"), 64 * 1024 * 1024);
    assert_eq!(pragma("secure_delete"), 1, "secure_delete stays on");
}

#[test]
fn an_idle_checkpoint_moves_the_wal_into_the_database() {
    let (dir, mut store) = temp_store();
    let path = dir.path().join("devot.sqlite");
    store.put_note(&big_note(1), &[]).unwrap();
    assert!(wal_len(&path) > 0);

    let (log, checkpointed) = store.checkpoint_passive().unwrap();
    assert!(log > 0);
    assert_eq!(checkpointed, log, "every frame reached the database file");

    let db_len = std::fs::metadata(&path).unwrap().len();
    assert!(db_len >= 250_000, "the note's bytes are in the main file");
}

#[test]
#[ignore = "measurement; run with --ignored --nocapture"]
fn measure_wal_bytes_and_checkpoint_time() {
    for (label, pages) in [("default 1000", 1000), ("tuned 4000", 4000)] {
        let (dir, mut store) = temp_store();
        let path = dir.path().join("devot.sqlite");
        store
            .conn
            .pragma_update(None, "wal_autocheckpoint", pages)
            .unwrap();
        let (mut worst, mut total) = (Duration::ZERO, Duration::ZERO);
        let mut peak = 0;
        for version in 0..40 {
            let started = Instant::now();
            store.put_note(&big_note(version), &[]).unwrap();
            let took = started.elapsed();
            worst = worst.max(took);
            total += took;
            peak = peak.max(wal_len(&path));
        }
        let idle = Instant::now();
        store.checkpoint_passive().unwrap();
        println!(
            "{label}: 40 saves total {total:?}, worst {worst:?}, peak wal {peak} bytes, idle checkpoint {:?}",
            idle.elapsed()
        );
    }
}

#[test]
#[ignore = "measurement; run with --ignored --nocapture"]
fn measure_secure_delete_cost() {
    for (label, setting) in [("secure_delete ON", "ON"), ("secure_delete OFF", "OFF")] {
        let (dir, mut store) = temp_store();
        let path = dir.path().join("devot.sqlite");
        store
            .conn
            .pragma_update(None, "secure_delete", setting)
            .unwrap();
        store
            .conn
            .pragma_update(None, "wal_autocheckpoint", 1_000_000)
            .unwrap();
        let started = Instant::now();
        for version in 0..20 {
            store.put_note(&big_note(version), &[]).unwrap();
        }
        println!(
            "{label}: 20 saves {:?}, wal {} bytes",
            started.elapsed(),
            wal_len(&path)
        );
    }
}

fn meta_of(note: &NoteRecord) -> NoteMeta {
    NoteMeta {
        id: note.id.clone(),
        title: note.title.clone(),
        title_hlc: note.title_hlc.clone(),
        body_version: note.body_version,
        book_id: note.book_id.clone(),
        book_hlc: note.book_hlc.clone(),
        status: note.status.clone(),
        status_hlc: note.status_hlc.clone(),
        pinned: note.pinned,
        pinned_hlc: note.pinned_hlc.clone(),
        created_at: note.created_at,
        updated_at: note.updated_at,
        dates_hlc: note.dates_hlc.clone(),
        deleted_at: note.deleted_at,
        deleted_hlc: note.deleted_hlc.clone(),
    }
}

#[test]
fn writes_the_fields_alone_as_a_whole_write_merges_them() {
    let (_dir, mut store) = temp_store();
    let first = note("a", "A", 10);
    store
        .put_note_with_writes(
            &first,
            &["b".into()],
            Some(&[agent_write("AAAAAAAAAAA", "mcp", 5)]),
        )
        .unwrap();
    let edits = |store: &Store| -> i64 {
        store
            .conn
            .query_row("SELECT edits FROM sync_records WHERE id = 'a'", [], |row| {
                row.get(0)
            })
            .unwrap()
    };
    let synced = edits(&store);
    let renamed = NoteRecord {
        title: "Renamed".into(),
        title_hlc: "0000000000020-0000-test".into(),
        status: "active".into(),
        status_hlc: "0000000000020-0000-test".into(),
        ..based_on(1, note("a", "A", 20))
    };
    store.put_note_meta(&meta_of(&renamed), None).unwrap();
    let stored = store.get_note("a", false).unwrap().unwrap();
    assert_eq!(
        (
            stored.title.as_str(),
            stored.status.as_str(),
            stored.updated_at
        ),
        ("Renamed", "active", 20)
    );
    // The body, its state, its links and its rows stay as stored; the version moves on.
    assert_eq!((stored.body_md, stored.ydoc), (first.body_md, first.ydoc));
    assert_eq!(stored.body_version, 2);
    assert_eq!(link_rows(&store), [("a".into(), "b".into())]);
    assert_eq!(listed_writes(&store).len(), 1);
    assert_eq!(edits(&store), synced + 1);

    // An older stamp loses each field, as in a whole write; a later date still moves on.
    let older = NoteRecord {
        title: "Old".into(),
        title_hlc: "0000000000001-0000-test".into(),
        ..based_on(2, note("a", "A", 30))
    };
    store.put_note_meta(&meta_of(&older), Some(&[])).unwrap();
    let stored = store.get_note("a", false).unwrap().unwrap();
    assert_eq!(
        (
            stored.title.as_str(),
            stored.status.as_str(),
            stored.updated_at
        ),
        ("Renamed", "active", 30)
    );
    assert_eq!(listed_writes(&store), []);

    let stale = store.put_note_meta(&meta_of(&based_on(1, note("a", "A", 40))), None);
    assert!(matches!(stale, Err(StorageError::BodyStale)));
    let unknown = store.put_note_meta(&meta_of(&note("c", "C", 40)), None);
    assert!(matches!(
        unknown,
        Err(StorageError::Refused("E_NOTE_NOT_FOUND"))
    ));
    assert!(!store.has_note("c").unwrap());
    store
        .trash_and_purge("a", 50, "0000000000050-0000-test")
        .unwrap();
    let purged = store.put_note_meta(&meta_of(&based_on(3, note("a", "A", 60))), None);
    assert!(matches!(purged, Err(StorageError::Purged)));
}
