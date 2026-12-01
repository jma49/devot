import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { COMMANDS } from '../../src/renderer/src/commands/registry'

const rust = readFileSync('src-tauri/src/deep_link.rs', 'utf8')

/** deepLink.ts's list, read as text (it is UI code). */
const URL_COMMANDS = [
  ...(
    readFileSync('src/renderer/src/deepLink.ts', 'utf8').match(
      /export const URL_COMMANDS = \[([^\]]*)\]/,
    )?.[1] ?? ''
  ).matchAll(/'([^']+)'/g),
].map((m) => m[1] ?? '')

const rustConst = (name: string) => rust.match(new RegExp(`const ${name}: &str = "([^"]*)"`))?.[1]

function schemes(file: string): unknown {
  const config = JSON.parse(readFileSync(file, 'utf8')) as {
    plugins?: { 'deep-link'?: { desktop?: { schemes?: unknown } } }
  }
  return config.plugins?.['deep-link']?.desktop?.schemes
}

describe('the devot:// URL scheme', () => {
  it('lets URLs run the same commands in Rust and in the window', () => {
    const list = rust.match(/const URL_COMMANDS: &\[&str\] = &\[([^\]]*)\]/)?.[1] ?? ''
    const fromRust = [...list.matchAll(/"([^"]+)"/g)].map((m) => m[1])
    expect(fromRust).toHaveLength(11)
    expect(fromRust).toEqual([...URL_COMMANDS])
  })

  it('lets URLs run only registry commands that show something', () => {
    const ids = new Set<string>(COMMANDS.map((c) => c.id))
    expect(URL_COMMANDS.filter((id) => !ids.has(id))).toEqual([])
    const harmful =
      /new|create|trash\.|delete|purge|remove|import|export|copy|move|duplicate|restore|empty|clipboard|paste|cut|rename|tag|status|pin|format|insert|table/i
    expect(URL_COMMANDS.filter((id) => id !== 'view.trash' && harmful.test(id))).toEqual([])
  })

  it('follows opened URLs outside the plugin hook, where building a window would hang (#1220)', () => {
    const hook = rust.match(/on_open_url\(move \|event\| \{([\s\S]*?)\n {4}\}\);/)?.[1] ?? ''
    expect(hook).toContain('follow_later(&handle, urls)')
    expect(hook).not.toMatch(/\b(receive|deliver)\(/)
    const later = rust.match(/fn follow_later<R: Runtime>[\s\S]*?\n\}/)?.[0] ?? ''
    expect(later).toContain('tauri::async_runtime::spawn(')
    expect(later).toContain('.run_on_main_thread(')
  })

  it('registers devot:// for release builds and devot-dev:// for debug builds', () => {
    expect(rustConst('RELEASE_SCHEME')).toBe('devot')
    expect(rustConst('DEBUG_SCHEME')).toBe('devot-dev')
    expect(schemes('src-tauri/tauri.conf.json')).toEqual(['devot'])
    expect(schemes('src-tauri/tauri.debug.conf.json')).toEqual(['devot-dev'])
    const scripts = (
      JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> }
    ).scripts
    expect(scripts['build:debug']).toBe(
      'pnpm tauri build --debug --config src-tauri/tauri.debug.conf.json',
    )
  })
})
