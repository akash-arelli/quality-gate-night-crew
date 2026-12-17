import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getEvidence, getPull } from '../src/github-evidence.mjs'
import { prepareRepair, publishRepair } from '../src/live-repair.mjs'
import { readRecord, runLive } from '../src/live-run.mjs'

vi.mock('../src/github-evidence.mjs', () => ({ getEvidence: vi.fn(), getPull: vi.fn() }))
vi.mock('../src/live-repair.mjs', () => ({ prepareRepair: vi.fn(), publishRepair: vi.fn() }))

const original = 'a'.repeat(40)
const sha = 'b'.repeat(40)
const pull = { sha: original, number: 12, branch: 'nightshift/demo-test', url: 'https://example.net/pr/12' }
const candidate = { original, sha, target: 'tests/nightshift-pr-12.test.mjs' }
const red = { status: 'repairable', reason: 'Only coverage failed', analysisId: 'original-analysis' }
const green = { status: 'passed', reason: 'Verified', conditions: [{ metricKey: 'new_coverage', status: 'OK' }] }
let dir

beforeEach(async () => {
  vi.resetAllMocks()
  dir = await mkdtemp(join(tmpdir(), 'nightshift-test-'))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

it('records a single repair and accepts only a candidate-specific green gate', async () => {
  vi.mocked(getPull).mockResolvedValueOnce(pull).mockResolvedValueOnce(pull)
    .mockResolvedValueOnce({ ...pull, sha })
  vi.mocked(getEvidence).mockResolvedValueOnce(red).mockResolvedValueOnce(green)
  vi.mocked(prepareRepair).mockResolvedValue(candidate)
  vi.mocked(publishRepair).mockResolvedValue('reconciled')

  const result = await runLive({ root: dir, dir, pull })
  expect(result).toMatchObject({ status: 'ready', candidate, disposition: 'reconciled' })
  expect(getEvidence).toHaveBeenLastCalledWith({ ...pull, sha })
  expect(await readRecord(dir, 'result')).toEqual(result)
  expect(await runLive({ root: dir, dir, pull })).toEqual(result)
  expect(prepareRepair).toHaveBeenCalledTimes(1)
  expect(publishRepair).toHaveBeenCalledTimes(1)
})

it('does not send an unsupported gate to Tirion', async () => {
  vi.mocked(getPull).mockResolvedValue(pull)
  vi.mocked(getEvidence).mockResolvedValue({ status: 'needs-human', reason: 'Mixed failing conditions' })
  expect(await runLive({ root: dir, dir, pull })).toMatchObject({ status: 'needs-human' })
  expect(prepareRepair).not.toHaveBeenCalled()
  expect(publishRepair).not.toHaveBeenCalled()
})

it('lets a pending scan be reconsidered without marking the revision complete', async () => {
  vi.mocked(getPull).mockResolvedValue(pull)
  vi.mocked(getEvidence).mockResolvedValueOnce({ status: 'pending', reason: 'Running' }).mockResolvedValueOnce(green)
  expect(await runLive({ root: dir, dir, pull })).toMatchObject({ status: 'pending' })
  expect(await readRecord(dir, 'result')).toBeNull()
  expect(await runLive({ root: dir, dir, pull })).toMatchObject({ status: 'passed' })
  expect(prepareRepair).not.toHaveBeenCalled()
})

it('does not report ready if the head moved before publish', async () => {
  vi.mocked(getPull).mockResolvedValueOnce(pull).mockResolvedValue({ ...pull, sha: 'c'.repeat(40) })
  vi.mocked(getEvidence).mockResolvedValue(red)
  vi.mocked(prepareRepair).mockResolvedValue(candidate)
  expect(await runLive({ root: dir, dir, pull })).toMatchObject({ status: 'needs-human', disposition: 'changed' })
  expect(publishRepair).not.toHaveBeenCalled()
})

it('does not report ready when candidate coverage was not evaluated', async () => {
  vi.mocked(getPull).mockResolvedValueOnce(pull).mockResolvedValueOnce(pull)
    .mockResolvedValue({ ...pull, sha })
  vi.mocked(getEvidence).mockResolvedValueOnce(red).mockResolvedValue({ ...green, conditions: [] })
  vi.mocked(prepareRepair).mockResolvedValue(candidate)
  vi.mocked(publishRepair).mockResolvedValue('pushed')
  expect(await runLive({ root: dir, dir, pull })).toMatchObject({
    status: 'needs-human', reason: 'New-code coverage was not evaluated',
  })
})
