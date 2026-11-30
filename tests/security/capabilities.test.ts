import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// build.rs declares the commands of every area in build_commands.rs; each needs an explicit
// `allow-<command>` grant.
const commandsFile = () => readFileSync('src-tauri/build_commands.rs', 'utf8')

function commandAreas(): Map<string, string[]> {
  const areas = new Map<string, string[]>()
  for (const [, name, list] of commandsFile().matchAll(
    /^const (\w+): &\[&str\] = &\[([^\]]*)\];/gm,
  )) {
    areas.set(
      name ?? '',
      [...(list ?? '').matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1] ?? ''),
    )
  }
  return areas
}

function declaredAreas(): string[] {
  const list = /^pub const AREAS: &\[&\[&str\]\] = &\[([^\]]*)\];/m.exec(commandsFile())?.[1] ?? ''
  return [...list.matchAll(/\b([A-Z_]+)\b/g)].map((m) => m[1] ?? '')
}

function declaredCommands(): string[] {
  const areas = commandAreas()
  return declaredAreas().flatMap((area) => areas.get(area) ?? [])
}

interface Capability {
  identifier: string
  platforms?: string[]
  windows: string[]
  permissions: (string | { identifier: string })[]
}

function allCapabilities(): Capability[] {
  const dir = 'src-tauri/capabilities'
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) as Capability)
}

const iosOnly = (c: Capability) => c.platforms?.length === 1 && c.platforms[0] === 'iOS'

// The Mac's windows: every capability but the iPhone's, which is checked on its own below.
function capabilities(): Capability[] {
  return allCapabilities().filter((c) => !iosOnly(c))
}

const permissionIds = (c: Capability) =>
  c.permissions.map((p) => (typeof p === 'string' ? p : p.identifier))

function grantedAppPermissions(): string[] {
  return [
    ...new Set(
      allCapabilities()
        .flatMap(permissionIds)
        .filter((p) => !p.includes(':')),
    ),
  ]
}

// The main capability covers `main` and the windows File > New Window opens (`main-*`), which are
// the same window kind; the lists below name it once, as `main`.
const MAIN_WINDOWS = ['main', 'main-*']

const windowsWith = (permission: string) =>
  capabilities()
    .filter((c) => permissionIds(c).includes(permission))
    .flatMap((c) => c.windows)
    .filter((w) => w !== 'main-*')
    .sort()

