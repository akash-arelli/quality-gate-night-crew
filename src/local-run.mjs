import { appendFile, copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createCrew } from './crew.mjs'
import { baselineTest, measureCoverage, parseCases, renderTests, repairPrompt, revision } from './local-coverage.mjs'

export async function runLocal({ dir, repairTests, resume = false, beforeVerify = () => {} }) {
  const checkpointPath = join(dir, 'checkpoint.json')
  const note = (event, details = {}) =>
    appendFile(join(dir, 'events.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), event, ...details })}\n`)
  let checkpoint
  if (resume) {
    checkpoint = JSON.parse(await readFile(checkpointPath, 'utf8'))
    await note('resume', { next: checkpoint.nextNodeIds })
  } else {
    await mkdir(dir)
    await copyFile(new URL('../tests/fixtures/local-parcel.ts', import.meta.url), join(dir, 'parcel.ts'))
    await writeFile(join(dir, 'baseline.test.mjs'), baselineTest, { flag: 'wx' })
    await note('start', { mode: 'local-coverage-not-sonarqube' })
  }

  const { runner, workflow } = createCrew({
    async scout() {
      const base = await revision(dir)
      const before = await measureCoverage(dir)
      await note('scout', { base, coverage: before })
      if (before.passed) throw new Error('Demo is invalid: coverage baseline is already green')
      return { base, before }
    },
    async repair(evidence) {
      if (await revision(dir) !== evidence.base) throw new Error('Baseline changed before repair')
      const source = await readFile(join(dir, 'parcel.ts'), 'utf8')
      const receipt = join(dir, 'repair.json')
      let proposal
      try {
        proposal = JSON.parse(await readFile(receipt, 'utf8'))
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
        await note('repair-start')
        const output = await repairTests({ cwd: dir, prompt: repairPrompt(source) })
        proposal = { base: evidence.base, cases: parseCases(output) }
        await writeAtomic(receipt, proposal)
      }
      if (proposal.base !== evidence.base || await revision(dir) !== evidence.base) {
        throw new Error('Repair does not match the baseline')
      }
      const cases = parseCases(JSON.stringify(proposal.cases))
      await writeFile(join(dir, 'candidate.test.mjs'), renderTests(cases))
      const candidate = await revision(dir, true)
      await note('repair-saved', { candidate, tests: cases.length })
      return { ...evidence, candidate }
    },
    async verify(evidence) {
      await note('verify-start', { candidate: evidence.candidate })
      await beforeVerify()
      if (await revision(dir, true) !== evidence.candidate) throw new Error('Candidate changed before verification')
      const after = await measureCoverage(dir, true)
      if (await revision(dir, true) !== evidence.candidate) throw new Error('Candidate changed during verification')
      const result = { ...evidence, after, status: after.passed ? 'passed-local' : 'failed-local' }
      await note('verified', result)
      return result
    },
    async onEvent(event) {
      if (event.kind === 'workflow.checkpointed') await writeAtomic(checkpointPath, event.checkpoint)
    },
  })

  const result = checkpoint
    ? await runner.resume(workflow, { input: checkpoint.state.input }, { checkpoint })
    : await runner.run(workflow, { input: { payload: '{}' } })
  if (result.status !== 'succeeded') {
    const failed = result.steps.find((step) => step.error)
    const detail = failed?.error ?? result.error ?? result.status
    throw new Error(`Local workflow failed: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
  }
  const output = JSON.parse(result.output.payload)
  await writeAtomic(join(dir, 'result.json'), output)
  return output
}

async function writeAtomic(path, value) {
  const temporary = `${path}.tmp`
  await writeFile(temporary, JSON.stringify(value, null, 2))
  await rename(temporary, path)
}
