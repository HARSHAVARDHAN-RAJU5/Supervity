'use client'

import { useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Icons } from '@/components/ui/icons'
import { apiClient, WorkbenchException } from '@/lib/api-client'
import { cn } from '@/lib/utils'

// ── Types ──────────────────────────────────────────────────────────────────

type Severity = 'red' | 'orange' | 'yellow' | 'blue'
type Filter   = 'All' | 'Critical' | 'Pending Approval' | 'Info'

const FILTERS: Filter[] = ['All', 'Critical', 'Pending Approval', 'Info']

interface ActivityRun {
  id: string
  stepId: string
  stepName: string
  stepDescription: string
  status: string
  outputs: {
    displayData?: { html?: string }
    output?: string
    error?: string
  }
  createdAt: string
  completedAt: string
  errorDetails: unknown
  attempt: number
}

interface WorkflowRun {
  id: string
  workflowId: string
  status: string
  activityRuns: ActivityRun[]
}

// ── Severity config ────────────────────────────────────────────────────────

const severityConfig: Record<
  Severity,
  { badge: string; border: string; dot: string; iconColor: string; iconBg: string }
> = {
  red: {
    badge:     'bg-red-100 text-red-700 border border-red-200',
    border:    'border-l-red-500',
    dot:       'bg-red-500',
    iconColor: 'text-red-500',
    iconBg:    'bg-red-50',
  },
  orange: {
    badge:     'bg-orange-100 text-orange-700 border border-orange-200',
    border:    'border-l-orange-400',
    dot:       'bg-orange-400',
    iconColor: 'text-orange-500',
    iconBg:    'bg-orange-50',
  },
  yellow: {
    badge:     'bg-amber-100 text-amber-700 border border-amber-200',
    border:    'border-l-amber-400',
    dot:       'bg-amber-400',
    iconColor: 'text-amber-500',
    iconBg:    'bg-amber-50',
  },
  blue: {
    badge:     'bg-blue-100 text-blue-700 border border-blue-200',
    border:    'border-l-blue-500',
    dot:       'bg-blue-500',
    iconColor: 'text-blue-500',
    iconBg:    'bg-blue-50',
  },
}

const severityIcon: Record<Severity, React.ElementType> = {
  red:    Icons.alertCircle,
  orange: Icons.alertTriangle,
  yellow: Icons.alertTriangle,
  blue:   Icons.sparkles,
}

// ── Helpers ────────────────────────────────────────────────────────────────

function filterItems(items: WorkbenchException[], f: Filter): WorkbenchException[] {
  if (f === 'Critical')         return items.filter(e => e.severity === 'red')
  if (f === 'Pending Approval') return items.filter(e =>
    e.type === 'PATTERN APPROVAL' || e.type === 'UNSUBSCRIBE CONFIRM')
  if (f === 'Info')             return items.filter(e => e.severity === 'blue')
  return items
}

