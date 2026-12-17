import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getEvidence, getPull, listManagedPulls, projectKey, repo } from '../src/github-evidence.mjs'

const mocks = vi.hoisted(() => ({ command: vi.fn() }))
vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util')
  const execFile = () => { throw new Error('Expected the promisified execFile') }
  execFile[promisify.custom] = (...args) => Object.assign(Promise.resolve().then(() => mocks.command(...args)), {
    child: { stdin: { end() {} } },
  })
  return { execFile }
})

const sha = 'a'.repeat(40)
const branch = 'nightshift/demo-eta'
const remote = { state: 'open', number: 12, base: { ref: 'main' }, head: { repo: { full_name: repo }, sha, ref: branch }, html_url: 'https://example.net/pr/12' }
const pull = { sha, number: 12, branch, projectKey, url: remote.html_url }
const run = { id: 21, run_attempt: 2, event: 'pull_request', status: 'completed', head_sha: sha, head_branch: branch }
const result = (value) => ({ stdout: JSON.stringify(value) })

beforeEach(() => mocks.command.mockReset())
afterEach(() => vi.unstubAllGlobals())

it('lists only opt-in same-repo PRs targeting main', async () => {
  const unrelated = { ...remote, number: 13, base: { ref: 'develop' } }
  const fork = { ...remote, number: 14, head: { ...remote.head, repo: { full_name: 'someone/fork' } } }
  mocks.command.mockResolvedValue(result([[remote, unrelated, fork]]))
  await expect(listManagedPulls()).resolves.toEqual([12])
  mocks.command.mockResolvedValueOnce(result(remote)).mockResolvedValueOnce(result(fork))
  await expect(getPull(12)).resolves.toEqual(pull)
  await expect(getPull(14)).resolves.toBeNull()
  await expect(getPull(0)).rejects.toThrow('Invalid PR number')
})

it('waits for the exact run, rejects test failure, and requires current-attempt evidence', async () => {
  mocks.command.mockResolvedValueOnce(result({ workflow_runs: [{ ...run, head_sha: 'b'.repeat(40) }] }))
  await expect(getEvidence(pull)).resolves.toMatchObject({ status: 'pending' })
  mocks.command.mockResolvedValueOnce(result({ workflow_runs: [run] }))
    .mockResolvedValueOnce(result({ jobs: [{ name: 'Tests and coverage', conclusion: 'failure' }] }))
  await expect(getEvidence(pull)).resolves.toMatchObject({ status: 'needs-human', reason: 'Tests did not pass' })
  mocks.command.mockResolvedValueOnce(result({ workflow_runs: [run] }))
    .mockResolvedValueOnce(result({ jobs: [{ name: 'Tests and coverage', conclusion: 'success' }] }))
    .mockResolvedValueOnce(result({ artifacts: [{ name: 'sonar-evidence-1', expired: false }] }))
  await expect(getEvidence(pull)).resolves.toMatchObject({ status: 'needs-human', reason: 'Missing current SonarQube scanner evidence' })
})

it('queries only the SonarQube analysis identified by the checked-out revision', async () => {
  const fetcher = vi.fn(async () => Response.json({
    projectStatus: { status: 'ERROR', conditions: [{ metricKey: 'new_coverage', status: 'ERROR' }] },
  }))
  vi.stubGlobal('fetch', fetcher)
  const setup = (evidence) => {
    mocks.command.mockResolvedValueOnce(result({ workflow_runs: [run] }))
      .mockResolvedValueOnce(result({ jobs: [{ name: 'Tests and coverage', conclusion: 'success' }] }))
      .mockResolvedValueOnce(result({ artifacts: [{ name: 'sonar-evidence-2', expired: false }] }))
      .mockImplementationOnce(async (_binary, args) => {
        await writeFile(join(args.at(-1), 'sonar-evidence.json'), JSON.stringify(evidence))
        return { stdout: '' }
      })
  }
  setup({ projectKey, pullRequest: 12, sha, analysisId: 'live-analysis-2' })
  await expect(getEvidence(pull)).resolves.toMatchObject({ status: 'repairable', analysisId: 'live-analysis-2' })
  expect(fetcher.mock.calls[0][0].href).toBe('https://sonarcloud.io/api/qualitygates/project_status?analysisId=live-analysis-2')
  setup({ projectKey, pullRequest: 99, sha, analysisId: 'other' })
  await expect(getEvidence(pull)).resolves.toMatchObject({ status: 'needs-human' })
  expect(fetcher).toHaveBeenCalledTimes(1)
})
