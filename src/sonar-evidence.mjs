const SONAR_CLOUD = 'https://sonarcloud.io'
const fullSha = /^[a-f0-9]{40}$/
const taskIdentifier = /^[\w-]{1,128}$/
const isIdentifier = (value) => typeof value === 'string' && taskIdentifier.test(value)

/**
 * Scanner metadata must come from the expected, trusted CI run, not from a PR comment
 * or from Sonar's latest-project result. `expected` comes from the current GitHub PR.
 */
export async function readQualityGate({ evidence, expected, token, fetcher = fetch }) {
  if (
    !fullSha.test(expected?.sha) ||
    !Number.isSafeInteger(expected?.pullRequest) ||
    expected.pullRequest < 1 ||
    typeof expected.projectKey !== 'string' ||
    !expected.projectKey ||
    evidence?.sha !== expected.sha ||
    evidence?.pullRequest !== expected.pullRequest ||
    evidence?.projectKey !== expected.projectKey ||
    !isIdentifier(evidence?.ceTaskId)
  ) {
    return { status: 'unverified', reason: 'scanner evidence does not match the requested PR revision' }
  }
  if (!token) throw new Error('SonarQube Cloud token is required for quality gate analysis')

  const taskResult = await getJson(fetcher, '/api/ce/task', { id: evidence.ceTaskId }, token)
  const task = taskResult?.task
  if (task?.id !== evidence.ceTaskId || task?.componentKey !== expected.projectKey) {
    return { status: 'unverified', reason: 'SonarQube task does not match scanner evidence' }
  }
  if (task.status === 'PENDING' || task.status === 'IN_PROGRESS') {
    return { status: 'pending', sha: expected.sha, taskId: task.id }
  }
  if (task.status !== 'SUCCESS' || !isIdentifier(task.analysisId)) {
    return { status: 'unverified', reason: 'SonarQube task did not produce a successful analysis' }
  }

  const gate = await getJson(fetcher, '/api/qualitygates/project_status', { analysisId: task.analysisId }, token)
  const result = gate?.projectStatus
  if (!['OK', 'ERROR'].includes(result?.status) || !Array.isArray(result.conditions)) {
    return { status: 'unverified', reason: 'SonarQube did not return a definitive quality gate' }
  }
  const failedMetrics = result.conditions.filter((condition) => condition?.status === 'ERROR').map((condition) => condition.metricKey)
  if (result.status === 'ERROR' && (!failedMetrics.length || failedMetrics.some((key) => !key))) {
    return { status: 'unverified', reason: 'SonarQube did not identify the failing gate conditions' }
  }
  if (result.status === 'OK' && failedMetrics.length) {
    return { status: 'unverified', reason: 'SonarQube gate and conditions disagree' }
  }
  return {
    status: result.status === 'OK' ? 'passed' : 'failed',
    sha: expected.sha,
    taskId: task.id,
    analysisId: task.analysisId,
    failedMetrics,
  }
}

async function getJson(fetcher, path, query, token) {
  const url = new URL(path, SONAR_CLOUD)
  url.search = new URLSearchParams(query)
  const response = await fetcher(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new Error(`SonarQube request failed with HTTP ${response.status}`)
  return response.json()
}
