import { describe, expect, it } from 'vitest'
import { evaluateEvidence } from '../src/live-evidence.mjs'

const pull = { sha: 'a'.repeat(40), number: 12, projectKey: 'parcel-demo' }
const run = { event: 'pull_request', head_sha: pull.sha, status: 'completed', testConclusion: 'success' }
const evidence = { sha: pull.sha, pullRequest: pull.number, projectKey: pull.projectKey, analysisId: 'analysis-1' }
const coverage = { status: 'ERROR', metricKey: 'new_coverage' }
const gate = { status: 'ERROR', conditions: [coverage] }
const check = (overrides = {}) => evaluateEvidence({ pull, run, evidence, gate, ...overrides })

describe('Live gate policy', () => {
  it('only repairs a coverage-only failure on the verified revision', () => {
    expect(check()).toMatchObject({ status: 'repairable', failedMetrics: ['new_coverage'] })
    expect(check({ gate: { ...gate, conditions: [coverage, { status: 'ERROR', metricKey: 'new_reliability_rating' }] } }))
      .toMatchObject({ status: 'needs-human' })
  })

  it('does not trust a stale run, stale scan, another PR, or another project', () => {
    expect(check({ run: { ...run, head_sha: 'b'.repeat(40) } }).status).toBe('needs-human')
    for (const change of [{ sha: 'b'.repeat(40) }, { pullRequest: 13 }, { projectKey: 'other' }, { analysisId: '' }]) {
      expect(check({ evidence: { ...evidence, ...change } }).status).toBe('needs-human')
    }
  })

  it('waits for the workflow and rejects missing or failed tests', () => {
    expect(check({ run: { ...run, status: 'in_progress' } }).status).toBe('pending')
    for (const testConclusion of [null, 'failure', 'cancelled']) {
      expect(check({ run: { ...run, testConclusion } }).status).toBe('needs-human')
    }
  })

  it('accepts a green gate only with valid and consistent evidence', () => {
    expect(check({ gate: { status: 'OK', conditions: [{ ...coverage, status: 'OK' }] } }).status).toBe('passed')
    for (const unexpected of [{ status: 'OK', conditions: [coverage] }, { status: 'OK' }, { status: 'NONE', conditions: [] }]) {
      expect(check({ gate: unexpected }).status).toBe('needs-human')
    }
  })
})
