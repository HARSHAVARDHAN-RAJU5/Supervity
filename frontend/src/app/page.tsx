'use client'
import { useState, useRef, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { apiClient } from '@/lib/api-client'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Icons } from '@/components/ui/icons'
import { cn } from '@/lib/utils'

// ── Types ──────────────────────────────────────────────────────────────────

type AgentStatus = 'live' | 'idle' | 'error'

interface Agent {
  name: string
  role: string
  status: AgentStatus
  lastRun: string
  icon: string
}

interface Flow {
  id: string
  name: string
  description: string
  triggers: number
  lastTriggered: string
  color: string
}

interface Exception {
  id: string
  severity: 'red' | 'orange' | 'yellow' | 'blue'
  source: string
  description: string
  timestamp: string
  status: string
}

// ── Mock data (replace with live API when ready) ───────────────────────────

const AGENTS: Agent[] = [
  { name: 'Watchman',      role: 'Polls Outlook every 5 min',         status: 'live',  lastRun: '2 min ago',  icon: '👁️' },
  { name: 'Enricher',      role: 'Enriches new client data',          status: 'idle',  lastRun: '14 min ago', icon: '🔍' },
  { name: 'Scorer',        role: 'Scores & ranks leads',              status: 'idle',  lastRun: '14 min ago', icon: '📊' },
  { name: 'Writer',        role: 'Drafts emails to Outlook',          status: 'idle',  lastRun: '14 min ago', icon: '✍️' },
  { name: 'CRM Agent',     role: 'HubSpot writer only',               status: 'live',  lastRun: '5 min ago',  icon: '🔗' },
  { name: 'STT Agent',     role: 'Transcribes call recordings',       status: 'idle',  lastRun: '1 hr ago',   icon: '🎙️' },
  { name: 'Analyst',       role: 'Pipeline intelligence @ 9AM',       status: 'idle',  lastRun: '9 hr ago',   icon: '🧠' },
  { name: 'Briefing Agent',role: 'Morning briefing to Slack',         status: 'idle',  lastRun: '9 hr ago',   icon: '📋' },
  { name: 'Pattern Agent', role: 'Detects signals (70% confidence)',  status: 'live',  lastRun: '1 min ago',  icon: '⚡' },
  { name: 'Orchestrator',  role: 'Coordinates all agents',            status: 'live',  lastRun: 'Always on',  icon: '🎯' },
]

const FLOWS: Flow[] = [
  {
    id: '1A',
    name: 'New Client Inbound',
    description: 'Unknown email hits Outlook → Enrich → Score → Draft',
    triggers: 3,
    lastTriggered: '14 min ago',
    color: 'from-blue-500 to-indigo-600',
  },
  {
    id: '1B',
    name: 'Existing Client Reply',
    description: 'Known client replies → Fetch history → Draft response',
    triggers: 7,
    lastTriggered: '2 min ago',
    color: 'from-violet-500 to-purple-600',
  },
  {
    id: '1C',
    name: 'Call Upload (STT)',
    description: 'Rep uploads audio → Transcribe → Extract insights → CRM',
    triggers: 1,
    lastTriggered: '1 hr ago',
    color: 'from-emerald-500 to-teal-600',
  },
  {
    id: '2',
    name: 'Morning Briefing',
    description: 'Daily 9AM → Pipeline health → Slack summary',
    triggers: 1,
    lastTriggered: '9 hr ago',
    color: 'from-amber-500 to-orange-600',
  },
]

const MOCK_EXCEPTIONS: Exception[] = [
  {
    id: 'exc-001',
    severity: 'orange',
    source: 'Scorer',
    description: 'CLT-0047 score dropped below threshold — manual review suggested',
    timestamp: '18 min ago',
    status: 'open',
  },
  {
    id: 'exc-002',
    severity: 'yellow',
    source: 'CRM Agent',
    description: 'HubSpot property "emotion_score" missing for 3 contacts',
    timestamp: '1 hr ago',
    status: 'open',
  },
  {
    id: 'exc-003',
    severity: 'blue',
    source: 'Pattern Agent',
    description: 'New pattern detected: Friday replies convert 2x better',
    timestamp: '2 hr ago',
    status: 'info',
  },
]

