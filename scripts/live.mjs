import { appendFile, mkdir, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { getPull, gh, listManagedPulls, shaPattern } from '../src/github-evidence.mjs'
import { assertProject } from '../src/live-repair.mjs'
import { readRecord, runLive } from '../src/live-run.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const campaign = process.env.NIGHTSHIFT_CAMPAIGN ?? 'live'
if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(campaign)) throw new Error('Invalid NIGHTSHIFT_CAMPAIGN')
const runs = join(root, 'runs', campaign)
const pr = Number(process.env.NIGHTSHIFT_PR ?? 0)
const hours = Number(process.env.NIGHTSHIFT_HOURS ?? 0)
const pause = process.env.NIGHTSHIFT_PAUSE_AFTER_PUSH === '1'
if (!Number.isSafeInteger(pr) || pr < 0 || !Number.isFinite(hours) || hours < 0 || hours > 24 ||
    (pause && (!pr || hours))) throw new Error('Invalid PR number, duration, or crash-demo options')
if ((await gh('api', 'user', '--jq', '.login')).trim() !== 'akash-arelli') {
  throw new Error('Live runner requires the personal GitHub CLI account')
}
await assertProject(root)
await mkdir(runs, { recursive: true })
const log = (event, details = {}) => appendFile(join(runs, 'shift.jsonl'),
  `${JSON.stringify({ at: new Date().toISOString(), event, ...details })}\n`)
const startedAt = Date.now()
const deadline = startedAt + hours * 3_600_000
await log('shift-start', { hours, pr: pr || null })
await mkdir(join(runs, 'jobs'), { recursive: true })

do {
  try {
    const managed = pr ? [pr] : await listManagedPulls()
    await log('poll', { pullRequests: managed })
    await tick(managed)
  } catch (error) {
    await log('poll-error', { reason: error.message })
    if (!hours) throw error
  }
  if (Date.now() < deadline) await delay(Math.min(60_000, deadline - Date.now()))
} while (Date.now() < deadline)

await log('shift-finished', { elapsedMs: Date.now() - startedAt })
await writeReport()
console.log(`Shift evidence: ${runs}`)

async function tick(managed) {
  const jobs = join(runs, 'jobs')
  const seen = new Set()
  for (const dir of await jobDirs()) {
    const previous = await readRecord(dir, 'pull')
    if (!previous || (pr && previous.number !== pr)) continue
    const result = await readRecord(dir, 'result')
    if (!result) {
      seen.add(previous.number)
      await doJob(dir, previous)
    }
  }
  for (const number of managed) {
    if (seen.has(number)) continue
    const pull = await getPull(number)
    if (!pull) continue
    const dir = join(jobs, `${number}-${pull.sha}`)
    if (await readRecord(dir, 'result')) continue
    // A previous campaign job may have moved this same PR to the candidate SHA.
    // Its result covers that revision already; don't start a redundant job.
    const known = await Promise.all((await jobDirs()).map((path) => readRecord(path, 'result')))
    if (known.some((value) => value?.pull?.number === number && value?.candidate?.sha === pull.sha)) continue
    await doJob(dir, pull)
  }
}

async function doJob(dir, pull) {
  const result = await runLive({
    root, dir, pull,
    afterPush: pause
      ? () => new Promise(() => {
        console.log('PAUSED_AFTER_PUSH_BEFORE_CHECKPOINT')
        setInterval(() => {}, 1_000)
      })
      : undefined,
  })
  await log('job-result', { pr: pull.number, sha: pull.sha, status: result.status, reason: result.reason })
  console.log(`#${pull.number} ${result.status}: ${result.reason}`)
}

async function jobDirs() {
  const jobs = join(runs, 'jobs')
  return (await readdir(jobs, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && /^\d+-[a-f0-9]{40}$/.test(entry.name))
    .map((entry) => join(jobs, entry.name))
}

async function writeReport() {
  const entries = await Promise.all((await jobDirs()).map((dir) => readRecord(dir, 'result')))
  const completed = entries.filter(Boolean)
  const count = (status) => completed.filter((entry) => entry.status === status).length
  const summary = ['# Quality Gate Night Crew — shift report', '',
    `Monitored for ${((Date.now() - startedAt) / 3_600_000).toFixed(2)} hours this invocation.`,
    `${count('ready')} repaired and verified · ${count('needs-human')} needs human review · ${count('passed')} already green. No merges.`, '']
  for (const result of completed) {
    const { pull, before, after, candidate, status, reason } = result
    summary.push(`- [PR #${pull.number}](${pull.url}): **${status}** — ${reason}`)
    if (before?.url) summary.push(`  - [Original analysis run](${before.url}) at \`${pull.sha.slice(0, 7)}\``)
    if (shaPattern.test(candidate?.sha) && after?.url) {
      summary.push(`  - [Candidate analysis run](${after.url}) at \`${candidate.sha.slice(0, 7)}\``)
      const initial = before.conditions?.find((condition) => condition.metricKey === 'new_coverage')
      const final = after.conditions?.find((condition) => condition.metricKey === 'new_coverage')
      if (initial?.actualValue && final?.actualValue) {
        summary.push(`  - SonarQube new-code coverage: ${initial.actualValue}% → ${final.actualValue}% (threshold ${final.errorThreshold}%).`)
      }
    }
  }
  if (!completed.length) summary.push('No completed PR decisions. See `shift.jsonl` for polls and errors.')
  await writeFile(join(runs, 'morning-report.md'), `${summary.join('\n')}\n`)
}