function durationMs(start: string, end: string): string {
  const ms = new Date(end).getTime() - new Date(start).getTime()
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

function stepIcon(status: string) {
  if (status === 'completed') return '✅'
  if (status === 'failed')    return '❌'
  if (status === 'running')   return '⏳'
  return '⚪'
}

// ── Summary bar ────────────────────────────────────────────────────────────

function SummaryBar({ exceptions }: { exceptions: WorkbenchException[] }) {
  const stats = [
    { label: 'Total',            value: exceptions.length,                                       cls: 'text-brand-navy'  },
    { label: 'Critical',         value: exceptions.filter(e => e.severity === 'red').length,     cls: 'text-red-600'     },
    { label: 'Pending Approval', value: exceptions.filter(e =>
        e.type === 'PATTERN APPROVAL' || e.type === 'UNSUBSCRIBE CONFIRM').length,               cls: 'text-amber-600'   },
    { label: 'Resolved',         value: 0,                                                       cls: 'text-emerald-600' },
  ]
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      {stats.map(s => (
        <Card key={s.label}>
          <CardContent className="p-4">
            <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">{s.label}</p>
            <p className={cn('mt-1 text-3xl font-bold', s.cls)}>{s.value}</p>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}

// ── Pipeline Trace panel ───────────────────────────────────────────────────

function PipelineTrace({ workflowRun }: { workflowRun: WorkflowRun }) {
  const [expanded, setExpanded] = useState<string | null>(null)
  const runs = workflowRun.activityRuns ?? []

  const totalMs = runs.reduce((acc, r) => {
    return acc + (new Date(r.completedAt).getTime() - new Date(r.createdAt).getTime())
  }, 0)

  return (
    <Card className="overflow-hidden">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-base">
            <Icons.activity className="h-4 w-4 text-brand-cornflower" strokeWidth={1.5} />
            Pipeline Trace
          </CardTitle>
          <div className="flex items-center gap-3">
            <span className={cn(
              'rounded-full px-3 py-1 text-xs font-semibold',
              workflowRun.status === 'completed'
                ? 'bg-emerald-50 text-emerald-700'
                : 'bg-red-50 text-red-700'
            )}>
              {workflowRun.status}
            </span>
            <span className="text-xs text-muted-foreground">
              {runs.length} steps · {(totalMs / 1000).toFixed(1)}s total
            </span>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-0 pt-0">
        {/* Timeline */}
        <div className="relative">
          {runs.map((run, i) => {
            const isLast     = i === runs.length - 1
            const isExpanded = expanded === run.id
            const duration   = run.completedAt ? durationMs(run.createdAt, run.completedAt) : '—'
            const outputText = run.outputs?.output?.trim() || ''
            const hasOutput  = outputText.length > 0

            return (
              <div key={run.id} className="relative flex gap-4">
                {/* Timeline line */}
                <div className="flex flex-col items-center">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-border bg-card text-sm shadow-sm">
                    {stepIcon(run.status)}
                  </div>
                  {!isLast && <div className="w-0.5 flex-1 bg-border/60 my-1" />}
                </div>

                {/* Content */}
                <div className={cn('flex-1 pb-4', isLast && 'pb-0')}>
                  <button
                    onClick={() => hasOutput && setExpanded(isExpanded ? null : run.id)}
                    className={cn(
                      'w-full rounded-xl border border-border/60 bg-muted/20 p-3 text-left transition-colors',
                      hasOutput && 'hover:bg-muted/40 cursor-pointer',
                      !hasOutput && 'cursor-default',
                      isExpanded && 'bg-muted/40',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-brand-navy">{run.stepName}</span>
                          <span className={cn(
                            'rounded-full px-2 py-0.5 text-[10px] font-semibold',
                            run.status === 'completed' ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'
                          )}>
                            {run.status}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-muted-foreground">{run.stepDescription}</p>
                      </div>
                      <div className="shrink-0 text-right">
                        <span className="text-xs font-mono text-muted-foreground">{duration}</span>
                        {hasOutput && (
                          <div className="mt-1 text-xs text-muted-foreground/60">
                            {isExpanded ? '▲ hide' : '▼ show'}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Expanded output */}
                    <AnimatePresence>
                      {isExpanded && hasOutput && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.2 }}
                          className="overflow-hidden"
                        >
                          <div className="mt-3 rounded-lg border border-border/40 bg-background p-3">
                            <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground mb-2">
                              Agent Output
                            </p>
                            <pre className="whitespace-pre-wrap font-mono text-xs text-foreground leading-relaxed">
                              {outputText}
                            </pre>
                            {run.outputs?.error && (
                              <p className="mt-2 text-xs text-red-600 font-mono">{run.outputs.error}</p>
                            )}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      </CardContent>
    </Card>
  )
}

// ── Exception card ─────────────────────────────────────────────────────────

function ExceptionCard({
  item,
  onAction,
}: {
  item: WorkbenchException
  onAction: (id: string | number, action: string) => void
}) {
  const sev          = (item.severity ?? 'yellow') as Severity
  const cfg          = severityConfig[sev] ?? severityConfig.yellow
  const SeverityIcon = severityIcon[sev] ?? Icons.alertTriangle

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: 60, transition: { duration: 0.28 } }}
      whileHover={{ y: -2 }}
    >
      <Card className={cn('group border-l-4 transition-shadow duration-300 hover:shadow-md', cfg.border)}>
        <CardContent className="p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className={cn(
                  'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider',
                  cfg.badge
                )}>
                  <span className={cn('h-1.5 w-1.5 rounded-full', cfg.dot)} />
                  {item.type}
                </span>
                <span className="inline-flex items-center gap-1 rounded-md border border-border/50 bg-muted/40 px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                  <Icons.bot className="h-2.5 w-2.5" strokeWidth={1.5} />
                  {item.source}
                </span>
                {item.clientId && (
                  <span className={cn(
                    'inline-flex items-center rounded-md px-2 py-0.5 font-mono text-[10px] font-medium',
                    item.clientId === 'CLT-PENDING'
                      ? 'bg-amber-50 text-amber-600'
                      : 'bg-muted/60 text-brand-navy'
                  )}>
                    {item.clientId}
                  </span>
                )}
              </div>
              <p className="text-sm font-medium leading-snug text-foreground">{item.description}</p>
              <p className="flex items-center gap-1 text-xs text-muted-foreground">
                <Icons.clock className="h-3 w-3" strokeWidth={1.5} />
                {item.timestamp || '—'}
              </p>
            </div>
            <div className="flex shrink-0 flex-row items-center gap-2 sm:flex-col sm:items-end">
              <div className={cn('hidden rounded-xl p-2 sm:flex', cfg.iconBg)}>
                <SeverityIcon className={cn('h-4 w-4', cfg.iconColor)} strokeWidth={1.75} />
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" className="h-8 px-3 text-xs" onClick={() => onAction(item.id, item.primaryAction)}>
                  {item.primaryAction}
                </Button>
                <Button size="sm" variant="outline" className="h-8 px-3 text-xs" onClick={() => onAction(item.id, item.secondaryAction)}>
                  {item.secondaryAction}
                </Button>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </motion.div>
  )
}

// ── Run workflow panel ─────────────────────────────────────────────────────

function RunPanel({
  onResult,
}: {
  onResult: (exceptions: WorkbenchException[], workflowRun: WorkflowRun | null) => void
}) {
  const [email, setEmail]     = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError]     = useState<string | null>(null)

  async function handleRun() {
    if (!email) return
    setLoading(true)
    setError(null)
    try {
      const { exceptions, result } = await apiClient.chat(email)
      // Extract workflowRun from result
      const workflowRun = (result as { workflowRun?: WorkflowRun })?.workflowRun ?? null
      onResult(exceptions, workflowRun)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Workflow call failed')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Icons.sparkles className="h-5 w-5 text-brand-cornflower" strokeWidth={1.5} />
          Run Workflow
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Enter a target contact email to execute the Supervity pipeline and inspect the agent trace.
        </p>
        <div className="flex gap-3">
          <input
            type="email"
            placeholder="target@company.com"
            value={email}
            onChange={e => setEmail(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && handleRun()}
            className="flex-1 rounded-lg border border-border bg-background px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-cornflower"
          />
          <Button onClick={handleRun} disabled={loading || !email} variant="gradient">
            {loading ? 'Running…' : 'Run'}
            <Icons.arrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ── Page ───────────────────────────────────────────────────────────────────

export default function WorkbenchPage() {
  const [exceptions,   setExceptions]   = useState<WorkbenchException[]>([])
  const [workflowRun,  setWorkflowRun]  = useState<WorkflowRun | null>(null)
  const [activeFilter, setActiveFilter] = useState<Filter>('All')
  const [toast,        setToast]        = useState<string | null>(null)
  const [hasRun,       setHasRun]       = useState(false)

  const showToast = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(null), 2800)
  }

  const handleAction = (id: string | number, action: string) => {
    setExceptions(prev => prev.filter(e => e.id !== id))
    showToast(`"${action}" applied successfully.`)
  }

  const handleResult = (excs: WorkbenchException[], wr: WorkflowRun | null) => {
    setExceptions(excs)
    setWorkflowRun(wr)
    setHasRun(true)
    setActiveFilter('All')
  }

  const filtered = filterItems(exceptions, activeFilter)

  const filterCounts: Record<Filter, number> = {
    All:                exceptions.length,
    Critical:           exceptions.filter(e => e.severity === 'red').length,
    'Pending Approval': exceptions.filter(e =>
      e.type === 'PATTERN APPROVAL' || e.type === 'UNSUBSCRIBE CONFIRM').length,
    Info:               exceptions.filter(e => e.severity === 'blue').length,
  }

  return (
    <motion.div
      className="space-y-8"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4 }}
    >
      {/* Header */}
      <div>
        <h1 className="text-display-3 font-bold tracking-tight text-brand-navy">
          Exception Queue
        </h1>
        <p className="mt-2 text-lg text-muted-foreground">
          AI pipeline interruptions requiring human review · Live agent trace included.
        </p>
      </div>

      {/* Run workflow */}
      <RunPanel onResult={handleResult} />

      {/* After run: summary + two-col layout */}
      {hasRun && (
        <motion.div
          className="space-y-6"
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
        >
          <SummaryBar exceptions={exceptions} />

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Left: Exception queue */}
            <Card>
              <CardHeader>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <CardTitle className="flex items-center gap-2">
                    <Icons.alertCircle className="h-5 w-5 text-brand-cornflower" strokeWidth={1.5} />
                    Live Queue
                    {exceptions.length > 0 && (
                      <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-red-500 text-[10px] font-bold text-white">
                        {exceptions.length}
                      </span>
                    )}
                  </CardTitle>
                  <div className="flex flex-wrap gap-2">
                    {FILTERS.map(f => (
                      <button
                        key={f}
                        onClick={() => setActiveFilter(f)}
                        className={cn(
                          'rounded-lg border px-3 py-1.5 text-xs font-medium transition-all duration-200',
                          activeFilter === f
                            ? 'border-brand-cornflower bg-brand-cornflower text-white'
                            : 'border-border/60 bg-muted/30 text-muted-foreground hover:text-foreground'
                        )}
                      >
                        {f}
                        <span className={cn(
                          'ml-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold',
                          activeFilter === f ? 'bg-white/20 text-white' : 'bg-muted text-muted-foreground'
                        )}>
                          {filterCounts[f]}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-3 pt-0">
                <AnimatePresence mode="popLayout">
                  {filtered.length === 0 ? (
                    <motion.div
                      key="empty"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border/60 bg-muted/20 py-16 text-center"
                    >
                      <Icons.checkCircle className="mb-3 h-10 w-10 text-emerald-400" strokeWidth={1.25} />
                      <p className="font-medium text-foreground">All clear</p>
                      <p className="mt-1 text-sm text-muted-foreground">No exceptions in this category.</p>
                    </motion.div>
                  ) : (
                    filtered.map(item => (
                      <ExceptionCard key={item.id} item={item} onAction={handleAction} />
                    ))
                  )}
                </AnimatePresence>
              </CardContent>
            </Card>

            {/* Right: Pipeline Trace */}
            {workflowRun && <PipelineTrace workflowRun={workflowRun} />}
          </div>
        </motion.div>
      )}

      {/* Toast */}
      <AnimatePresence>
        {toast && (
          <motion.div
            key="toast"
            initial={{ opacity: 0, y: 16, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.95 }}
            transition={{ duration: 0.22 }}
            className="fixed bottom-6 right-6 z-50 flex items-center gap-2.5 rounded-xl border border-border/60 bg-white px-4 py-3 shadow-lg"
          >
            <Icons.checkCircle className="h-4 w-4 text-emerald-500" strokeWidth={2} />
            <p className="text-sm font-medium text-foreground">{toast}</p>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}