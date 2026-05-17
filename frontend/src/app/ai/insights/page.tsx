'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { CardWatermark } from '@/components/ui/card-watermark'
import { Icons } from '@/components/ui/icons'
import { InsightCard, type Insight } from '@/components/ai/insights/InsightCard'
import { PatternCluster, type Pattern } from '@/components/ai/insights/PatternCluster'
import { ActionCard, type ActionItem } from '@/components/ai/insights/ActionCard'

// ─── Types ────────────────────────────────────────────────────────────────────

interface WorkflowRun {
  id: string
  workflowId: string
  workflowName: string
  status: 'running' | 'completed' | 'failed'
  createdAt: string
  updatedAt: string
  inputs: { name: string; value: string }[]
}

// ─── Supervity Fetcher ────────────────────────────────────────────────────────

async function fetchWorkflowRuns(): Promise<WorkflowRun[]> {
  const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8001'
  const res = await fetch(`${API_URL}/api/ai/workflows`, { cache: 'no-store' })
  if (!res.ok) throw new Error(`API error: ${res.status}`)
  const data = await res.json()
  console.log('RAW DATA:', JSON.stringify(data).slice(0, 200))  // add this
  return (data.workflowRuns ?? []) as WorkflowRun[]
}
// ─── Derivation helpers ───────────────────────────────────────────────────────

function durationSeconds(run: WorkflowRun): number {
  return (new Date(run.updatedAt).getTime() - new Date(run.createdAt).getTime()) / 1000
}

