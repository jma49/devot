import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { parse } from 'yaml'
import { candidateRun } from '../../scripts/release/candidate'
import { versionFromTag } from '../../scripts/release/release'

type Job = {
  if?: string
  needs?: string[]
  outputs?: Record<string, string>
  steps: { uses?: string; with?: Record<string, string> }[]
}
const release = parse(readFileSync('.github/workflows/release.yml', 'utf8')) as {
  on: { push: { tags: string[]; branches: string[]; paths: string[] } }
  jobs: Record<string, Job>
}
const app = { name: 'app', expired: false }

it('names the next release in release-version, a version a tag can carry', () => {
  const version = readFileSync('release-version', 'utf8').trim()
  expect(versionFromTag(`v${version}`)).toBe(version)
})

it('takes the newest candidate built on the tagged commit whose app is still kept', () => {
  const runs = [
    { id: 3, artifacts: [{ ...app, expired: true }] },
    { id: 2, artifacts: [{ name: 'sentry', expired: false }, app] },
    { id: 1, artifacts: [app] },
  ]
  expect(candidateRun(runs, ['app'])).toBe(2)
  // With crash reporting on, the tag's sentry job needs the candidate's maps too.
  expect(candidateRun(runs, ['app', 'sentry'])).toBe(2)
  expect(candidateRun([runs[2]!], ['app', 'sentry'])).toBeUndefined()
  expect(candidateRun([runs[0]!], ['app'])).toBeUndefined()
  expect(candidateRun([], ['app'])).toBeUndefined()
})

it('builds the candidate when a release pull request reaches main, and a tag only signs and publishes it', () => {
  expect(release.on.push).toEqual({ tags: ['v*'], branches: ['main'], paths: ['release-version'] })
  const verify = release.jobs['verify']!
  expect(verify.outputs).toMatchObject({
    candidate: '${{ steps.candidate.outputs.candidate }}',
    version: '${{ steps.version.outputs.version }}',
    channel: '${{ steps.version.outputs.channel }}',
    tag: '${{ steps.version.outputs.tag }}',
  })
  expect(release.jobs['build']!.if).toBe("${{ needs.verify.outputs.candidate == '' }}")
  for (const name of ['sentry', 'notarize', 'sign', 'publish', 'feed']) {
    const job = release.jobs[name]!
    expect({ name, tagOnly: job.if?.includes("startsWith(github.ref, 'refs/tags/')") }).toEqual({
      name,
      tagOnly: true,
    })
    expect({ name, needsVerify: job.needs?.includes('verify') }).toEqual({
      name,
      needsVerify: true,
    })
  }
  for (const name of ['sentry', 'notarize']) {
    const download = release.jobs[name]!.steps.find((step) =>
      step.uses?.startsWith('actions/download-artifact'),
    )
    expect(download?.with?.['run-id']).toBe(
      '${{ needs.verify.outputs.candidate || github.run_id }}',
    )
  }
  expect(readFileSync('.github/workflows/release.yml', 'utf8')).not.toContain('needs.build.outputs')
  // A tag must name release-version, for the App Store build too.
  for (const workflow of ['release.yml', 'app-store.yml'])
    expect({
      workflow,
      checked: readFileSync(`.github/workflows/${workflow}`, 'utf8').includes(
        'if [ "$TAG" != "$named" ]; then',
      ),
    }).toEqual({ workflow, checked: true })
})
