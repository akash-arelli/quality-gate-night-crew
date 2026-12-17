import { execFile } from 'node:child_process'
import { lstat, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { draftTest } from './tirion-repair.mjs'
import { parseCases, renderTests } from './local-coverage.mjs'
import { headPattern, repo, shaPattern } from './github-evidence.mjs'

const exec = promisify(execFile)
const allowedRemote = `https://github.com/${repo}.git`
const frozenNow = Date.parse('2026-12-20T12:00:00Z')
// Product contract: expected messages are independent of the code under test.
const etaContract = [
  { scenario: 'missing', offset: null, message: 'On the way' },
  { scenario: 'invalid', offset: 'invalid', message: 'On the way' },
  { scenario: 'escalation', min: -100_000, max: -2880, message: 'Contact delivery support' },
  { scenario: 'overnight-late', min: -2879, max: -720, message: 'Delivery delayed overnight' },
  { scenario: 'late', min: -719, max: -1, message: 'Delivery delayed' },
  { scenario: 'on-the-way', min: 0, max: 59, message: 'On the way' },
  { scenario: 'today', min: 60, max: 1439, message: 'Expected today' },
  { scenario: 'tomorrow', min: 1440, max: 2879, message: 'Expected tomorrow' },
  { scenario: 'this-week', min: 2880, max: 10_079, message: 'Expected this week' },
  { scenario: 'scheduled', min: 10_080, max: 100_000, message: 'Delivery scheduled' },
]

export async function assertProject(cwd) {
  const url = await git(cwd, 'remote', 'get-url', 'origin')
  if (url !== allowedRemote) throw new Error('Live worker requires the personal demo repository origin')
  const author = await git(cwd, 'var', 'GIT_AUTHOR_IDENT')
  if (!author.includes('<64220033+akash-arelli@users.noreply.github.com>')) {
    throw new Error('Live worker requires the personal commit identity')
  }
}

export async function prepareRepair({ root, dir, pull, note, saved, save, before }) {
  if (!shaPattern.test(pull.sha) || !headPattern.test(pull.branch)) throw new Error('Unsupported repair target')
  const worktree = join(dir, 'worktree')
  const target = `tests/nightshift-pr-${pull.number}.test.mjs`
  const candidate = await saved('candidate')
  if (candidate) {
    await validateCandidate(worktree, pull, candidate, target)
    return candidate
  }

  if (!(await exists(worktree))) {
    await git(root, 'fetch', '--no-tags', 'origin', `refs/heads/${pull.branch}`)
    await git(root, 'worktree', 'add', '--detach', worktree, pull.sha)
  }
  if (!(await exists(join(worktree, 'node_modules')))) {
    await symlink(join(root, 'node_modules'), join(worktree, 'node_modules'), 'dir')
  }
  const source = await readFile(join(worktree, 'src/parcel.ts'), 'utf8')
  let proposal = await saved('proposal')
  if (!proposal) {
    const instructions = [
      'Design test inputs for parcelMessage. Shipments are in transit. Pick an input that exercises each scenario, preferably at a boundary.',
      `SonarQube failing conditions: ${JSON.stringify(before.conditions?.filter((item) => item.status === 'ERROR'))}.`,
      'For each scenario below choose one integer offsetMinutes in the inclusive min/max range, or use the fixed offset if provided (use null as a JSON value, and "invalid" as a string). Include every scenario exactly once. Expected results are provided by the contract; do not generate or infer messages.',
      `Allowed cases: ${JSON.stringify(etaContract.map(({ message: _, ...input }) => input))}.`,
      'Return ONLY a JSON array of {"scenario":"scenario ID","offsetMinutes":number or null or "invalid"}.',
      `Source:\n${source}`,
    ].join('\n')
    let feedback = ''
    for (const attempt of [1, 2]) {
      const name = `tirion-attempt-${attempt}`
      let response = await saved(name)
      if (!response) {
        await note('tirion-start', { original: pull.sha, analysisId: before.analysisId, attempt })
        const prompt = `${instructions}${feedback}`
        response = { original: pull.sha, output: await draftTest({ cwd: worktree, prompt }) }
        await save(name, response)
      }
      if (response.original !== pull.sha) throw new Error('Stored Tirion response has the wrong revision')
      try {
        proposal = { original: pull.sha, cases: parseLiveCases(response.output) }
        break
      } catch (error) {
        await note('proposal-rejected', { attempt, reason: error.message })
        if (attempt === 2) throw error
        feedback = `\nThe selected test data was rejected: ${error.message}. Produce a fresh array. ` +
          'Use an interior point if unsure of a boundary. Fixed values: missing must be null; invalid must be "invalid".'
      }
    }
    await save('proposal', proposal)
  }
  if (proposal.original !== pull.sha) throw new Error('Saved Tirion output belongs to another revision')
  const tests = renderTests(parseCases(JSON.stringify(proposal.cases)))
    .replace("import { test } from 'node:test'", "import { test } from 'vitest'")
    .replace("from './parcel.ts'", "from '../src/parcel.js'")
  const path = join(worktree, target)
  if (await exists(path)) {
    if (!(await lstat(path)).isFile() || await readFile(path, 'utf8') !== tests) {
      throw new Error('Existing candidate test does not match the saved proposal')
    }
  } else {
    await writeFile(path, tests, { flag: 'wx' })
  }
  const head = await git(worktree, 'rev-parse', 'HEAD')
  if (head === pull.sha) {
    await run(worktree, 'npm', ['test'])
    await git(worktree, 'add', '--', target)
    if (await git(worktree, 'diff', '--cached', '--name-only') !== target) throw new Error('Unexpected staged files')
    await git(worktree, 'commit', '-m', `test: cover parcel ETA behavior for #${pull.number}`)
  }
  const result = { sha: await git(worktree, 'rev-parse', 'HEAD'), original: pull.sha, target }
  await validateCandidate(worktree, pull, result, target)
  await save('candidate', result)
  await note('candidate-saved', { candidate: result.sha, tests: proposal.cases.length, path: target })
  return result
}

export function parseLiveCases(output) {
  const cases = JSON.parse(output.trim().replace(/^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i, '$1'))
  if (!Array.isArray(cases) || cases.length < 1 || cases.length > 12) throw new Error('Expected 1–12 ETA test cases')
  return parseCases(JSON.stringify(cases.map((entry) => {
    if (!entry || Object.keys(entry).sort((a, b) => a.localeCompare(b)).join(',') !== 'offsetMinutes,scenario') {
      throw new Error('Unexpected ETA test case fields')
    }
    const { offsetMinutes, scenario } = entry
    const rule = etaContract.find((item) => item.scenario === scenario)
    if (!rule || ('offset' in rule
      ? offsetMinutes !== rule.offset
      : !Number.isSafeInteger(offsetMinutes) || offsetMinutes < rule.min || offsetMinutes > rule.max)) {
      throw new Error(`Invalid ETA offset for scenario ${String(scenario).slice(0, 40)}`)
    }
    const expectedAt = Number.isSafeInteger(offsetMinutes)
      ? new Date(frozenNow + offsetMinutes * 60_000).toISOString()
      : offsetMinutes
    return { state: 'in_transit', expectedAt, message: rule.message }
  })))
}

async function validateCandidate(worktree, pull, candidate, target) {
  if (candidate.original !== pull.sha || candidate.target !== target || !shaPattern.test(candidate.sha) ||
      await git(worktree, 'rev-list', '--parents', '-1', candidate.sha) !== `${candidate.sha} ${pull.sha}` ||
      await git(worktree, 'diff-tree', '--no-commit-id', '--name-status', '-r', candidate.sha) !== `A\t${target}`) {
    throw new Error('Candidate is not a test-only child of the scanned commit')
  }
}

export async function publishRepair({ root, dir, pull, candidate, afterPush }) {
  await validateCandidate(join(dir, 'worktree'), pull, candidate, `tests/nightshift-pr-${pull.number}.test.mjs`)
  const ref = `refs/heads/${pull.branch}`
  const current = (await git(root, 'ls-remote', '--exit-code', 'origin', ref)).split(/\s+/)[0]
  if (current === candidate.sha) return 'reconciled'
  if (current !== pull.sha) return 'changed'
  await git(root, '-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential',
    'push', 'origin', `${candidate.sha}:${ref}`)
  await afterPush()
  return 'pushed'
}

async function exists(path) {
  try {
    await lstat(path)
    return true
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
}

async function git(cwd, ...args) {
  return (await run(cwd, 'git', args)).trim()
}

async function run(cwd, command, args) {
  const task = exec(command, args, { cwd, timeout: 55_000, maxBuffer: 8 * 1024 * 1024, env: {
    ...process.env, GIT_TERMINAL_PROMPT: '0',
  } })
  task.child.stdin?.end()
  return (await task).stdout
}