function deriveInsights(runs: WorkflowRun[]): Insight[] {
  const insights: Insight[] = []
  if (!runs.length) return insights

  const completed = runs.filter(r => r.status === 'completed')
  const failed    = runs.filter(r => r.status === 'failed')
  const running   = runs.filter(r => r.status === 'running')

  // ── Slow run anomaly ──────────────────────────────────────────────────────
  // Flag any completed run that took >90s (normal baseline is ~8–40s)
  const SLOW_THRESHOLD_S = 90
  const slowRuns = completed.filter(r => durationSeconds(r) > SLOW_THRESHOLD_S)
  if (slowRuns.length > 0) {
    const worst = slowRuns.reduce((a, b) => durationSeconds(a) > durationSeconds(b) ? a : b)
    const worstDur = Math.round(durationSeconds(worst))
    insights.push({
      id: 'live-anomaly-slow',
      type: 'anomaly',
      severity: 'warning',
      title: `${slowRuns.length} slow run${slowRuns.length > 1 ? 's' : ''} detected`,
      description: `${slowRuns.length} recent run${slowRuns.length > 1 ? 's' : ''} of "${worst.workflowName}" exceeded 90 seconds. The slowest took ${worstDur}s — well above the normal 8–40s baseline. This usually means a downstream API (e.g. Slack) responded slowly or the workflow hit a retry.`,
      data: { slow_runs: slowRuns.length, worst_duration_s: worstDur, workflow: worst.workflowName },
      suggested_action: "Check Slack API status and review that run's logs in Supervity",
      action_type: 'investigate',
      confidence: 0.93,
      created_at: new Date().toISOString(),
      is_demo: false,
    })
  }

  // ── Currently running ─────────────────────────────────────────────────────
  if (running.length > 0) {
    const r = running[0]
    const elapsedMin = Math.round((Date.now() - new Date(r.createdAt).getTime()) / 60000)
    insights.push({
      id: 'live-anomaly-running',
      type: 'anomaly',
      severity: elapsedMin > 2 ? 'warning' : 'info',
      title: `"${r.workflowName}" is currently running`,
      description: `A run has been active for ${elapsedMin} minute${elapsedMin !== 1 ? 's' : ''}. Typical runs finish in under 1 minute. This may be in-progress or stuck.`,
      data: { run_id: r.id, started: r.createdAt, elapsed_min: elapsedMin },
      suggested_action: 'Monitor in Supervity — if still running in 5 min, check for errors',
      action_type: 'investigate',
      confidence: 0.88,
      created_at: new Date().toISOString(),
      is_demo: false,
    })
  }

  // ── Failed runs ───────────────────────────────────────────────────────────
  if (failed.length > 0) {
    const names = [...new Set(failed.map(r => r.workflowName))].join(', ')
    insights.push({
      id: 'live-anomaly-failed',
      type: 'anomaly',
      severity: 'critical',
      title: `${failed.length} failed run${failed.length > 1 ? 's' : ''} in latest batch`,
      description: `Failed workflows: ${names}. Failures break the automation chain and need immediate attention.`,
      data: { failed_count: failed.length, workflows: names },
      suggested_action: 'Open Supervity and inspect the failed run logs',
      action_type: 'investigate',
      confidence: 0.99,
      created_at: new Date().toISOString(),
      is_demo: false,
    })
  }

  // ── High frequency pattern ────────────────────────────────────────────────
  // Group by workflow name, find most active
  const byWorkflow: Record<string, WorkflowRun[]> = {}
  runs.forEach(r => {
    byWorkflow[r.workflowName] = byWorkflow[r.workflowName] ?? []
    byWorkflow[r.workflowName].push(r)
  })
  const [topName, topRuns] = Object.entries(byWorkflow)
    .sort((a, b) => b[1].length - a[1].length)[0]

  // Estimate interval from two consecutive runs
  const sorted = [...topRuns].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  )
  let intervalLabel = 'frequently'
  if (sorted.length >= 2) {
    const gapS = (new Date(sorted[1].createdAt).getTime() - new Date(sorted[0].createdAt).getTime()) / 1000
    if (gapS < 60)        intervalLabel = `every ~${Math.round(gapS)}s`
    else if (gapS < 3600) intervalLabel = `every ~${Math.round(gapS / 60)}min`
    else                   intervalLabel = `every ~${Math.round(gapS / 3600)}h`
  }

  insights.push({
    id: 'live-pattern-freq',
    type: 'pattern',
    severity: 'info',
    title: `"${topName}" runs ${intervalLabel} — ${topRuns.length} times in this batch`,
    description: `This is your most active workflow. It accounts for ${topRuns.length} of ${runs.length} recent runs. High-frequency polling is normal but worth monitoring for rate limits or cost.`,
    data: { workflow: topName, count: topRuns.length, interval: intervalLabel },
    suggested_action: 'Confirm the polling interval matches your expected schedule in Supervity',
    action_type: 'investigate',
    confidence: 0.91,
    created_at: new Date().toISOString(),
    is_demo: false,
  })

  // ── All healthy ───────────────────────────────────────────────────────────
  if (failed.length === 0 && slowRuns.length === 0) {
    insights.push({
      id: 'live-rec-healthy',
      type: 'recommendation',
      severity: 'info',
      title: 'All workflows are healthy',
      description: `${completed.length} of ${runs.length} recent runs completed successfully with no failures or slowdowns detected. Your automations are running as expected.`,
      data: { completed: completed.length, total: runs.length },
      suggested_action: 'No action needed — keep monitoring',
      action_type: 'investigate',
      confidence: 0.97,
      created_at: new Date().toISOString(),
      is_demo: false,
    })
  }

  return insights
}

function derivePatterns(runs: WorkflowRun[]): Pattern[] {
  if (!runs.length) return []

  const byWorkflow: Record<string, WorkflowRun[]> = {}
  runs.forEach(r => {
    byWorkflow[r.workflowName] = byWorkflow[r.workflowName] ?? []
    byWorkflow[r.workflowName].push(r)
  })

  return Object.entries(byWorkflow).map(([name, wRuns]) => {
    const completed   = wRuns.filter(r => r.status === 'completed').length
    const failed      = wRuns.filter(r => r.status === 'failed').length
    const running     = wRuns.filter(r => r.status === 'running').length
    const successRate = wRuns.length ? completed / wRuns.length : 0

    const sorted = [...wRuns].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    )
    let frequency: Pattern['frequency'] = 'ongoing'
    if (sorted.length >= 2) {
      const gapMs = new Date(sorted[1].createdAt).getTime() - new Date(sorted[0].createdAt).getTime()
      if (gapMs < 2 * 60 * 1000)  frequency = 'daily'    // < 2 min gap → high-freq / daily
      else if (gapMs < 60 * 60 * 1000) frequency = 'weekly'
      else frequency = 'monthly'
    }

    const avgDur = wRuns
      .filter(r => r.status === 'completed')
      .reduce((sum, r) => sum + durationSeconds(r), 0) / (completed || 1)

    return {
      name,
      frequency,
      confidence: Math.round(successRate * 100) / 100,
      sample_size: wRuns.length,
      description: `${wRuns.length} runs — ${completed} completed, ${failed} failed, ${running} running · avg duration ${Math.round(avgDur)}s`,
      is_demo: false,
    }
  })
}