// ── Animation ──────────────────────────────────────────────────────────────

const fadeUp = {
  hidden: { opacity: 0, y: 16 },
  visible: (i: number) => ({
    opacity: 1,
    y: 0,
    transition: { delay: i * 0.07, duration: 0.45, ease: [0.25, 0.46, 0.45, 0.94] },
  }),
}

// ── Status badge ───────────────────────────────────────────────────────────

function StatusDot({ status }: { status: AgentStatus }) {
  return (
    <span className={cn(
      'relative flex h-2 w-2',
    )}>
      {status === 'live' && (
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
      )}
      <span className={cn(
        'relative inline-flex h-2 w-2 rounded-full',
        status === 'live'  && 'bg-emerald-500',
        status === 'idle'  && 'bg-slate-300',
        status === 'error' && 'bg-red-500',
      )} />
    </span>
  )
}

// ── Severity badge ─────────────────────────────────────────────────────────

function SeverityBadge({ severity }: { severity: Exception['severity'] }) {
  const map = {
    red:    'bg-red-100 text-red-700 border-red-200',
    orange: 'bg-orange-100 text-orange-700 border-orange-200',
    yellow: 'bg-yellow-100 text-yellow-700 border-yellow-200',
    blue:   'bg-blue-100 text-blue-700 border-blue-200',
  }
  const labels = { red: 'Critical', orange: 'Warning', yellow: 'Notice', blue: 'Info' }
  return (
    <span className={cn('rounded-full border px-2 py-0.5 text-xs font-semibold', map[severity])}>
      {labels[severity]}
    </span>
  )
}

// ── Pipeline stat strip ────────────────────────────────────────────────────

function PipelineStats() {
  const [email, setEmail]   = useState('')
  const [loading, setLoading] = useState(false)
  const [stats, setStats]   = useState<{
    total_contacts: number
    open_deals: number
    deals_value: number
    emails_sent: number
    reply_rate: number
    meetings_booked: number
  } | null>(null)
  const [error, setError]   = useState<string | null>(null)

  async function fetchStats() {
    if (!email) return
    setLoading(true); setError(null); setStats(null)
    try {
      const { hubspot } = await apiClient.chat(email)
      setStats(hubspot)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed')
    } finally {
      setLoading(false)
    }
  }

  const items = stats ? [
    { label: 'Total Contacts',   value: stats.total_contacts,                           suffix: '',  icon: '👥' },
    { label: 'Open Deals',       value: stats.open_deals,                               suffix: '',  icon: '🤝' },
    { label: 'Pipeline Value',   value: Math.round(stats.deals_value / 1000),           suffix: 'K', icon: '💰' },
    { label: 'Emails Sent',      value: stats.emails_sent,                              suffix: '',  icon: '📧' },
    { label: 'Reply Rate',       value: Math.round(stats.reply_rate * (stats.reply_rate <= 1 ? 100 : 1)), suffix: '%', icon: '↩️' },
    { label: 'Meetings Booked',  value: stats.meetings_booked,                          suffix: '',  icon: '📅' },
  ] : null

  return (
    <Card className="overflow-hidden">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Icons.sparkles className="h-4 w-4 text-brand-cornflower" strokeWidth={1.5} />
          Live HubSpot Pipeline
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex gap-2">
          <input
            type="email"
            placeholder="contact@company.com"
            value={email}
            onChange={e => setEmail(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && fetchStats()}
            className="flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-cornflower"
          />
          <Button onClick={fetchStats} disabled={loading || !email} variant="gradient" size="sm">
            {loading ? 'Fetching…' : 'Fetch'}
            <Icons.arrowRight className="ml-1 h-3.5 w-3.5" />
          </Button>
        </div>

        {error && (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>
        )}

        {loading && (
          <div className="grid grid-cols-3 gap-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="animate-pulse rounded-xl bg-muted h-16" />
            ))}
          </div>
        )}

        {items && (
          <div className="grid grid-cols-3 gap-3">
            {items.map((item, i) => (
              <motion.div
                key={item.label}
                custom={i}
                variants={fadeUp}
                initial="hidden"
                animate="visible"
                className="rounded-xl bg-muted/40 p-3 text-center"
              >
                <div className="text-lg">{item.icon}</div>
                <div className="mt-1 text-xl font-bold text-brand-navy">
                  {item.value}{item.suffix}
                </div>
                <div className="text-xs text-muted-foreground">{item.label}</div>
              </motion.div>
            ))}
          </div>
        )}

        {!items && !loading && !error && (
          <p className="text-center text-sm text-muted-foreground py-4">
            Enter a contact email to pull live pipeline data
          </p>
        )}
      </CardContent>
    </Card>
  )
}

