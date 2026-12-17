export function evaluateEvidence({ pull, run, evidence, gate }) {
  if (!pull?.sha || run?.event !== 'pull_request' || run.head_sha !== pull.sha) {
    return { status: 'needs-human', reason: 'GitHub run does not match the PR revision' }
  }

  if (run.status !== 'completed') {
    return { status: 'pending', reason: 'Waiting for PR workflow' }
  }

  if (run.testConclusion !== 'success') {
    return { status: 'needs-human', reason: 'Tests did not pass' }
  }
  if (evidence?.sha !== pull.sha || evidence.pullRequest !== pull.number ||
      evidence.projectKey !== pull.projectKey || !evidence.analysisId) {
    return { status: 'needs-human', reason: 'Scanner task does not match the PR revision' }
  }
  if (!Array.isArray(gate?.conditions) || gate.conditions.some((item) =>
    typeof item?.metricKey !== 'string' || !['OK', 'ERROR', 'NO_VALUE'].includes(item.status))) {
    return { status: 'needs-human', reason: 'SonarQube gate conditions are invalid' }
  }
  const failedMetrics = gate.conditions.filter(({ status }) => status === 'ERROR').map(({ metricKey }) => metricKey)
  if (gate.status === 'OK' && failedMetrics.length === 0) {
    return { status: 'passed', reason: 'Tests and SonarQube passed for this revision' }
  }
  if (gate.status === 'ERROR' && failedMetrics.length === 1 && failedMetrics[0] === 'new_coverage') {
    return { status: 'repairable', reason: 'Only new-code coverage failed', failedMetrics }
  }

  return { status: 'needs-human', reason: 'SonarQube gate is failing outside the coverage-only repair policy', failedMetrics }
}