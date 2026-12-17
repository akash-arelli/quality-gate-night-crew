import { resolve } from 'node:path'
import { runLocal } from '../src/local-run.mjs'

const [dir, ...flags] = process.argv.slice(2)
if (!dir || flags.some((flag) => !['--resume', '--pause-before-verify', '--fixture'].includes(flag))) {
  throw new Error('usage: local-worker <new-run-directory> [--resume] [--pause-before-verify] [--fixture]')
}
const fixture = flags.includes('--fixture')
const repairTests = fixture
  ? () => JSON.stringify([
    { state: 'in_transit', expectedAt: null, message: 'On the way' },
    { state: 'in_transit', expectedAt: 'invalid', message: 'On the way' },
    { state: 'in_transit', expectedAt: '2026-12-20T11:00:00Z', message: 'Delivery delayed' },
    { state: 'in_transit', expectedAt: '2026-12-20T13:00:00Z', message: 'On the way' },
  ])
  : async (input) => (await import('../src/tirion-repair.mjs')).draftTest(input)

const result = await runLocal({
  dir: resolve(dir),
  resume: flags.includes('--resume'),
  repairTests,
  beforeVerify: flags.includes('--pause-before-verify')
    ? () => new Promise(() => {
      process.stdout.write('PAUSED_BEFORE_VERIFY\n')
      setInterval(() => {}, 1_000)
    })
    : undefined,
})

console.log(JSON.stringify(result))
if (result.status !== 'passed-local') process.exitCode = 1
