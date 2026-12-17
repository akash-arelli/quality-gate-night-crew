import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const modules = {
  source: 'parcel.ts',
  baseline: 'baseline.test.mjs',
  candidate: 'candidate.test.mjs',
}
const now = '2026-12-20T12:00:00Z'

export const baselineTest = renderTests([
  { state: 'created', expectedAt: null, message: 'Label created' },
  { state: 'delivered', expectedAt: null, message: 'Delivered' },
])

export function repairPrompt(source) {
  return `Write additional test cases for the code below to cover all branches. Existing tests already cover created and delivered. Use now=${now}. Include in-transit cases for no ETA, invalid ETA, overdue ETA, and an ETA that is not overdue. Return only a JSON array, each item exactly {"state":"in_transit","expectedAt":null or a date string or an invalid date string,"message":"expected function result"}. Do not edit files. Source:\n${source}`
}

export function parseCases(output) {
  const cases = JSON.parse(output.trim().replace(/^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i, '$1'))
  if (!Array.isArray(cases) || cases.length < 1 || cases.length > 12) throw new Error('Expected 1–12 test cases')
  for (const candidate of cases) {
    if (!candidate || Object.keys(candidate).sort((a, b) => a.localeCompare(b)).join(',') !== 'expectedAt,message,state' ||
        candidate.state !== 'in_transit' ||
        (candidate.expectedAt !== null && (typeof candidate.expectedAt !== 'string' || candidate.expectedAt.length > 64)) ||
        typeof candidate.message !== 'string' || !candidate.message || candidate.message.length > 80) {
      throw new Error('Invalid test case returned by Tirion')
    }
  }
  return cases
}

export function renderTests(cases) {
  return `import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parcelMessage } from './parcel.ts'

const cases = ${JSON.stringify(cases, null, 2)}
for (const [index, { state, expectedAt, message }] of cases.entries()) {
  test('parcel case ' + index, () => {
    const shipment = expectedAt === null ? { state } : { state, expectedAt }
    assert.equal(parcelMessage(shipment, new Date('${now}')), message)
  })
}
`
}

export async function revision(cwd, candidate = false) {
  const hash = createHash('sha256')
  for (const name of [modules.source, modules.baseline, ...(candidate ? [modules.candidate] : [])]) {
    hash.update(JSON.stringify([name, await readFile(join(cwd, name), 'utf8')]))
  }
  return hash.digest('hex')
}

export async function measureCoverage(cwd, candidate = false) {
  const { stdout } = await exec(process.execPath, [
    '--experimental-test-coverage', '--test-coverage-include=parcel.ts',
    '--test-reporter=lcov', '--test', modules.baseline, ...(candidate ? [modules.candidate] : []),
  ], {
    cwd, timeout: 15_000, maxBuffer: 1024 * 1024,
    env: { PATH: process.env.PATH },
  })
  const totals = [...stdout.matchAll(/^(LF|LH|BRF|BRH):(\d+)$/gm)]
  if (totals.length !== 4 || new Set(totals.map((match) => match[1])).size !== 4) {
    throw new Error('Expected exactly one LCOV record for the parcel module')
  }
  const { LF, LH, BRF, BRH } = Object.fromEntries(totals.map(([, key, value]) => [key, Number(value)]))
  if (!LF || !BRF || LH > LF || BRH > BRF) throw new Error('Invalid LCOV totals for the parcel module')
  return { lines: [LH, LF], branches: [BRH, BRF], passed: LH === LF && BRH === BRF }
}
