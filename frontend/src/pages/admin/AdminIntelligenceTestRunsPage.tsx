import { useCallback, useEffect, useState, type ReactElement } from 'react'

import { ApiError } from '../../api/client'
import {
  getIntelligenceTestRunDetail,
  listIntelligenceTestRuns,
  type IntelligenceTestRunDetail,
  type IntelligenceTestRunSummary,
} from '../../api/intelligenceTestRuns'
import { IntelligenceTestRunResults } from '../../components/admin/IntelligenceTestRunResults'
import { IntelligenceTestSafetyNotice } from '../../components/admin/IntelligenceTestSafetyNotice'
import { ErrorAlert } from '../../components/feedback/ErrorAlert'
import { InlineLoading } from '../../components/feedback/InlineLoading'
import { PageLayout } from '../../components/layout/PageLayout'

function formatTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleString()
  } catch {
    return iso
  }
}

export function AdminIntelligenceTestRunsPage(): ReactElement {
  const [runs, setRuns] = useState<IntelligenceTestRunSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)
  const [detail, setDetail] = useState<IntelligenceTestRunDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)

  const loadRuns = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await listIntelligenceTestRuns()
      setRuns(res.runs)
    } catch (err) {
      if (err instanceof ApiError) setError(err.message)
      else setError('Could not load past runs.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadRuns()
  }, [loadRuns])

  const openRun = async (runId: string) => {
    setSelectedRunId(runId)
    setDetail(null)
    setDetailError(null)
    setDetailLoading(true)
    try {
      const res = await getIntelligenceTestRunDetail(runId)
      setDetail(res)
    } catch (err) {
      if (err instanceof ApiError) setDetailError(err.message)
      else setDetailError('Could not load run detail.')
    } finally {
      setDetailLoading(false)
    }
  }

  return (
    <PageLayout title="Intelligence test runs">
      <IntelligenceTestSafetyNotice />
      {error ? <ErrorAlert message={error} /> : null}

      {loading ? <InlineLoading /> : null}

      {!loading && runs.length < 1 ? <p>No saved runs yet.</p> : null}

      {!loading && runs.length > 0 ? (
        <table style={{ width: '100%', marginBottom: '2rem', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th align="left">Started</th>
              <th align="left">Business</th>
              <th align="left">Country</th>
              <th align="left">Plan</th>
              <th align="left">Status</th>
              <th align="left">Stop step</th>
              <th align="left" />
            </tr>
          </thead>
          <tbody>
            {runs.map((run) => (
              <tr key={run.id}>
                <td>{formatTime(run.startedAt)}</td>
                <td>{run.formInputs?.businessName ?? '—'}</td>
                <td>{run.formInputs?.country ?? '—'}</td>
                <td>{run.planLevel}</td>
                <td>{run.state}</td>
                <td>{run.stopStep ?? '—'}</td>
                <td>
                  <button type="button" onClick={() => void openRun(run.id)}>
                    Open
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}

      {selectedRunId ? (
        <section>
          <h2>Run detail</h2>
          {detailLoading ? <InlineLoading /> : null}
          {detailError ? <ErrorAlert message={detailError} /> : null}
          {detail ? <IntelligenceTestRunResults detail={detail} /> : null}
        </section>
      ) : null}
    </PageLayout>
  )
}