// ── Agent grid ─────────────────────────────────────────────────────────────

function AgentGrid() {
  const liveCount = AGENTS.filter(a => a.status === 'live').length

  return (
    <Card className="overflow-hidden">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-base">
            <Icons.activity className="h-4 w-4 text-brand-cornflower" strokeWidth={1.5} />
            Agent System
          </CardTitle>
          <div className="flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
            <StatusDot status="live" />
            {liveCount} / {AGENTS.length} live
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-2 lg:grid-cols-2 xl:grid-cols-2">
          {AGENTS.map((agent, i) => (
            <motion.div
              key={agent.name}
              custom={i}
              variants={fadeUp}
              initial="hidden"
              animate="visible"
              className="flex items-start gap-3 rounded-xl border border-border/60 bg-muted/20 p-3 hover:bg-muted/40 transition-colors"
            >
              <span className="mt-0.5 text-xl leading-none">{agent.icon}</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <StatusDot status={agent.status} />
                  <span className="text-sm font-semibold text-brand-navy truncate">{agent.name}</span>
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground leading-snug">{agent.role}</p>
                <p className="mt-1 text-xs text-muted-foreground/60">{agent.lastRun}</p>
              </div>
            </motion.div>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}

// ── Flow activity ──────────────────────────────────────────────────────────

function FlowActivity() {
  const total = FLOWS.reduce((s, f) => s + f.triggers, 0)

  return (
    <Card className="overflow-hidden">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-base">
            <Icons.trendingUp className="h-4 w-4 text-brand-cornflower" strokeWidth={1.5} />
            Flow Activity Today
          </CardTitle>
          <span className="rounded-full bg-brand-cornflower/10 px-3 py-1 text-xs font-semibold text-brand-cornflower">
            {total} triggers
          </span>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {FLOWS.map((flow, i) => (
          <motion.div
            key={flow.id}
            custom={i}
            variants={fadeUp}
            initial="hidden"
            animate="visible"
            className="flex items-center gap-3 rounded-xl border border-border/60 p-3 hover:bg-muted/30 transition-colors"
          >
            <div className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white font-bold text-sm shadow-sm', flow.color)}>
              {flow.id}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-brand-navy truncate">{flow.name}</span>
                <span className="shrink-0 text-xs font-bold text-brand-navy">
                  {flow.triggers}×
                </span>
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground truncate">{flow.description}</p>
              <p className="mt-0.5 text-xs text-muted-foreground/60">Last: {flow.lastTriggered}</p>
            </div>
          </motion.div>
        ))}
      </CardContent>
    </Card>
  )
}

// ── Workbench exceptions ───────────────────────────────────────────────────

function WorkbenchExceptions() {
  const [exceptions, setExceptions] = useState<Exception[]>(MOCK_EXCEPTIONS)

  function dismiss(id: string) {
    setExceptions(prev => prev.filter(e => e.id !== id))
  }

  const openCount = exceptions.filter(e => e.status === 'open').length

  return (
    <Card className="overflow-hidden">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-base">
            <Icons.checkCircle className="h-4 w-4 text-brand-cornflower" strokeWidth={1.5} />
            Workbench
          </CardTitle>
          {openCount > 0 && (
            <span className="rounded-full bg-orange-100 px-3 py-1 text-xs font-semibold text-orange-700">
              {openCount} need attention
            </span>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        <AnimatePresence>
          {exceptions.length === 0 && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="rounded-xl bg-emerald-50 px-4 py-6 text-center"
            >
              <p className="text-2xl">✅</p>
              <p className="mt-1 text-sm font-medium text-emerald-700">All clear — no exceptions</p>
            </motion.div>
          )}
          {exceptions.map((exc, i) => (
            <motion.div
              key={exc.id}
              custom={i}
              variants={fadeUp}
              initial="hidden"
              animate="visible"
              exit={{ opacity: 0, x: 20, transition: { duration: 0.2 } }}
              className="flex items-start gap-3 rounded-xl border border-border/60 bg-muted/20 p-3"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-2">
                  <SeverityBadge severity={exc.severity} />
                  <span className="text-xs font-semibold text-brand-navy">{exc.source}</span>
                  <span className="ml-auto text-xs text-muted-foreground">{exc.timestamp}</span>
                </div>
                <p className="text-xs text-muted-foreground leading-snug">{exc.description}</p>
              </div>
              <button
                onClick={() => dismiss(exc.id)}
                className="shrink-0 rounded-lg p-1 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
              >
                <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </CardContent>
    </Card>
  )
}

// ── Summary strip ──────────────────────────────────────────────────────────

function SummaryStrip() {
  const stats = [
    { label: 'Agents Active',    value: '4 / 10',  icon: '🤖', color: 'text-emerald-600' },
    { label: 'Flows Today',      value: '4 flows', icon: '⚡',  color: 'text-brand-cornflower' },
    { label: 'Triggers Today',   value: '12',      icon: '🔔',  color: 'text-violet-600' },
    { label: 'Emails Drafted',   value: '7',       icon: '📧',  color: 'text-brand-navy' },
    { label: 'Needs Attention',  value: '2',       icon: '⚠️',  color: 'text-orange-500' },
    { label: 'Pipeline Health',  value: 'Good',    icon: '💚',  color: 'text-emerald-600' },
  ]

  return (
    <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
      {stats.map((s, i) => (
        <motion.div
          key={s.label}
          custom={i}
          variants={fadeUp}
          initial="hidden"
          animate="visible"
          className="flex flex-col items-center rounded-xl border border-border/60 bg-card p-3 text-center shadow-sm"
        >
          <span className="text-xl">{s.icon}</span>
          <span className={cn('mt-1 text-base font-bold', s.color)}>{s.value}</span>
          <span className="text-xs text-muted-foreground">{s.label}</span>
        </motion.div>
      ))}
    </div>
  )
}

// ── Main page ──────────────────────────────────────────────────────────────

export default function HomePage() {
  const now = new Date().toLocaleDateString('en-IN', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  })

  return (
    <motion.div
      className="space-y-5"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4 }}
    >
      {/* Header */}
      <div>
        <h1 className="text-display-3 font-bold tracking-tight text-brand-navy lg:text-display-2">
          SalesAutoPilot{' '}
          <span className="text-gradient">Command Center</span>
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">{now} · 10 agents · 4 flows · Real-time</p>
      </div>

      {/* Summary strip */}
      <SummaryStrip />

      {/* Main grid */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Left col */}
        <div className="space-y-5">
          <PipelineStats />
          <FlowActivity />
        </div>

        {/* Right col */}
        <div className="space-y-5">
          <AgentGrid />
          <WorkbenchExceptions />
        </div>
      </div>
    </motion.div>
  )
}