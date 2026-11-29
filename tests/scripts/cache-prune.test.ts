import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { parse } from 'yaml'
import { type Cache, familyOf, prunePlan } from '../../scripts/ci/cache-prune'

const GiB = 1024 ** 3
const main = 'refs/heads/main'
let nextId = 1
const cache = (key: string, created: string, accessed: string, size = 1, ref = main): Cache => ({
  id: nextId++,
  key,
  ref,
  size_in_bytes: size,
  created_at: created,
  last_accessed_at: accessed,
})
const now = Date.parse('2026-11-29T01:00:00Z')

it('groups each cache key with the versions that supersede it, and leaves unknown keys alone', () => {
  expect(familyOf('v0-rust-ios-check-Darwin-arm64-50dbc163-07f131ba')).toBe(
    'v0-rust-ios-check-Darwin-arm64',
  )
  expect(familyOf('v0-rust-rust-check-Linux-x64-55e20cda-33837237')).toBe(
    'v0-rust-rust-check-Linux-x64',
  )
  expect(familyOf('node-cache-macOS-arm64-pnpm-2d790e94ef3a4d9f')).toBe(
    'node-cache-macOS-arm64-pnpm',
  )
  expect(familyOf('cargo-deps-macOS-365a5afd1ecae864')).toBe('cargo-deps-macOS')
  expect(familyOf('pnpm-metadata-macOS-199bc78b19081')).toBe('pnpm-metadata-macOS')
  expect(familyOf('playwright-apt-ubuntu26-20261122.9.1-2d790e94ef3a')).toBe('playwright-apt')
  expect(familyOf('playwright-browsers-ubuntu26-20261122.9.1-1.64.0')).toBe('playwright-browsers')
  expect(familyOf('ci-durations-46201226022')).toBe('ci-durations')
  expect(familyOf('cargo-deny-0.20.2-Linux-X64')).toBeUndefined()
})

it("deletes main's older versions nobody restored since the newest one was saved", () => {
  const stale = cache(
    'v0-rust-ios-check-Darwin-arm64-50dbc163-07f131ba',
    '2026-11-20T00:00Z',
    '2026-11-25T05:26Z',
  )
  const newest = cache(
    'v0-rust-ios-check-Darwin-arm64-baac11bf-33837237',
    '2026-11-28T10:00Z',
    '2026-11-29T00:42Z',
  )
  // During a runner image rollout both images restore their own entry, so both stay.
  const oldImage = cache(
    'playwright-apt-ubuntu26-20261116.202.1-16d4',
    '2026-11-16T00:00Z',
    '2026-11-28T23:00Z',
  )
  const newImage = cache(
    'playwright-apt-ubuntu26-20261122.9.1-2d79',
    '2026-11-28T11:00Z',
    '2026-11-29T00:39Z',
  )
  const deny = cache('cargo-deny-0.20.2-Linux-X64', '2026-11-01T00:00Z', '2026-11-01T00:00Z')
  const plan = prunePlan([stale, newest, oldImage, newImage, deny], now)
  expect(plan.delete.map((c) => c.id)).toEqual([stale.id])
})

it("deletes another ref's caches once unused for two days, never main's newest", () => {
  const idle = cache(
    'node-cache-Linux-x64-pnpm-aaaa',
    '2026-11-20T00:00Z',
    '2026-11-26T00:00Z',
    1,
    'refs/pull/1120/merge',
  )
  const active = cache(
    'node-cache-Linux-x64-pnpm-bbbb',
    '2026-11-28T00:00Z',
    '2026-11-28T20:00Z',
    1,
    'refs/pull/1131/merge',
  )
  const lone = cache('ci-durations-1', '2026-10-01T00:00Z', '2026-10-01T00:00Z')
  const unknown = cache(
    'cargo-deny-0.20.2-Linux-X64',
    '2026-11-01T00:00Z',
    '2026-11-01T00:00Z',
    1,
    'refs/pull/1120/merge',
  )
  const plan = prunePlan([idle, active, lone, unknown], now)
  expect(plan.delete.map((c) => c.id)).toEqual([idle.id])
})

it('reports what is left against the 7 GiB budget', () => {
  const big = cache(
    'v0-rust-rust-check-Linux-x64-1-2',
    '2026-11-28T00:00Z',
    '2026-11-29T00:00Z',
    8 * GiB,
  )
  expect(prunePlan([big], now)).toMatchObject({ kept: 8 * GiB, overBudget: true })
  const small = { ...big, size_in_bytes: GiB }
  expect(prunePlan([small], now)).toMatchObject({ kept: GiB, overBudget: false })
})

it("prunes only after main's full run, with the one permission it needs", () => {
  const ci = parse(readFileSync('.github/workflows/ci.yml', 'utf8'))
  const job = ci.jobs['cache-prune']
  expect(job.if).toContain("github.ref == 'refs/heads/main'")
  expect(job.if).toContain("github.event_name == 'push'")
  expect(job.if).toContain("needs.changes.outputs.docs_only != 'true'")
  expect(job.if).toContain("needs.changes.result == 'success'")
  expect(job.needs).toEqual(
    expect.arrayContaining(['changes', 'policy', 'web', 'rust', 'unit-timings']),
  )
  expect(job.permissions).toEqual({ actions: 'write' })
})
