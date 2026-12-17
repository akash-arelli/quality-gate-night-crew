import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { evaluateEvidence } from './live-evidence.mjs'

export const repo = 'akash-arelli/quality-gate-night-crew'
export const projectKey = 'akash-arelli_quality-gate-night-crew'
export const headPattern = /^nightshift\/demo-[a-z0-9]+(?:-[a-z0-9]+)*$/
export const shaPattern = /^[a-f0-9]{40}$/
const exec = promisify(execFile)
const apiPrefix = `repos/${repo}`

export async function gh(...args) {
  const child = exec('gh', args, { timeout: 25_000, maxBuffer: 8 * 1024 * 1024 })
  child.child.stdin?.end()
  return (await child).stdout
}

export async function getPull(number) {
  if (!Number.isSafeInteger(number) || number < 1) throw new Error('Invalid PR number')
  const pull = JSON.parse(await gh('api', `${apiPrefix}/pulls/${number}`))
  if (!isManaged(pull)) return null
  const sha = pull.head.sha
  if (!shaPattern.test(sha)) throw new Error('Invalid PR head SHA')
  return { number, sha, branch: pull.head.ref, url: pull.html_url, projectKey }
}

export async function listManagedPulls() {
  const pages = JSON.parse(await gh('api', '--paginate', '--slurp', `${apiPrefix}/pulls?state=open&per_page=100`))
  return pages.flat().filter(isManaged).map((pull) => pull.number)
}

function isManaged(pull) {
  return pull?.state === 'open' && pull?.base?.ref === 'main' &&
    pull.head?.repo?.full_name === repo && headPattern.test(pull.head.ref)
}

export async function getEvidence(pull) {
  const { workflow_runs: runs } = JSON.parse(await gh(
    'api', `${apiPrefix}/actions/workflows/quality.yml/runs?event=pull_request&head_sha=${pull.sha}&per_page=10`,
  ))
  const run = runs.find((entry) => entry.event === 'pull_request' && entry.head_sha === pull.sha &&
    entry.head_branch === pull.branch)
  if (!run || run.status !== 'completed') return { status: 'pending', reason: 'Waiting for PR workflow', url: run?.html_url }

  const { jobs } = JSON.parse(await gh('api', `${apiPrefix}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs`))
  const tests = jobs.find((job) => job.name === 'Tests and coverage')
  if (tests?.conclusion !== 'success') return { status: 'needs-human', reason: 'Tests did not pass', url: run.html_url }
  const { artifacts } = JSON.parse(await gh('api', `${apiPrefix}/actions/runs/${run.id}/artifacts`))
  const artifactName = `sonar-evidence-${run.run_attempt}`
  if (artifacts.filter((artifact) => artifact.name === artifactName && !artifact.expired).length !== 1) {
    return { status: 'needs-human', reason: 'Missing current SonarQube scanner evidence', url: run.html_url }
  }
  const dir = await mkdtemp(join(tmpdir(), 'nightshift-evidence-'))
  let evidence
  try {
    await gh('run', 'download', String(run.id), '-R', repo, '-n', artifactName, '-D', dir)
    evidence = JSON.parse(await readFile(join(dir, 'sonar-evidence.json'), 'utf8'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
  if (!/^[\w-]{1,128}$/.test(evidence?.analysisId ?? '') || evidence.sha !== pull.sha ||
      evidence.pullRequest !== pull.number || evidence.projectKey !== pull.projectKey) {
    return { status: 'needs-human', reason: 'SonarQube evidence did not match current PR', url: run.html_url }
  }
  const url = new URL('/api/qualitygates/project_status', 'https://sonarcloud.io')
  url.searchParams.set('analysisId', evidence.analysisId)
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000), redirect: 'error' })
  if (!response.ok) throw new Error(`SonarQube quality gate API returned HTTP ${response.status}`)
  const { projectStatus: gate } = await response.json()
  return {
    ...evaluateEvidence({ pull, run: { ...run, testConclusion: tests.conclusion }, evidence, gate }),
    analysisId: evidence.analysisId,
    conditions: gate?.conditions,
    url: run.html_url,
  }
}
