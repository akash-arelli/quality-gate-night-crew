import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, it, vi } from 'vitest'
import { assertProject, parseLiveCases, prepareRepair, publishRepair } from '../src/live-repair.mjs'
import { readRecord, writeRecord } from '../src/live-run.mjs'
import { draftTest } from '../src/tirion-repair.mjs'

vi.mock('../src/tirion-repair.mjs', () => ({ draftTest: vi.fn() }))
const exec = promisify(execFile)
const git = async (cwd, ...args) => (await exec('git', args, { cwd })).stdout.trim()

it('pushes one test-only candidate and reconciles it when interrupted after push', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'nightshift-git-'))
  const root = join(tmp, 'project')
  const remote = join(tmp, 'remote')
  const dir = join(tmp, 'job')
  const branch = 'nightshift/demo-test'
  try {
    await mkdir(root)
    await mkdir(remote)
    await mkdir(dir)
    await mkdir(join(root, 'src'))
    await mkdir(join(root, 'tests'))
    await writeFile(join(root, 'src/parcel.ts'), await readFile(new URL('../src/parcel.ts', import.meta.url)))
    await writeFile(join(root, 'tests/parcel.test.ts'), await readFile(new URL('./parcel.test.ts', import.meta.url)))
    await writeFile(join(root, 'package.json'), JSON.stringify({ type: 'module', scripts: { test: 'vitest run' } }))
    await writeFile(join(root, '.gitignore'), 'node_modules/\n')
    await symlink(new URL('../node_modules/', import.meta.url), join(root, 'node_modules'), 'dir')
    await git(root, 'init', '-b', branch)
    await git(root, 'config', 'user.name', 'Test')
    await git(root, 'config', 'user.email', '64220033+akash-arelli@users.noreply.github.com')
    await git(root, 'add', '--', '.gitignore', 'src/parcel.ts', 'package.json', 'tests/parcel.test.ts')
    await git(root, 'commit', '-m', 'Initial fixture')
    await git(remote, 'init', '--bare')
    await git(root, 'remote', 'add', 'origin', 'https://github.com/akash-arelli/quality-gate-night-crew.git')
    await expect(assertProject(root)).resolves.toBeUndefined()
    await git(root, 'remote', 'set-url', 'origin', remote)
    await expect(assertProject(root)).rejects.toThrow('personal demo repository')
    await git(root, 'push', 'origin', branch)

    vi.mocked(draftTest).mockResolvedValueOnce('[{"offsetMinutes":4320,"scenario":"late"}]')
      .mockResolvedValueOnce('[{"offsetMinutes":-60,"scenario":"late"}]')
    const pull = { sha: await git(root, 'rev-parse', 'HEAD'), branch, number: 12 }
    const opts = {
      root, dir, pull, note: vi.fn(),
      saved: (name) => readRecord(dir, name),
      save: (name, value) => writeRecord(dir, name, value),
      before: { analysisId: 'original-analysis', conditions: [] },
    }
    const candidate = await prepareRepair(opts)
    expect(await prepareRepair(opts)).toEqual(candidate)
    expect(draftTest).toHaveBeenCalledTimes(2)
    expect(draftTest).toHaveBeenLastCalledWith(expect.objectContaining({
      prompt: expect.stringContaining('Invalid ETA offset for scenario late'),
    }))
    expect(await git(root, 'diff-tree', '--no-commit-id', '--name-status', '-r', candidate.sha))
      .toBe('A\ttests/nightshift-pr-12.test.mjs')

    const injectedCrash = vi.fn(() => { throw new Error('interrupted after push') })
    await expect(publishRepair({ root, dir, pull, candidate, afterPush: injectedCrash })).rejects.toThrow('interrupted')
    await expect(publishRepair({ root, dir, pull, candidate, afterPush: injectedCrash })).resolves.toBe('reconciled')
    expect(injectedCrash).toHaveBeenCalledTimes(1)
    expect(await git(remote, 'rev-parse', `refs/heads/${branch}`)).toBe(candidate.sha)
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}, 25_000)

it('converts only bounded offsets without letting model text alter code', () => {
  expect(parseLiveCases('[{"offsetMinutes":2160,"scenario":"tomorrow"}]')).toEqual([
    { state: 'in_transit', expectedAt: '2026-12-22T00:00:00.000Z', message: 'Expected tomorrow' },
  ])
  expect(() => parseLiveCases('[{"offsetMinutes":"0","scenario":"on-the-way"}]')).toThrow('Invalid ETA offset')
  expect(() => parseLiveCases('[{"offsetMinutes":0,"scenario":"on-the-way","code":"exit()"}]'))
    .toThrow('Unexpected ETA test case fields')
})
