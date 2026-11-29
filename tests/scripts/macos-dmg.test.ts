import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tempDir } from '../support/temp-dirs'

const SCRIPT = 'scripts/release/macos-dmg.sh'

// Stands in for hdiutil (the real one is slow and mounts volumes; macos-sign.build.test.ts makes a real image): `detach` fails with "Resource busy" for its first `busy` calls (and every call with -force when `busy` is "all").
function fakeHdiutil(dir: string, busy: number | 'all') {
  const bin = join(dir, 'bin')
  mkdirSync(bin)
  const counter = join(dir, 'detach-count')
  writeFileSync(counter, '0')
  const limit = busy === 'all' ? 1e9 : busy
  writeFileSync(
    join(bin, 'hdiutil'),
    `#!/bin/bash
if [ "$1" = detach ]; then
  n=$(($(cat "${counter}") + 1))
  echo $n > "${counter}"
  if [ $n -le ${limit} ]; then echo "hdiutil: detach failed - Resource busy" >&2; exit 16; fi
fi
last=\${!#}
case $1 in
  create) : > "$last" ;;
  attach) ;;
  convert) : > "$last" ;;
esac
`,
  )
  chmodSync(join(bin, 'hdiutil'), 0o755)
  return { bin, detachCalls: () => Number(readFileSync(counter, 'utf8')) }
}

function makeDmg(busy: number | 'all') {
  const dir = tempDir('devot-macos-dmg-')
  const resources = join(dir, 'Devot.app', 'Contents', 'Resources')
  mkdirSync(resources, { recursive: true })
  writeFileSync(
    join(dir, 'Devot.app', 'Contents', 'Info.plist'),
    '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIconFile</key><string>icon</string></dict></plist>',
  )
  writeFileSync(join(resources, 'icon.icns'), 'icon')
  const fake = fakeHdiutil(dir, busy)
  const dmg = join(dir, 'out.dmg')
  const result = spawnSync(SCRIPT, [join(dir, 'Devot.app'), dmg], {
    env: {
      PATH: `${fake.bin}:${process.env['PATH'] ?? ''}`,
      RUNNER_TEMP: dir,
      DEVOT_DMG_DETACH_PAUSE: '0',
    },
    encoding: 'utf8',
  })
  return { status: result.status, output: result.stdout + result.stderr, dmg, fake }
}

describe.skipIf(process.platform !== 'darwin')('the disk image script on a Mac', () => {
  it('retries a detach the system still holds busy, and makes the image', () => {
    const { status, output, dmg, fake } = makeDmg(1)
    expect(output).toBe('')
    expect(status).toBe(0)
    expect(existsSync(dmg)).toBe(true)
    expect(fake.detachCalls()).toBe(2)
  })

  it("ends a detach that stays busy with E_DMG_DETACH and hdiutil's message", () => {
    const { status, output, dmg, fake } = makeDmg('all')
    expect(status).toBe(1)
    expect(output).toMatch(/^::error::E_DMG_DETACH: .*Resource busy/m)
    expect(existsSync(dmg)).toBe(false)
    expect(fake.detachCalls()).toBeGreaterThanOrEqual(6)
  })
})