function deriveActions(runs: WorkflowRun[]): ActionItem[] {
  const actions: ActionItem[] = []
  if (!runs.length) return actions

  // Stuck running runs
  runs
    .filter(r => r.status === 'running')
    .forEach(r => {
      const elapsedMin = Math.round((Date.now() - new Date(r.createdAt).getTime()) / 60000)
      if (elapsedMin >= 2) {
        actions.push({
          title: `Check stuck run: "${r.workflowName}" (${elapsedMin}m)`,
          priority: 'high',
          estimated_impact: 'Prevent blocked automation chain',
          action_type: 'investigate',
          action_config: { run_id: r.id },
          is_demo: false,
        })
      }
    })

  // Failed workflows
  const failedNames = [...new Set(runs.filter(r => r.status === 'failed').map(r => r.workflowName))]
  failedNames.forEach(name => {
    actions.push({
      title: `Fix failing workflow: "${name}"`,
      priority: 'critical',
      estimated_impact: 'Restore full automation reliability',
      action_type: 'investigate',
      action_config: { workflow_name: name },
      is_demo: false,
    })
  })

  // Slow runs — suggest reviewing schedule
  const SLOW_THRESHOLD_S = 90
  const slowNames = [
    ...new Set(
      runs
        .filter(r => r.status === 'completed' && durationSeconds(r) > SLOW_THRESHOLD_S)
        .map(r => r.workflowName)
    ),
  ]
  slowNames.forEach(name => {
    actions.push({
      title: `Review slow runs for "${name}"`,
      priority: 'high',
      estimated_impact: 'Improve reliability and reduce timeout risk',
      action_type: 'investigate',
      action_config: { workflow_name: name },
      is_demo: false,
    })
  })

  return actions
}

// ─── Static config ────────────────────────────────────────────────────────────

const tabs = [
  { id: 'summary',  label: 'Summary',  icon: Icons.activity },
  { id: 'patterns', label: 'Patterns', icon: Icons.layers   },
  { id: 'actions',  label: 'Actions',  icon: Icons.zap      },
]

