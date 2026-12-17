import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const pr = Number(process.env.NIGHTSHIFT_PR)
const campaign = process.env.NIGHTSHIFT_CAMPAIGN
if (!Number.isSafeInteger(pr) || pr < 1 || !/^[a-z0-9][a-z0-9-]{0,40}$/.test(campaign ?? '')) {
  throw new Error('Set NIGHTSHIFT_PR and a fresh NIGHTSHIFT_CAMPAIGN for the crash demo')
}
const live = fileURLToPath(new URL('./live.mjs', import.meta.url))
const env = { ...process.env, NIGHTSHIFT_HOURS: '0' }
const first = spawn(process.execPath, [live], {
  env: { ...env, NIGHTSHIFT_PAUSE_AFTER_PUSH: '1' },
  stdio: ['ignore', 'pipe', 'inherit'], timeout: 240_000,
})
let seen = ''
let paused = false
first.stdout.setEncoding('utf8').on('data', (text) => {
  process.stdout.write(text)
  seen = `${seen}${text}`.slice(-8192)
  if (!paused && seen.includes('PAUSED_AFTER_PUSH_BEFORE_CHECKPOINT')) {
    paused = true
    first.kill('SIGKILL')
  }
})
const [code, signal] = await once(first, 'exit')
if (!paused || signal !== 'SIGKILL') throw new Error(`Worker never reached the post-push crash point (${code ?? signal})`)
console.log('Killed Omega after GitHub accepted the push and before Omega checkpointed it.')

const resumed = spawn(process.execPath, [live], {
  env: { ...env, NIGHTSHIFT_PAUSE_AFTER_PUSH: '0' },
  stdio: 'inherit', timeout: 10 * 60_000,
})
const [secondExit] = await once(resumed, 'exit')
if (secondExit !== 0) throw new Error(`Resumed worker exited with ${secondExit}`)
const jobs = fileURLToPath(new URL(`../runs/${campaign}/jobs/`, import.meta.url))
const [job] = (await readdir(jobs)).filter((name) => name.startsWith(`${pr}-`))
const dir = join(jobs, job)
const result = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8'))
const events = (await readFile(join(dir, 'events.jsonl'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
if (result.status !== 'ready' || result.disposition !== 'reconciled' ||
    events.filter(({ event }) => event === 'tirion-start').length !== 1 ||
    !events.some(({ event, next }) => event === 'resume' && next.includes('publish'))) {
  throw new Error(`Recovery did not reach a verified green handoff; evidence: ${dir}`)
}
console.log(`Reconciled ${result.candidate.sha}; Tirion ran once and SonarQube passed. Evidence: ${dir}`)
