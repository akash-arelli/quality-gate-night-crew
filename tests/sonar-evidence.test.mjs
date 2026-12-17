import { describe, expect, it, vi } from 'vitest'
import { readQualityGate } from '../src/sonar-evidence.mjs'

const expected = { sha: 'a'.repeat(40), pullRequest: 12, projectKey: 'parcel-demo' }
const evidence = { ...expected, ceTaskId: 'report-1' }
const task = { id: 'report-1', componentKey: 'parcel-demo', status: 'SUCCESS', analysisId: 'analysis-1' }
const response = (data) => Response.json(data)
const read = (fetcher, overrides) => readQualityGate({ evidence, expected, token: 'test', fetcher, ...overrides })

describe('SonarQube evidence', () => {
  it('does not request or accept analysis for a stale SHA, PR, or project', async () => {
    const fetcher = vi.fn()
    for (const change of [{ sha: 'b'.repeat(40) }, { pullRequest: 13 }, { projectKey: 'other' }]) {
      expect((await read(fetcher, { evidence: { ...evidence, ...change } })).status).toBe('unverified')
    }
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('waits for the same task while Compute Engine is processing it', async () => {
    const fetcher = vi.fn().mockResolvedValue(response({ task: { ...task, status: 'IN_PROGRESS' } }))
    await expect(read(fetcher)).resolves.toEqual({ status: 'pending', sha: expected.sha, taskId: task.id })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('requests the gate for the completed analysis ID and reports its failure condition', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(response({ task }))
      .mockResolvedValueOnce(response({
        projectStatus: { status: 'ERROR', conditions: [{ status: 'ERROR', metricKey: 'new_coverage' }] },
      }))
    await expect(read(fetcher)).resolves.toMatchObject({
      status: 'failed',
      sha: expected.sha,
      analysisId: task.analysisId,
      failedMetrics: ['new_coverage'],
    })
    expect(fetcher.mock.calls.map(([url]) => url.href)).toEqual([
      'https://sonarcloud.io/api/ce/task?id=report-1',
      'https://sonarcloud.io/api/qualitygates/project_status?analysisId=analysis-1',
    ])
    expect(fetcher.mock.calls[0][1].redirect).toBe('error')
  })

  it('accepts a green result only on a matching successful task', async () => {
    const ok = { projectStatus: { status: 'OK', conditions: [{ status: 'OK', metricKey: 'new_coverage' }] } }
    const good = vi.fn().mockResolvedValueOnce(response({ task })).mockResolvedValueOnce(response(ok))
    expect((await read(good)).status).toBe('passed')
    for (const change of [{ id: 'other' }, { componentKey: 'other' }, { status: 'FAILED' }, { analysisId: '' }]) {
      const bad = vi.fn().mockResolvedValueOnce(response({ task: { ...task, ...change } }))
      expect((await read(bad)).status).toBe('unverified')
      expect(bad).toHaveBeenCalledTimes(1)
    }
  })

  it('does not classify a missing or contradictory quality gate as a pass', async () => {
    for (const projectStatus of [
      { status: 'NONE', conditions: [] },
      { status: 'ERROR', conditions: [] },
      { status: 'OK', conditions: [{ status: 'ERROR', metricKey: 'new_coverage' }] },
    ]) {
      const fetcher = vi.fn().mockResolvedValueOnce(response({ task })).mockResolvedValueOnce(response({ projectStatus }))
      expect((await read(fetcher)).status).toBe('unverified')
    }
  })

  it('does not treat a transport failure as a gate result', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 503 }))
    await expect(read(fetcher)).rejects.toThrow('HTTP 503')
  })
})
