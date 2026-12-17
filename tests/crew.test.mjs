import { expect, it, vi } from 'vitest'
import { createCrew } from '../src/crew.mjs'

it('hands off in order and resumes verification without repeating completed roles', async () => {
  const scout = vi.fn(async (value) => ({ ...value, diagnosis: 'new_coverage' }))
  const repair = vi.fn(async (value) => ({ ...value, candidate: 'fixture-candidate' }))
  const verify = vi.fn(async (value) => ({ ...value, ready: true }))
  let saved
  const first = createCrew({
    scout, repair, verify,
    onEvent(event) {
      if (event.kind === 'workflow.checkpointed' &&
          event.checkpoint.completedNodeIds.includes('repair') &&
          event.checkpoint.nextNodeIds.includes('verify')) {
        saved = JSON.stringify(event.checkpoint)
      }
    },
  })

  const input = { payload: JSON.stringify({ issue: 12 }) }
  const original = await first.runner.run(first.workflow, { input })
  expect(original.status).toBe('succeeded')
  expect(saved).toBeDefined()

  const checkpoint = JSON.parse(saved)
  const next = createCrew({ scout, repair, verify })
  const resumed = await next.runner.resume(next.workflow, { input: checkpoint.state.input }, { checkpoint })

  expect(resumed.status).toBe('succeeded')
  expect(JSON.parse(resumed.output.payload)).toEqual({
    issue: 12, diagnosis: 'new_coverage', candidate: 'fixture-candidate', ready: true,
  })
  expect(scout).toHaveBeenCalledTimes(1)
  expect(repair).toHaveBeenCalledTimes(1)
  expect(verify).toHaveBeenCalledTimes(2)
})
