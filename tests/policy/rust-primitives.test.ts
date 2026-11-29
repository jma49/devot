import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { listFiles } from '../../scripts/git-files'

const rustSources = () =>
  listFiles('.', 'src-tauri/src').filter(
    (file) => file.endsWith('.rs') && !file.startsWith('src-tauri/src/native/'),
  )

const offenders = (pattern: RegExp, allowed: readonly string[]) =>
  rustSources()
    .filter((file) => !allowed.includes(file))
    .filter((file) => pattern.test(readFileSync(file, 'utf8')))

it('hex-encodes bytes in the Rust shell only through hash.rs', () => {
  expect(offenders(/format!\("\{\w+:02x\}"\)/, ['src-tauri/src/hash.rs'])).toEqual([])
})

it('checks log and error codes in the Rust shell only through logs.rs', () => {
  expect(
    offenders(/starts_with\("E_"\)[\s\S]{0,80}\.contains\(&code\.len\(\)\)/, [
      'src-tauri/src/logs.rs',
    ]),
  ).toEqual([])
})

it('takes a poisoned lock back through locks::lock', () => {
  expect(offenders(/\.lock\(\)\s*\.unwrap_or_else\(\|\w+\| \w+\.into_inner\(\)\)/, [])).toEqual([])
})

it('spells the key names a shortcut may use only in keyboard_shortcuts.rs', () => {
  expect(offenders(/"PageDown",/, ['src-tauri/src/keyboard_shortcuts.rs'])).toEqual([])
})

const allRust = () => listFiles('.', 'src-tauri').filter((file) => file.endsWith('.rs'))

it('converts civil dates in Rust only in src-tauri/src/time.rs', () => {
  const found = allRust()
    .filter((file) => file !== 'src-tauri/src/time.rs')
    .filter((file) => /\b719_?468\b/.test(readFileSync(file, 'utf8')))
  expect(found).toEqual([])
})

it('compares secrets in Rust through subtle, never a hand-rolled XOR fold', () => {
  const found = allRust().filter((file) => /\.fold\(\s*0[^;]*?\^/.test(readFileSync(file, 'utf8')))
  expect(found).toEqual([])
})
