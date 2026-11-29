import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { listFiles } from '../../scripts/git-files'

// Rust writes every file outside its databases through one writer (src-tauri/src/atomic_file.rs):
// a new temp file of random name, never opened over an existing one. A file written by path
// elsewhere follows a link planted at that name. Only the log (logs.rs) appends to its own
// file in the app's private data folder. Tests may write as they like.

const WRITES = [
  /\bFile::create\(/,
  /\bFile::options\(\)/,
  /\bOpenOptions::new\(\)/,
  /\bfs::write\(/,
  /\bfs::copy\(/,
]

/** The files allowed to: the writer itself, and the log. */
const ALLOWED = new Set(['src-tauri/src/atomic_file.rs', 'src-tauri/src/logs.rs'])

const withoutTests = (text: string) => text.split(/#\[cfg\(test\)\]\s*mod tests \{/)[0]!

it('Rust writes files only through atomic_file', () => {
  const files = listFiles('.', 'src-tauri/src')
    .filter((f) => f.endsWith('.rs') && !ALLOWED.has(f))
    .filter((f) => !/(^|\/)tests(\.rs|\/)/.test(f))
  const offenders = files.flatMap((file) => {
    const code = withoutTests(readFileSync(file, 'utf8'))
    return WRITES.filter((write) => write.test(code)).map((write) => `${file} ${write.source}`)
  })
  expect(offenders).toEqual([])
})

const CHANGES_BY_PATH = [
  /\bfs::create_dir\(/,
  /\bfs::remove_file\(/,
  /\bfs::remove_dir(_all)?\(/,
  /\bfs::rename\(/,
  /\bfs::hard_link\(/,
  /\bunix::fs::symlink\(/,
]

/**
 * Writers of user-chosen folders (mirror, exports, PDFs, Save Image As, diagnostics). They
 * must change those only through atomic_file's folder handles: by path, a local process
 * could swap a folder for a link between a check and the change.
 */
const USER_FOLDER_WRITERS = [
  'src-tauri/src/commands/images.rs',
  'src-tauri/src/diagnostics.rs',
  'src-tauri/src/export.rs',
  'src-tauri/src/mirror/folder.rs',
  'src-tauri/src/mirror/mod.rs',
]

it('Rust changes the folders the user chose only through folder handles', () => {
  const offenders = USER_FOLDER_WRITERS.flatMap((file) => {
    const code = withoutTests(readFileSync(file, 'utf8'))
    return CHANGES_BY_PATH.filter((change) => change.test(code)).map(
      (change) => `${file} ${change.source}`,
    )
  })
  expect(offenders).toEqual([])
})

it('Rust makes system calls on files only in atomic_file', () => {
  const files = listFiles('.', 'src-tauri/src').filter(
    (f) => f.endsWith('.rs') && f !== 'src-tauri/src/atomic_file.rs',
  )
  const offenders = files.filter((file) => /\brustix::/.test(readFileSync(file, 'utf8')))
  expect(offenders).toEqual([])
})

it('finds a change by path where it would be one', () => {
  const code = 'fn prune(root: &Path) { let _ = std::fs::remove_dir(root.join("x")); }\n'
  expect(CHANGES_BY_PATH.some((change) => change.test(withoutTests(code)))).toBe(true)
  const made = 'fn make(p: &Path) { std::fs::create_dir_all(p).unwrap(); }\n'
  expect(CHANGES_BY_PATH.some((change) => change.test(made))).toBe(false)
})

it('finds a write by path where it would be one', () => {
  const code = 'fn save(p: &Path) { std::fs::write(p, b"x").unwrap(); }\n'
  expect(WRITES.some((write) => write.test(withoutTests(code)))).toBe(true)
  const tested =
    'fn ok() {}\n#[cfg(test)]\nmod tests {\n    fn t() { std::fs::write(p, b"x"); }\n}\n'
  expect(WRITES.some((write) => write.test(withoutTests(tested)))).toBe(false)
})

const SERIALISES_JSON = /\bserde_json::to_(vec|string)(_pretty)?\(/
const WRITES_IN_PLACE = /\bwrite_replacing\(/

/**
 * A JSON file written whole goes through SettingsFile (src-tauri/src/settings_file.rs), which keeps
 * a damaged copy before a change replaces it. Window frames are a cache, so a damaged copy is
 * worth nothing; a plugin's data refuses a damaged file instead of reading it as empty.
 */
const JSON_FILE_WRITERS = new Set([
  'src-tauri/src/settings_file.rs',
  'src-tauri/src/note_window.rs',
  'src-tauri/src/plugins/storage.rs',
])

const handRollsJsonFile = (code: string) => SERIALISES_JSON.test(code) && WRITES_IN_PLACE.test(code)

it('Rust writes JSON files whole only through SettingsFile', () => {
  const offenders = listFiles('.', 'src-tauri/src')
    .filter((f) => f.endsWith('.rs') && !JSON_FILE_WRITERS.has(f))
    .filter((f) => !/(^|\/)tests(\.rs|\/)|_tests\.rs$/.test(f))
    .filter((file) => handRollsJsonFile(withoutTests(readFileSync(file, 'utf8'))))
  expect(offenders).toEqual([])
})

it('Rust keeps damaged settings aside only in SettingsFile', () => {
  const offenders = listFiles('.', 'src-tauri/src')
    .filter((f) => f.endsWith('.rs'))
    .filter((f) => f !== 'src-tauri/src/atomic_file.rs' && f !== 'src-tauri/src/settings_file.rs')
    .filter((file) => /\bkeep_damaged\(/.test(withoutTests(readFileSync(file, 'utf8'))))
  expect(offenders).toEqual([])
})

it('finds a JSON file written by hand where it would be one', () => {
  const code =
    'fn set(&self) { let json = serde_json::to_vec_pretty(&v)?; atomic_file::write_replacing(&self.path, &json)?; }\n'
  expect(handRollsJsonFile(withoutTests(code))).toBe(true)
  expect(handRollsJsonFile('fn reply() { serde_json::to_vec(&v) }\n')).toBe(false)
})