describe('Tauri command permissions', () => {
  it('gives every main window the same permissions, in one capability', () => {
    const mains = capabilities().filter((c) => c.windows.some((w) => MAIN_WINDOWS.includes(w)))
    expect(mains.map((c) => c.windows)).toEqual([MAIN_WINDOWS])
  })

  it('grants no core permission set, and the main windows only the core commands their page calls', () => {
    const sets = allCapabilities()
      .flatMap(permissionIds)
      .filter((p) => p.startsWith('core:') && !/:(allow|deny)-/.test(p))
    expect(sets).toEqual([])
    const main = capabilities().find((c) => c.identifier === 'main')!
    expect(
      permissionIds(main)
        .filter((p) => p.startsWith('core:'))
        .sort(),
    ).toEqual([
      // getVersion, for crash reports and the sync status.
      'core:app:allow-version',
      // listen and unlisten, also for one window (listenHere); never emit or emit-to, so a page
      // cannot send another window a Rust-only event such as a note relay.
      'core:event:allow-listen',
      'core:event:allow-unlisten',
      // Context menus (contextMenu.ts): built, updated in place and popped up; never the menu bar.
      'core:menu:allow-insert',
      'core:menu:allow-new',
      'core:menu:allow-popup',
      'core:menu:allow-remove',
      'core:menu:allow-set-checked',
      'core:menu:allow-set-text',
      // A closed context menu frees its items.
      'core:resources:allow-close',
      // The developer tools shortcut, in builds that have them.
      'core:webview:allow-internal-toggle-devtools',
      // The toolbar drags the window and double-clicking it zooms.
      'core:window:allow-internal-toggle-maximize',
      'core:window:allow-start-dragging',
    ])
  })

  it('lets only main windows open another one, and main and note windows tell the others the library changed', () => {
    expect(windowsWith('allow-main-window-new')).toEqual(['main'])
    expect(windowsWith('allow-main-windows-changed')).toEqual(['main', 'note-*'])
  })

  it('declares at least one app command', () => {
    expect(declaredCommands().length).toBeGreaterThan(0)
  })

  it('declares the commands of every area in build.rs, each once', () => {
    expect(readFileSync('src-tauri/build.rs', 'utf8')).toContain(
      '.commands(build_commands::AREAS.concat().leak())',
    )
    expect(declaredAreas().sort()).toEqual([...commandAreas().keys()].sort())
    const commands = declaredCommands()
    expect(commands.filter((c, i) => commands.indexOf(c) !== i)).toEqual([])
  })

  it('grants exactly the declared commands, nothing more', () => {
    const expected = declaredCommands()
      .map((c) => `allow-${c.replaceAll('_', '-')}`)
      .sort()
    expect(grantedAppPermissions().sort()).toEqual(expected)
  })

  it('lets only the Settings window read and clear usage events, and only the main window record them', () => {
    expect(windowsWith('allow-usage-list')).toEqual(['settings'])
    expect(windowsWith('allow-usage-clear')).toEqual(['settings'])
    expect(windowsWith('allow-usage-record')).toEqual(['main'])
  })

  it('lets only the Settings window install, turn on and off and remove plugins, and only the main window run their formats', () => {
    for (const command of [
      'allow-plugin-catalog',
      'allow-plugin-catalog-stage',
      'allow-plugin-install-pick',
      'allow-plugin-install-confirm',
      'allow-plugin-install-cancel',
      'allow-plugin-set-enabled',
      'allow-plugin-remove',
    ]) {
      expect(windowsWith(command)).toEqual(['settings'])
    }
    expect(windowsWith('allow-plugins-list')).toEqual(['main', 'settings'])
    expect(windowsWith('allow-plugin-offer-open')).toEqual(['main'])
    expect(windowsWith('allow-plugin-offer-take')).toEqual(['settings'])
    expect(windowsWith('allow-plugin-theme-choose')).toEqual(['settings'])
    expect(windowsWith('allow-plugin-import-pick')).toEqual(['main'])
    expect(windowsWith('allow-plugin-export-save')).toEqual(['main'])
  })

  it('lets only the main window reach the own data of a plugin, and only Settings change its settings', () => {
    for (const command of [
      'allow-plugin-storage-get',
      'allow-plugin-storage-set',
      'allow-plugin-storage-delete',
      'allow-plugin-storage-keys',
    ]) {
      expect(windowsWith(command)).toEqual(['main'])
    }
    expect(windowsWith('allow-plugin-settings-get')).toEqual(['main', 'settings'])
    expect(windowsWith('allow-plugin-settings-set')).toEqual(['settings'])
  })

  it('lets the windows read the editor settings, the main and Settings windows change them, and the Settings window nothing more', () => {
    expect(windowsWith('allow-editor-settings-get')).toEqual([
      'main',
      'note-*',
      'quick-capture',
      'settings',
    ])
    expect(windowsWith('allow-editor-settings-set')).toEqual(['main', 'settings'])
    const settings = capabilities().filter((c) => c.windows.includes('settings'))
    // It hears changes made in the main window (Cmd+= and Cmd+-) as events.
    expect(settings.flatMap(permissionIds).sort()).toEqual([
      // Settings > AI sets the endpoints and models, lists models, tries one, refreshes detected CLIs, and puts keys in; none comes back out.
      'allow-ai-access-picker-open',
      'allow-ai-cli-refresh',
      'allow-ai-key-clear',
      'allow-ai-key-set',
      'allow-ai-models',
      'allow-ai-settings-get',
      'allow-ai-settings-set',
      'allow-ai-try',
      // Settings > General > App Language.
      'allow-app-language-get',
      'allow-app-language-set',
      'allow-background-quit',
      'allow-background-state',
      'allow-cli-tool-install',
      'allow-cli-tool-status',
      'allow-cli-tool-uninstall',
      // Settings > Sync copies the recovery key as a secret.
      'allow-clipboard-write-secret',
      // Settings > Integrations copies the MCP client configs.
      'allow-clipboard-write-text',
      'allow-crash-reports-get',
      'allow-crash-reports-set',
      'allow-editor-settings-get',
      'allow-editor-settings-set',
      'allow-font-import',
      'allow-font-read',
      'allow-fonts-installed',
      'allow-fonts-list',
      'allow-grok-consent',
      'allow-grok-disconnect',
      'allow-grok-status',
      // Settings > Integrations turns the local HTTP API on and off and shows and replaces its token.
      'allow-http-api-get',
      'allow-http-api-set',
      'allow-http-api-token-reveal',
      'allow-http-api-token-rotate',
      'allow-keyboard-shortcuts-get',
      'allow-keyboard-shortcuts-set',
      // Settings > Licence adds a key (which never comes back out), shows its state, renews its
      // seat and removes it.
      'allow-licence-get',
      'allow-licence-refresh',
      'allow-licence-remove',
      'allow-licence-set',
      // Settings > Integrations offers the AI access picker, which lives in the main window.
      'allow-mcp-access-get',
      'allow-mcp-access-set',
      'allow-mirror-choose',
      'allow-mirror-confirm',
      'allow-mirror-get',
      'allow-mirror-set',
      // Settings > Licence opens the Buy page in the browser.
      'allow-open-external',
      // Settings > Plugins lists the official plugins, installs plugins after the user approves their permissions, turns them on
      // and off, removes them and changes their settings.
      'allow-plugin-catalog',
      'allow-plugin-catalog-stage',
      'allow-plugin-install-cancel',
      'allow-plugin-install-confirm',
      'allow-plugin-install-pick',
      'allow-plugin-offer-take',
      'allow-plugin-remove',
      'allow-plugin-set-enabled',
      'allow-plugin-settings-get',
      'allow-plugin-settings-set',
      'allow-plugin-theme-choose',
      'allow-plugin-themes',
      'allow-plugins-list',
      // Settings > Integrations says whether any notebook allows AI access.
      'allow-settings-ai-access-summary',
      'allow-settings-mcp-connect',
      'allow-settings-mcp-disconnect',
      'allow-settings-mcp-open-extension',
      'allow-settings-mcp-setup',
      'allow-settings-open-data-folder',
      'allow-settings-show-backups',
      'allow-symbol-png',
      // Settings > Sync sets the relay and turns sync on or off; the relay's secret goes in, once.
      // It offers the recovery key until it is saved, pairs and joins devices, lists and removes them, and shows the relay's storage.
      // It shows iCloud's state and what the vault holds there, starts or restores an iCloud vault,
      // moves one from a relay, uploads it again, looks for the Apple ID's vault and passes on the
      // owner's answer to joining it. It leaves an iCloud vault once its recovery key confirms it,
      // leaves a relay vault on this device alone, rotates a relay vault's key with the relay's secret,
      // and rotates an iCloud vault's key.
      'allow-sync-device-remove',
      'allow-sync-devices',
      'allow-sync-get',
      'allow-sync-icloud-join',
      'allow-sync-icloud-leave',
      'allow-sync-icloud-look',
      'allow-sync-icloud-rotate',
      'allow-sync-icloud-status',
      'allow-sync-icloud-storage',
      'allow-sync-icloud-upload-again',
      'allow-sync-icloud-use',
      'allow-sync-join-code',
      'allow-sync-join-recovery',
      'allow-sync-pairing-cancel',
      'allow-sync-pairing-check',
      'allow-sync-pairing-open',
      'allow-sync-recovery-key',
      'allow-sync-recovery-saved',
      'allow-sync-set',
      'allow-sync-usage',
      'allow-sync-vault-create',
      'allow-sync-vault-leave',
      'allow-sync-vault-rotate',
      'allow-system-accent',
      'allow-update-check',
      'allow-update-status',
      'allow-usage-clear',
      'allow-usage-list',
      'core:event:allow-listen',
      'core:event:allow-unlisten',
      // The toolbar drags the window, which has no title bar.
      'core:window:allow-start-dragging',
    ])
  })

  it('lets every window that edits read the licence, only the main and Settings windows add one, and only Settings remove it', () => {
    expect(windowsWith('allow-licence-get')).toEqual([
      'main',
      'note-*',
      'quick-capture',
      'settings',
    ])
    // Add Licence, in the windows that turn read-only once the trial is over.
    expect(windowsWith('allow-settings-open-licence')).toEqual(['main', 'note-*'])
    // The main window adds the key a devot://licence link brings, once the user agrees.
    expect(windowsWith('allow-licence-set')).toEqual(['main', 'settings'])
    expect(windowsWith('allow-licence-remove')).toEqual(['settings'])
    // Retry Activation is in Settings > Licence.
    expect(windowsWith('allow-licence-refresh')).toEqual(['settings'])
  })

  it('lets only the main window run sync, and only the Settings window set it up', () => {
    for (const run of [
      'allow-sync-connect',
      'allow-sync-pull',
      'allow-sync-push',
      'allow-sync-disconnect',
      'allow-sync-status-report',
      'allow-sync-pending',
      'allow-sync-read',
      'allow-sync-entry-put',
      'allow-sync-state-get',
      'allow-sync-state-put',
      'allow-sync-reset',
      'allow-sync-note-purge',
      'allow-sync-purges-compact',
    ]) {
      expect(windowsWith(run)).toEqual(['main'])
    }
    expect(windowsWith('allow-sync-get')).toEqual(['main', 'settings'])
    expect(windowsWith('allow-sync-set')).toEqual(['settings'])
    // The relay's storage: Settings shows it, and the main window's notice reads it; read-only.
    expect(windowsWith('allow-sync-usage')).toEqual(['main', 'settings'])
    expect(windowsWith('allow-sync-vault-create')).toEqual(['settings'])
    expect(windowsWith('allow-sync-vault-rotate')).toEqual(['settings'])
    expect(windowsWith('allow-sync-icloud-rotate')).toEqual(['settings'])
    expect(windowsWith('allow-sync-vault-leave')).toEqual(['settings'])
  })

  it('lets every window read the system accent colour', () => {
    expect(windowsWith('allow-system-accent')).toEqual([
      'main',
      'note-*',
      'quick-capture',
      'settings',
    ])
  })

  it('lets a note window edit its note, relay its changes and save before it closes, and nothing more', () => {
    const noteWindow = capabilities().filter((c) => c.windows.includes('note-*'))
    // No notebook or tag changes, imports, exports, backups, mirror or settings changes: those
    // stay in the main window. It reads the notebooks only to make a linked note in one, and
    // answers a restore started elsewhere once it has stopped its core.
    expect(noteWindow.flatMap(permissionIds).sort()).toEqual([
      'allow-agent-writes-seen',
      'allow-app-exit-cancel',
      'allow-app-exit-ready',
      'allow-backup-restore-ready',
      'allow-book-is-live',
      'allow-books-list',
      'allow-clipboard-read-text',
      'allow-clipboard-write-text',
      'allow-crash-reports-get',
      'allow-editor-menu-popup',
      'allow-editor-settings-get',
      'allow-file-put',
      'allow-font-read',
      'allow-github-snippet',
      'allow-image-copy',
      'allow-image-save',
      'allow-keyboard-shortcuts-get',
      'allow-licence-get',
      'allow-link-title',
      'allow-log-write',
      'allow-main-windows-changed',
      'allow-note-backlinks',
      'allow-note-drawings-get',
      'allow-note-get',
      'allow-note-link-graph',
      'allow-note-open',
      'allow-note-purge',
      'allow-note-put',
      'allow-note-put-meta',
      'allow-note-relay-send',
      'allow-note-tag-get',
      'allow-note-tag-put',
      'allow-note-window-close-cancel',
      'allow-note-window-close-ready',
      'allow-note-window-note',
      'allow-note-window-open',
      'allow-notes-bodies',
      'allow-notes-list',
      'allow-notes-search',
      'allow-notes-summaries',
      'allow-open-external',
      'allow-plugin-themes',
      'allow-revision-get',
      'allow-revision-put',
      'allow-revisions-delete',
      'allow-revisions-list',
      'allow-settings-open-licence',
      'allow-symbol-png',
      'allow-system-accent',
      'allow-tag-put',
      'allow-tags-list',
      'allow-text-look-up',
      'allow-text-speak',
      'core:event:allow-listen',
      'core:event:allow-unlisten',
      'core:window:allow-set-title',
    ])
    expect(windowsWith('allow-note-relay-send')).toEqual(['main', 'note-*'])
    expect(windowsWith('allow-note-window-open')).toEqual(['main', 'note-*'])
    expect(windowsWith('allow-note-window-note')).toEqual(['note-*'])
    // A window File > New Window opens closes through the same handshake.
    for (const command of ['close-ready', 'close-cancel']) {
      expect(windowsWith(`allow-note-window-${command}`)).toEqual(['main', 'note-*'])
    }
  })

  it('grants the main windows every command the secondary-window close handler invokes', () => {
    const session = readFileSync('src/renderer/src/coreSession.ts', 'utf8')
    const start = session.indexOf('if (primary) return\n    const closed')
    expect(start).toBeGreaterThan(-1)
    const end = session.indexOf('listenCloseAsked(closed)', start)
    expect(end).toBeGreaterThan(start)
    const handler = session.slice(start, end)
    const commands = [...handler.matchAll(/invoke\('([a-z_]+)'/g)].map((m) => m[1] ?? '')
    if (/answerAsked\(\s*'close'/.test(handler)) {
      const guards = readFileSync('src/renderer/src/saveGuards.ts', 'utf8')
      commands.push(...[...guards.matchAll(/^ {2}close: '([a-z_]+)'/gm)].map((m) => m[1] ?? ''))
    }
    expect(commands).toContain('note_window_close_ready')
    expect(commands).toContain('note_window_close_cancel')
    const granted = capabilities()
      .filter((c) => c.windows.includes('main-*'))
      .flatMap(permissionIds)
    const missing = commands.filter((c) => !granted.includes(`allow-${c.replaceAll('_', '-')}`))
    expect(missing).toEqual([])
  })

  it('grants a note window every command its page and its core can reach', () => {
    const invoked = (file: string) =>
      [...readFileSync(file, 'utf8').matchAll(/invoke(?:<[^>]*>)?\('([a-z_]+)'/g)].map(
        (m) => m[1] ?? '',
      )
    // Its core never changes notebooks or renames tags, keeps saved searches, applies a template, lists the
    // Trash, compacts the history, shows activity, lists agent writes, searches by meaning or seeds the
    // first-launch notes, nor keeps a plugin's drawing (no plugin runs there):
    // those start in the main window.
    const mainOnly = [
      'activity_list',
      'activity_notes_list',
      'agent_writes_authored',
      'agent_writes_list',
      'book_put',
      'books_put',
      'files_copy',
      'note_drawings_put',
      'notes_heads',
      'notes_purge',
      'notes_trash_list',
      'revisions_compact',
      'revisions_compactable',
      'revisions_last_compaction',
      'saved_search_put',
      'saved_searches_list',
      'semantic_search',
      'semantic_status',
      'tag_rename',
      'welcome_seed',
    ]
    const reached = [
      ...invoked('src/renderer/src/storage/tauri.ts').filter((c) => !mainOnly.includes(c)),
      ...invoked('src/renderer/src/noteWindow/NoteWindow.tsx'),
      ...invoked('src/renderer/src/noteRelay.ts'),
    ]
    const granted = capabilities()
      .filter((c) => c.windows.includes('note-*'))
      .flatMap(permissionIds)
    const missing = reached.filter((c) => !granted.includes(`allow-${c.replaceAll('_', '-')}`))
    expect(missing).toEqual([])
  })

  it('lets only main windows purge Trash as a batch', () => {
    expect(windowsWith('allow-notes-purge')).toEqual(['main'])
  })

  it('lets the quick capture window take a capture link, hand over its note and close, and nothing more', () => {
    const quickCapture = capabilities().filter((c) => c.windows.includes('quick-capture'))
    // No notes, no files (an imported font only by its ID): the main window's core saves the note.
    expect(quickCapture.flatMap(permissionIds).sort()).toEqual([
      'allow-editor-settings-get',
      'allow-font-read',
      'allow-licence-get',
      'allow-plugin-themes',
      'allow-quick-capture-close',
      'allow-quick-capture-prefill-take',
      'allow-quick-capture-save',
      'allow-symbol-png',
      'allow-system-accent',
      'core:event:allow-listen',
      'core:event:allow-unlisten',
    ])
    expect(windowsWith('allow-quick-capture-done')).toEqual(['main'])
    expect(windowsWith('allow-quick-capture-claim')).toEqual(['main'])
    expect(windowsWith('allow-quick-capture-prefill-take')).toEqual(['quick-capture'])
  })

  it('lets only Settings see or replace the HTTP API token, and only the main window answer its calls', () => {
    for (const command of ['get', 'set', 'token-reveal', 'token-rotate']) {
      expect(windowsWith(`allow-http-api-${command}`)).toEqual(['settings'])
    }
    expect(windowsWith('allow-http-api-done')).toEqual(['main'])
    expect(windowsWith('allow-http-api-listening')).toEqual(['main'])
    expect(windowsWith('allow-background-idle-answer')).toEqual(['main'])
  })

  it('grants no window a global shortcut command: Rust alone registers the shortcut', () => {
    expect(
      capabilities()
        .flatMap(permissionIds)
        .filter((p) => p.startsWith('global-shortcut:')),
    ).toEqual([])
  })

  it('lets only the main window generate, the main and Settings windows read the settings, and only the Settings window set providers and keys', () => {
    expect(windowsWith('allow-ai-generate')).toEqual(['main'])
    expect(windowsWith('allow-ai-stream')).toEqual(['main'])
    expect(windowsWith('allow-ai-stream-cancel')).toEqual(['main'])
    expect(windowsWith('allow-ai-settings-get')).toEqual(['main', 'settings'])
    for (const command of [
      'settings-set',
      'key-set',
      'key-clear',
      'cli-refresh',
      'models',
      'try',
    ]) {
      expect(windowsWith(`allow-ai-${command}`)).toEqual(['settings'])
    }
  })

  it('lets only the Settings window import and list fonts, and every window that draws text in the chosen fonts load one', () => {
    for (const command of ['font-import', 'fonts-list', 'fonts-installed']) {
      expect(windowsWith(`allow-${command}`)).toEqual(['settings'])
    }
    expect(windowsWith('allow-font-read')).toEqual(['main', 'note-*', 'quick-capture', 'settings'])
  })

  it('lets both windows check for updates, and only the main window download and restart', () => {
    for (const command of ['status', 'check']) {
      expect(windowsWith(`allow-update-${command}`)).toEqual(['main', 'settings'])
    }
    for (const command of ['download', 'restart']) {
      expect(windowsWith(`allow-update-${command}`)).toEqual(['main'])
    }
  })

  it('lets only the main window take the links other apps opened, and answer the devot command', () => {
    expect(windowsWith('allow-deep-link-take')).toEqual(['main'])
    expect(windowsWith('allow-cli-append-claim')).toEqual(['main'])
    expect(windowsWith('allow-cli-append-done')).toEqual(['main'])
    expect(windowsWith('allow-cli-append-take')).toEqual(['main'])
  })

  it('grants no window a deep-link or single-instance plugin command', () => {
    const plugin = capabilities()
      .flatMap(permissionIds)
      .filter((p) => p.startsWith('deep-link:') || p.startsWith('single-instance:'))
    expect(plugin).toEqual([])
  })

  it('lets only the Settings window open the data folder, ask for the Backups dialog and change MCP clients', () => {
    for (const command of [
      'open-data-folder',
      'show-backups',
      'mcp-setup',
      'mcp-connect',
      'mcp-disconnect',
      'mcp-open-extension',
    ]) {
      expect(windowsWith(`allow-settings-${command}`)).toEqual(['settings'])
    }
    for (const permission of [
      'allow-mcp-access-get',
      'allow-mcp-access-set',
      'allow-background-state',
      'allow-background-quit',
    ]) {
      expect(windowsWith(permission)).toEqual(['settings'])
    }
  })

  it('lets only the Settings window change the keyboard shortcuts, and only the main window set the menu keys', () => {
    expect(windowsWith('allow-keyboard-shortcuts-get')).toEqual(['main', 'note-*', 'settings'])
    expect(windowsWith('allow-keyboard-shortcuts-set')).toEqual(['settings'])
    expect(windowsWith('allow-command-menu-set')).toEqual(['main'])
  })

  it("lets both windows see and change the Markdown mirror's setting, and only the main window run it", () => {
    for (const command of ['get', 'set', 'choose', 'confirm']) {
      expect(windowsWith(`allow-mirror-${command}`)).toEqual(['main', 'settings'])
    }
    for (const command of ['open', 'check', 'apply', 'bodies', 'files', 'hashes']) {
      expect(windowsWith(`allow-mirror-${command}`)).toEqual(['main'])
    }
  })

  it('lets only the Settings window install the devot command', () => {
    for (const command of ['status', 'install', 'uninstall']) {
      expect(windowsWith(`allow-cli-tool-${command}`)).toEqual(['settings'])
    }
  })

  it('gives the hidden window of devot export its own commands and nothing else', () => {
    const window = capabilities().filter((c) => c.windows.includes('cli-export'))
    expect(window.flatMap(permissionIds).sort()).toEqual([
      'allow-cli-export-fail',
      'allow-cli-export-finish',
      'allow-cli-export-source',
    ])
    for (const command of ['source', 'finish', 'fail']) {
      expect(windowsWith(`allow-cli-export-${command}`)).toEqual(['cli-export'])
    }
  })

  it('lets only the main window export, print and copy a note as HTML', () => {
    for (const command of [
      'export-begin',
      'export-attach',
      'export-write',
      'export-finish',
      'export-pdf',
      'note-print',
      'clipboard-write-html',
    ]) {
      expect(windowsWith(`allow-${command}`)).toEqual(['main'])
    }
  })
})

/**
 * StoreKit's purchases (docs/adr/0014): only an App Store build on an iPhone sells anything; the
 * iPhone's share sheet, which offers the Mac License Key; and the native screens' bridge
 * (docs/specs/iphone-screens.md), which only the iPhone has.
 */
const SCREENS = ['allow-screens-post', 'allow-screens-take']
const PHONE_ONLY = [
  'allow-store-products',
  'allow-store-purchase',
  'allow-store-restore',
  'allow-store-mac-key',
  'allow-phone-share',
  'allow-store-refund',
  ...SCREENS,
]

describe('the iPhone capability', () => {
  const phone = allCapabilities().filter(iosOnly)
  const settings = allCapabilities().find((c) => c.identifier === 'settings')!

  it('is one capability, for the main window on iOS only', () => {
    expect(phone.map((c) => [c.identifier, c.platforms, c.windows])).toEqual([
      ['phone', ['iOS'], ['main']],
    ])
  })

  it("lets only the iPhone's page answer the native screens, in their own area", () => {
    expect(permissionIds(phone[0]!)).toEqual(expect.arrayContaining(SCREENS))
    expect(capabilities().filter((c) => SCREENS.some((p) => permissionIds(c).includes(p)))).toEqual(
      [],
    )
    expect(commandAreas().get('SCREENS')).toEqual(['screens_post', 'screens_take'])
  })

  it('grants only what the Settings window already has, the App Store purchases, the share sheet and the screens', () => {
    const allowed = new Set([...permissionIds(settings), ...PHONE_ONLY])
    expect(permissionIds(phone[0]!).filter((p) => !allowed.has(p))).toEqual([])
    expect(permissionIds(settings).filter((p) => PHONE_ONLY.includes(p))).toEqual([])
  })

  it('leaves out what touches the Mac, plugins or the local HTTP API', () => {
    const desktop = permissionIds(phone[0]!).filter((p) =>
      /cli-tool|plugin-|data-folder|mirror-|http-api|main-window|update-|start-dragging/.test(p),
    )
    expect(desktop).toEqual([])
  })

  it("shares the Mac License Key through the iPhone's share sheet", () => {
    expect(permissionIds(phone[0]!)).toContain('allow-phone-share')
    expect(capabilities().filter((c) => permissionIds(c).includes('allow-phone-share'))).toEqual([])
  })

  it('imports a font through the Files picker, as Settings does on the Mac', () => {
    expect(permissionIds(phone[0]!)).toEqual(
      expect.arrayContaining(['allow-font-import', 'allow-fonts-list', 'allow-font-read']),
    )
  })
})