const containerVariants = {
  hidden:  { opacity: 0 },
  visible: { opacity: 1, transition: { staggerChildren: 0.1 } },
}
const itemVariants = {
  hidden:  { opacity: 0, y: 20 },
  visible: { opacity: 1, y: 0  },
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function AIInsightsPage() {
  const [activeTab, setActiveTab] = useState('summary')
  const [insights, setInsights]   = useState<Insight[]>([])
  const [patterns, setPatterns]   = useState<Pattern[]>([])
  const [actions,  setActions]    = useState<ActionItem[]>([])
  const [isLoading,   setIsLoading]   = useState(true)
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [totalRuns, setTotalRuns] = useState<number>(0)
  const router = useRouter()

  const loadData = useCallback(async () => {
    setIsLoading(true)
    setError(null)
    try {
      const runs = await fetchWorkflowRuns()
      console.log('RUNS:', runs.length, runs[0]) 
      setTotalRuns(runs.length)
      setInsights(deriveInsights(runs))
      setPatterns(derivePatterns(runs))
      setActions(deriveActions(runs))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load data')
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => { loadData() }, [loadData])

  const handleAnalyze = async () => {
    setIsAnalyzing(true)
    await loadData()
    setIsAnalyzing(false)
  }

  const handleInsightAction = useCallback(async (insight: Insight) => {
    switch (insight.action_type) {
      case 'create_policy':
        router.push('/ai/policies?tab=create-with-ai')
        break
      default:
        router.push('/workbench')
    }
  }, [router])

  const handleDismissInsight = useCallback((id: string) => {
    setInsights(prev => prev.filter(i => i.id !== id))
  }, [])

  const handleApplyAction = useCallback(async (action: ActionItem) => {
    switch (action.action_type) {
      case 'create_policy':
        router.push('/ai/policies?tab=create-with-ai')
        break
      default:
        router.push('/workbench')
    }
  }, [router])

  const criticalCount = insights.filter(i => i.severity === 'critical').length
  const warningCount  = insights.filter(i => i.severity === 'warning').length
  const infoCount     = insights.filter(i => i.severity === 'info').length

  return (
    <motion.div
      className="space-y-6"
      variants={containerVariants}
      initial="hidden"
      animate="visible"
    >
      {/* Header */}
      <motion.div variants={itemVariants} className="flex items-center justify-between">
        <div>
          <h1 className="text-display-3 font-bold tracking-tight text-brand-navy lg:text-display-2">
            AI Insights
          </h1>
          <p className="mt-2 text-lg text-muted-foreground">
            Live analysis from your Supervity workflow runs.
            {totalRuns > 0 && (
              <span className="ml-1 text-sm text-muted-foreground/70">
                ({totalRuns} runs analysed)
              </span>
            )}
          </p>
        </div>
        <Button variant="gradient" onClick={handleAnalyze} disabled={isAnalyzing}>
          {isAnalyzing ? (
            <><Icons.loader className="mr-2 h-4 w-4 animate-spin" />Analyzing...</>
          ) : (
            <><Icons.sparkles className="mr-2 h-4 w-4" strokeWidth={1.5} />Refresh</>
          )}
        </Button>
      </motion.div>

      {/* Error banner */}
      {error && (
        <motion.div
          variants={itemVariants}
          className="rounded-lg border border-red-200 bg-red-50 p-4"
        >
          <div className="flex items-start gap-3">
            <Icons.alertCircle className="h-5 w-5 text-red-600 mt-0.5" />
            <div>
              <p className="font-medium text-red-900">Could not load Supervity data</p>
              <p className="text-sm text-red-700 mt-1">{error}</p>
              <p className="text-sm text-red-600 mt-1">
                Make sure <code className="font-mono text-xs">NEXT_PUBLIC_SUPERVITY_TOKEN</code> is set in <code className="font-mono text-xs">.env.local</code>.
              </p>
            </div>
          </div>
        </motion.div>
      )}

      {/* Stats Cards */}
      <motion.div variants={itemVariants} className="grid gap-4 sm:grid-cols-3">
        <Card className="relative overflow-hidden">
          <CardWatermark opacity={2} scale={0.8} />
          <CardContent className="relative z-10 flex items-center gap-4 py-6">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-red-100">
              <Icons.alertCircle className="h-6 w-6 text-red-600" strokeWidth={1.5} />
            </div>
            <div>
              <p className="text-2xl font-bold text-brand-navy">{criticalCount}</p>
              <p className="text-sm text-muted-foreground">Critical Issues</p>
            </div>
          </CardContent>
        </Card>

        <Card className="relative overflow-hidden">
          <CardWatermark opacity={2} scale={0.8} />
          <CardContent className="relative z-10 flex items-center gap-4 py-6">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-100">
              <Icons.alertTriangle className="h-6 w-6 text-amber-600" strokeWidth={1.5} />
            </div>
            <div>
              <p className="text-2xl font-bold text-brand-navy">{warningCount}</p>
              <p className="text-sm text-muted-foreground">Warnings</p>
            </div>
          </CardContent>
        </Card>

        <Card className="relative overflow-hidden">
          <CardWatermark opacity={2} scale={0.8} />
          <CardContent className="relative z-10 flex items-center gap-4 py-6">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-100">
              <Icons.lightbulb className="h-6 w-6 text-blue-600" strokeWidth={1.5} />
            </div>
            <div>
              <p className="text-2xl font-bold text-brand-navy">{infoCount + patterns.length}</p>
              <p className="text-sm text-muted-foreground">Recommendations</p>
            </div>
          </CardContent>
        </Card>
      </motion.div>

      {/* Tab Navigation */}
      <motion.div variants={itemVariants}>
        <div className={cn(
          'inline-flex items-center gap-1 rounded-xl p-1',
          'bg-white/50 border border-border/50 backdrop-blur-sm'
        )}>
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id
            const Icon = tab.icon
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  'relative flex items-center gap-2 rounded-lg px-4 py-2.5',
                  'text-sm font-medium transition-all duration-200',
                  'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-cornflower/50',
                  isActive
                    ? 'text-white'
                    : 'text-muted-foreground hover:text-foreground hover:bg-white/50'
                )}
              >
                {isActive && (
                  <motion.div
                    layoutId="activeInsightTab"
                    className="absolute inset-0 rounded-lg bg-brand-navy shadow-soft"
                    transition={{ type: 'spring', stiffness: 400, damping: 30 }}
                  />
                )}
                <span className="relative z-10 flex items-center gap-2">
                  <Icon className="h-4 w-4" strokeWidth={1.5} />
                  <span className="hidden sm:inline">{tab.label}</span>
                </span>
              </button>
            )
          })}
        </div>
      </motion.div>

      {/* Tab Content */}
      <AnimatePresence mode="wait">
        <motion.div
          key={activeTab}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0  }}
          exit={{ opacity: 0, y: -10   }}
          transition={{ duration: 0.2  }}
        >
          {isLoading ? (
            <div className="flex items-center justify-center py-12">
              <Icons.loader className="h-8 w-8 animate-spin text-brand-cornflower" />
            </div>
          ) : (
            <>
              {activeTab === 'summary' && (
                <Card className="relative overflow-hidden">
                  <CardWatermark opacity={2} scale={1} />
                  <CardHeader className="relative z-10">
                    <CardTitle>All Insights</CardTitle>
                    <CardDescription>
                      {insights.length} insights derived from your latest Supervity workflow runs.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="relative z-10 space-y-4">
                    {insights.length === 0 ? (
                      <div className="flex flex-col items-center justify-center py-12 text-center">
                        <div className={cn(
                          'mb-4 flex h-16 w-16 items-center justify-center rounded-2xl',
                          'bg-gradient-to-br from-brand-cornflower/20 to-brand-purple/20'
                        )}>
                          <Icons.lightbulb className="h-8 w-8 text-brand-cornflower" strokeWidth={1.5} />
                        </div>
                        <h3 className="font-display text-lg font-semibold text-brand-navy">
                          No insights yet
                        </h3>
                        <p className="mt-1 max-w-sm text-sm text-muted-foreground">
                          Click Refresh to pull the latest run data from Supervity.
                        </p>
                        <Button variant="gradient" className="mt-6" onClick={handleAnalyze} disabled={isAnalyzing}>
                          <Icons.sparkles className="mr-2 h-4 w-4" strokeWidth={1.5} />
                          Refresh
                        </Button>
                      </div>
                    ) : (
                      insights.map(insight => (
                        <InsightCard
                          key={insight.id}
                          insight={insight}
                          onAction={handleInsightAction}
                          onDismiss={handleDismissInsight}
                        />
                      ))
                    )}
                  </CardContent>
                </Card>
              )}

              {activeTab === 'patterns' && (
                <Card className="relative overflow-hidden">
                  <CardWatermark opacity={2} scale={1} />
                  <CardHeader className="relative z-10">
                    <CardTitle>Detected Patterns</CardTitle>
                    <CardDescription>
                      Recurring behaviours and trends across your workflow runs.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="relative z-10">
                    <PatternCluster patterns={patterns} />
                  </CardContent>
                </Card>
              )}

              {activeTab === 'actions' && (
                <Card className="relative overflow-hidden">
                  <CardWatermark opacity={2} scale={1} />
                  <CardHeader className="relative z-10">
                    <CardTitle>Recommended Actions</CardTitle>
                    <CardDescription>
                      Things worth fixing or monitoring based on your live run data.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="relative z-10 space-y-3">
                    {actions.length === 0 ? (
                      <div className="flex flex-col items-center justify-center py-12 text-center">
                        <div className={cn(
                          'mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-muted/50'
                        )}>
                          <Icons.zap className="h-6 w-6 text-muted-foreground" strokeWidth={1.5} />
                        </div>
                        <p className="text-sm text-muted-foreground">
                          No actions needed — everything looks healthy.
                        </p>
                      </div>
                    ) : (
                      actions.map((action, idx) => (
                        <ActionCard key={idx} action={action} onApply={handleApplyAction} />
                      ))
                    )}
                  </CardContent>
                </Card>
              )}
            </>
          )}
        </motion.div>
      </AnimatePresence>
    </motion.div>
  )
}