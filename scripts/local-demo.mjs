import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const flags = process.argv.slice(2)
if (flags.some((flag) => flag !== '--fixture')) throw new Error('usage: local-demo [--fixture]')

const root = fileURLToPath(new URL('../runs/', import.meta.url))
await mkdir(root, { recursive: true })
const dir = join(await mkdtemp(join(root, 'local-')), 'job')
const worker = fileURLToPath(new URL('./local-worker.mjs', import.meta.url))

const first = spawn(process.execPath, [worker, dir, '--pause-before-verify', ...flags], {
  stdio: ['ignore', 'pipe', 'inherit'], timeout: 125_000,
})
let paused = false
let output = ''
first.stdout.setEncoding('utf8').on('data', (chunk) => {
  output += chunk
  if (!paused && output.includes('PAUSED_BEFORE_VERIFY\n')) {
    paused = true
    first.kill('SIGKILL')
  }
})
const [code, signal] = await once(first, 'exit')
if (!paused || signal !== 'SIGKILL') throw new Error(`Worker did not reach the crash point (${code ?? signal}); logs: ${dir}`)
console.log('Stopped the first Omega process with SIGKILL during verification.')

const second = spawn(process.execPath, [worker, dir, '--resume', ...flags], {
  stdio: 'inherit', timeout: 25_000,
})
const [resumed] = await once(second, 'exit')
if (resumed !== 0) throw new Error(`Resumed worker failed; logs: ${dir}`)
const events = (await readFile(join(dir, 'events.jsonl'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
const count = (name) => events.filter(({ event }) => event === name).length
const candidates = events.filter(({ event }) => ['repair-saved', 'verify-start', 'verified'].includes(event))
const candidate = candidates[0]?.candidate
if (count('scout') !== 1 || count('repair-start') !== 1 || count('repair-saved') !== 1 ||
    count('verify-start') !== 2 || count('verified') !== 1 ||
    !candidate || candidates.some((event) => event.candidate !== candidate)) {
  throw new Error(`Unexpected replay history; logs: ${dir}`)
}
console.log(`${flags.length ? 'Fixture repair' : 'Real Tirion repair'}: one scout, one repair, verification resumed on the same candidate.`)
console.log(`Local coverage gate only (not SonarQube Cloud). Evidence: ${dir}`)
