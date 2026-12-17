import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const instructions = fileURLToPath(new URL('./local-repair-instructions.txt', import.meta.url))

export async function draftTest({ cwd, prompt, binary = process.env.TIRION_BIN ?? 'tirion' }) {
  const task = exec(binary, [
    '--mode', 'ask', '--access', 'manual', '--shell-sandbox', 'required', '--no-subagents',
    '--deny-tool', '*', '--instructions-file', instructions,
    '--prompt-permission-mode', 'fail-on-ask', '--reasoning-effort', 'off',
    '--max-model-requests', '3', '--timeout', '90', '--prompt', prompt,
  ], {
    cwd,
    env: { ...process.env, TIRION_OFFLINE: '1' },
    timeout: 100_000,
    maxBuffer: 1024 * 1024,
  })
  task.child.stdin?.end()
  let response
  try {
    response = await task
  } catch (error) {
    const detail = error.stderr?.trim().split('\n').slice(-2).join(' ')
    throw new Error(`Tirion failed (${error.code ?? error.signal ?? 'unknown'})${detail ? `: ${detail}` : ''}`)
  }
  const text = response.stdout.trim()
  if (!text) throw new Error('Tirion returned no test cases')
  return text
}