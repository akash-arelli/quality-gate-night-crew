import { ToolRegistry, OmegaRuntime, AgentWorkflowRunner, defineWorkflow, inputStep, tool, toolStep, outputStep } from '@future-agi/omega-core'

export function createCrew({ scout, repair, verify, onEvent }) {
  const tools = new ToolRegistry()
  for (const [name, description, execute] of [
    ['scout', 'Read quality gate evidence', scout],
    ['repair', 'Prepare a candidate repair', repair],
    ['verify', 'Verify the candidate revision', verify],
  ]) {
    tools.register(tool({
      name,
      description,
      inputSchema: { payload: 'string' },
      execute: async ({ payload }) => ({ payload: JSON.stringify(await execute(JSON.parse(payload))) }),
    }))
  }

  const { workflow } = defineWorkflow({
    id: 'quality-gate-night-crew',
    name: 'Quality Gate Night Crew',
    steps: [
      inputStep(),
      toolStep('scout', 'scout', { arguments: { payload: '{{input.payload}}' } }),
      toolStep('repair', 'repair', { arguments: { payload: '{{nodes.scout.content.payload}}' } }),
      toolStep('verify', 'verify', { arguments: { payload: '{{nodes.repair.content.payload}}' } }),
      outputStep('finish', { inputFrom: 'nodes.verify.content' }),
    ],
  })

  const runner = new AgentWorkflowRunner({ runtime: new OmegaRuntime({ tools }), onEvent })
  return { runner, workflow }
}
