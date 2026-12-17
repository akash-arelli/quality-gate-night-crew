import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createCrew } from './crew.mjs'
import { getEvidence, getPull } from './github-evidence.mjs'
import { prepareRepair, publishRepair } from './live-repair.mjs'

export async function readRecord(dir, name) {
  try {
    return JSON.parse(await readFile(join(dir, `${name}.json`), 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

export async function writeRecord(dir, name, value) {
  const path = join(dir, `${name}.json`)
  await writeFile(`${path}.tmp`, JSON.stringify(value, null, 2))
  await rename(`${path}.tmp`, path)
}

export async function runLive({ root, dir, pull, afterPush = () => {} }) {
  await mkdir(dir, { recursive: true })
  const saved = (name) => readRecord(dir, name)
  const save = (name, value) => writeRecord(dir, name, value)
  const note = (event, details = {}) => appendFile(join(dir, 'events.jsonl'),
    `${JSON.stringify({ at: new Date().toISOString(), event, pr: pull.number, ...details })}\n`)
  const result = await saved('result')
  if (result) return result
  if (!(await saved('pull'))) await save('pull', pull)
  if ((await saved('pull')).sha !== pull.sha) throw new Error('Job input does not match the saved PR revision')
  const checkpoint = await saved('checkpoint')
  if (checkpoint) await note('resume', { next: checkpoint.nextNodeIds })

  const { runner, workflow } = createCrew({
    async scout() {
      const current = await getPull(pull.number)
      const before = current?.sha === pull.sha
        ? await getEvidence(current)
        : { status: 'needs-human', reason: 'PR head changed before repair' }
      await note('scout', { original: pull.sha, ...before })
      return { pull, before }
    },
    async repair(evidence) {
      if (evidence.before.status !== 'repairable') return evidence
      return { ...evidence, candidate: await prepareRepair({ root, dir, pull, note, saved, save, before: evidence.before }) }
    },
    async publish(evidence) {
      if (!evidence.candidate) return evidence
      const current = await getPull(pull.number)
      const matches = current?.branch === pull.branch && [pull.sha, evidence.candidate.sha].includes(current.sha)
      const disposition = matches
        ? await publishRepair({ root, dir, pull, candidate: evidence.candidate, afterPush })
        : 'changed'
      await note('publish', { disposition, candidate: evidence.candidate.sha })
      return { ...evidence, disposition }
    },
    async verify(evidence) {
      if (!evidence.candidate) return { ...evidence, status: evidence.before.status, reason: evidence.before.reason }
      if (evidence.disposition === 'changed') {
        return { ...evidence, status: 'needs-human', reason: 'PR head changed before publish' }
      }
      const deadline = Date.now() + 8 * 60_000
      while (Date.now() < deadline) {
        const current = await getPull(pull.number)
        const sha = evidence.candidate.sha
        if (!current || (current.sha !== pull.sha && current.sha !== sha)) {
          return { ...evidence, status: 'needs-human', reason: 'PR head changed during verification' }
        }
        if (current.sha === sha) {
          const after = await getEvidence(current)
          await note('verify-poll', { candidate: sha, ...after })
          if (after.status !== 'pending') {
            const covered = after.conditions?.some((condition) => condition.metricKey === 'new_coverage' && condition.status === 'OK')
            const ready = after.status === 'passed' && covered
            const reason = !covered && after.status === 'passed' ? 'New-code coverage was not evaluated' : after.reason
            return { ...evidence, after, status: ready ? 'ready' : 'needs-human', reason }
          }
        }
        await delay(20_000)
      }
      return { ...evidence, status: 'needs-human', reason: 'Timed out waiting for exact-commit quality gate' }
    },
    async onEvent(event) {
      if (event.kind === 'workflow.checkpointed') await save('checkpoint', event.checkpoint)
    },
  })

  const out = checkpoint
    ? await runner.resume(workflow, { input: checkpoint.state.input }, { checkpoint })
    : await runner.run(workflow, { input: { payload: '{}' } })
  if (out.status !== 'succeeded') {
    const failure = out.steps.find((step) => step.error)?.error
    const error = typeof failure === 'string' ? failure : JSON.stringify(failure ?? out.status)
    await note('error', { reason: error })
    const failed = { status: 'needs-human', reason: error, pull }
    await save('result', failed)
    return failed
  }
  const terminal = JSON.parse(out.output.payload)
  if (terminal.status === 'pending') {
    // Let the next poll scout again: no decision or repair was completed yet.
    await rename(join(dir, 'checkpoint.json'), join(dir, 'pending-checkpoint.json'))
  } else {
    await save('result', terminal)
  }
  await note('result', { status: terminal.status, reason: terminal.reason })
  return terminal
}
