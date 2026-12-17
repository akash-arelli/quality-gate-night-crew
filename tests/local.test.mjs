import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { parseCases } from '../src/local-coverage.mjs'

const exec = promisify(execFile)

it('rejects executable responses and unexpected case fields', () => {
  expect(() => parseCases('process.exit(1)')).toThrow()
  expect(() => parseCases('[{"state":"in_transit","expectedAt":null,"message":"ok","code":"exit()"}]')).toThrow()
  expect(parseCases('```json\n[{"state":"in_transit","expectedAt":null,"message":"On the way"}]\n```'))
    .toEqual([{ state: 'in_transit', expectedAt: null, message: 'On the way' }])
})

it('runs a red baseline, kills a real worker, and resumes to a green candidate', async () => {
  const script = fileURLToPath(new URL('../scripts/local-demo.mjs', import.meta.url))
  const { stdout } = await exec(process.execPath, [script, '--fixture'], { timeout: 20_000 })
  expect(stdout).toContain('SIGKILL')
  expect(stdout).toContain('Fixture repair: one scout, one repair')
  const output = JSON.parse(stdout.split('\n').find((line) => line.startsWith('{')))
  expect(output.before.passed).toBe(false)
  expect(output.after.passed).toBe(true)
  expect(output.candidate).not.toBe(output.base)
}, 25_000)
