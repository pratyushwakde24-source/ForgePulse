import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Eye,
  FileText,
  GitCommitHorizontal,
  Pause,
  Play,
  RotateCcw,
  Search,
  ShieldCheck,
  Terminal,
  Wrench,
  XCircle,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  AgentName,
  AgentTraceEvent,
  LogLevel,
  MeshSnapshot,
  RiskScore,
  ServiceId,
} from '../shared/types.ts';
import { formatDuration, formatUtcTime } from '../lib/format.ts';
import { CodeDiffViewer } from './CodeDiffViewer.tsx';

export type DeckTab = 'swarm' | 'remediation' | 'logs' | 'inspector';

const AGENT_META: Record<
  AgentName,
  { label: string; color: string; bg: string; icon: typeof Eye }
> = {
  observer: {
    label: 'Observer',
    color: 'text-amber-300',
    bg: 'bg-amber-500/15 border-amber-500/30',
    icon: Eye,
  },
  diagnostician: {
    label: 'Diagnostician',
    color: 'text-violet-300',
    bg: 'bg-violet-500/15 border-violet-500/30',
    icon: Activity,
  },
  remediation: {
    label: 'Remediation',
    color: 'text-cyan-300',
    bg: 'bg-cyan-500/15 border-cyan-500/30',
    icon: Wrench,
  },
  commander: {
    label: 'Commander',
    color: 'text-rose-300',
    bg: 'bg-rose-500/15 border-rose-500/30',
    icon: ShieldCheck,
  },
  postmortem: {
    label: 'Post-Mortem',
    color: 'text-emerald-300',
    bg: 'bg-emerald-500/15 border-emerald-500/30',
    icon: FileText,
  },
};

function RiskGauge({ risk }: { risk: RiskScore }) {
  const radius = 28;
  const circ = 2 * Math.PI * radius;
  const pct = Math.max(0, Math.min(100, risk.overall));
  const offset = circ - (pct / 100) * circ;
  const stroke =
    risk.label === 'LOW' ? '#10B981' : risk.label === 'MODERATE' ? '#F59E0B' : '#F43F5E';

  return (
    <div className="flex items-center gap-3.5">
      <div className="relative h-16 w-16 shrink-0">
        <svg viewBox="0 0 68 68" className="h-full w-full -rotate-90">
          <circle
            cx="34"
            cy="34"
            r={radius}
            fill="none"
            stroke="rgba(255,255,255,0.08)"
            strokeWidth="5"
          />
          <circle
            cx="34"
            cy="34"
            r={radius}
            fill="none"
            stroke={stroke}
            strokeWidth="5"
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={offset}
            className="transition-all duration-500"
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center font-mono">
          <span className="text-[14px] font-semibold text-white tabular-nums">{risk.overall}</span>
          <span className="text-[8px] text-slate-400">{risk.label}</span>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-x-3 gap-y-1 text-[10px] font-mono">
        <div>
          <div className="text-slate-500">Blast</div>
          <div className="text-slate-200 tabular-nums">{risk.blastRadius}/100</div>
        </div>
        <div>
          <div className="text-slate-500">Revert</div>
          <div className="text-emerald-300 tabular-nums">{risk.reversibility}%</div>
        </div>
        <div>
          <div className="text-slate-500">Tests</div>
          <div className="text-cyan-300 tabular-nums">{risk.testCoverage}%</div>
        </div>
      </div>
    </div>
  );
}

interface AgentDeckProps {
  snapshot: MeshSnapshot;
  traces: AgentTraceEvent[];
  activeTab: DeckTab;
  onChangeTab: (tab: DeckTab) => void;
  selectedService: ServiceId | null;
  onDecision: (incidentId: string, action: 'approve' | 'reject' | 'rollback') => Promise<void>;
  decisionBusy: boolean;
  onOpenIncident: (incidentId: string) => void;
}

export function AgentDeck({
  snapshot,
  traces,
  activeTab,
  onChangeTab,
  selectedService,
  onDecision,
  decisionBusy,
  onOpenIncident,
}: AgentDeckProps) {
  const [expandedTraceIds, setExpandedTraceIds] = useState<Set<string>>(new Set());
  const [logLevel, setLogLevel] = useState<'ALL' | LogLevel>('ALL');
  const [logService, setLogService] = useState<'ALL' | ServiceId>('ALL');
  const [logQuery, setLogQuery] = useState('');
  const [logsPaused, setLogsPaused] = useState(false);
  const [frozenLogs, setFrozenLogs] = useState(snapshot.recentLogs);
  const swarmEndRef = useRef<HTMLDivElement>(null);

  const activeInc = snapshot.activeIncident;
  const isSwarmThinking = Boolean(
    activeInc &&
      ['DETECTED', 'DIAGNOSING', 'REMEDIATING', 'DEPLOYING', 'VERIFYING'].includes(
        activeInc.status,
      ),
  );

  useEffect(() => {
    if (!logsPaused) {
      setFrozenLogs(snapshot.recentLogs);
    }
  }, [snapshot.recentLogs, logsPaused]);

  useEffect(() => {
    if (activeTab === 'swarm') {
      swarmEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [traces.length, activeTab]);

  const toggleExpand = (id: string) => {
    setExpandedTraceIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const filteredLogs = useMemo(() => {
    let regex: RegExp | null = null;
    if (logQuery.trim()) {
      try {
        regex = new RegExp(logQuery.trim(), 'i');
      } catch {
        regex = null;
      }
    }
    return frozenLogs
      .filter((l) => (logLevel === 'ALL' ? true : l.level === logLevel))
      .filter((l) => (logService === 'ALL' ? true : l.service === logService))
      .filter((l) => {
        if (!logQuery.trim()) return true;
        if (regex) return regex.test(l.message) || regex.test(l.service);
        return l.message.toLowerCase().includes(logQuery.toLowerCase());
      })
      .slice(-120)
      .reverse();
  }, [frozenLogs, logLevel, logService, logQuery]);

  const inspectedService = useMemo(() => {
    const id = selectedService ?? 'api-gateway';
    return snapshot.services.find((s) => s.id === id) ?? snapshot.services[0];
  }, [selectedService, snapshot.services]);

  const inspectedChartData = useMemo(
    () =>
      inspectedService.sparkline.map((v, i) => ({
        t: `${i - inspectedService.sparkline.length + 1}`,
        p99: v,
      })),
    [inspectedService],
  );

  const inspectedCommits = useMemo(
    () => snapshot.commits.filter((c) => c.service === inspectedService.id),
    [snapshot.commits, inspectedService.id],
  );

  const inspectedLogs = useMemo(
    () => snapshot.recentLogs.filter((l) => l.service === inspectedService.id).slice(-20).reverse(),
    [snapshot.recentLogs, inspectedService.id],
  );

  const needsApproval = activeInc?.status === 'AWAITING_APPROVAL' || activeInc?.status === 'ESCALATED';

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-white/[0.07] bg-[#0E1016]">
      {/* Tab Bar */}
      <div className="flex items-center justify-between border-b border-white/[0.07] px-2.5 pt-2 pb-1.5 shrink-0">
        <div className="flex items-center gap-1">
          {(
            [
              { id: 'swarm', label: 'Swarm Ops', icon: Bot },
              {
                id: 'remediation',
                label: 'Remediation',
                icon: ShieldCheck,
                highlight: needsApproval,
              },
              { id: 'logs', label: 'Logs', icon: Terminal },
              { id: 'inspector', label: 'Inspector', icon: Activity },
            ] as Array<{ id: DeckTab; label: string; icon: typeof Bot; highlight?: boolean }>
          ).map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onChangeTab(t.id)}
                className={`relative flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-white/[0.09] text-white'
                    : t.highlight
                      ? 'text-cyan-300 hover:bg-cyan-500/10'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.04]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{t.label}</span>
                {t.highlight && !active && (
                  <span className="h-1.5 w-1.5 rounded-full bg-cyan-400 fp-blink" aria-label="Action needed" />
                )}
              </button>
            );
          })}
        </div>

        <span className="font-mono text-[10px] text-slate-500 hidden xl:inline">
          {snapshot.aiMode === 'gemini' ? 'Gemini live' : 'Mock engine'}
        </span>
      </div>

      {/* Tab Body */}
      <div className="flex-1 overflow-hidden">
        {/* --- SWARM OPS FEED --- */}
        {activeTab === 'swarm' && (
          <div className="fp-scroll h-full overflow-y-auto p-3 space-y-2.5">
            {/* Compact 5-Agent Operations Status Strip */}
            <div className="grid grid-cols-5 gap-1.5 pb-2 border-b border-white/[0.06]">
              {(['observer', 'diagnostician', 'remediation', 'commander', 'postmortem'] as AgentName[]).map(
                (agentKey) => {
                  const meta = AGENT_META[agentKey];
                  const Icon = meta.icon;
                  const agentTraces = traces.filter((t) => t.agent === agentKey);
                  const latest = agentTraces[agentTraces.length - 1];
                  const isGemini = latest?.source === 'gemini';
                  const isWaiting =
                    agentKey === 'commander' && activeInc?.status === 'AWAITING_APPROVAL';
                  const isDone = Boolean(latest && !isWaiting);
                  return (
                    <div
                      key={agentKey}
                      className={`rounded-lg border px-1.5 py-1.5 text-center transition-colors ${
                        isWaiting
                          ? 'border-cyan-500/45 bg-cyan-500/[0.09]'
                          : isDone
                            ? 'border-white/[0.09] bg-[#131722]'
                            : 'border-white/[0.05] bg-[#10121A]'
                      }`}
                      title={latest ? `${meta.label}: ${latest.statusVerb} (${latest.source}${latest.model ? ` · ${latest.model}` : ''}${typeof latest.durationMs === 'number' ? ` · ${latest.durationMs}ms` : ''})` : `${meta.label}: standing by`}
                    >
                      <div className="flex items-center justify-center gap-1">
                        <Icon className={`h-3 w-3 shrink-0 ${latest ? meta.color : 'text-slate-600'}`} />
                        <span className={`text-[9.5px] font-semibold truncate ${latest ? 'text-slate-100' : 'text-slate-500'}`}>
                          {meta.label === 'Post-Mortem' ? 'Post-M' : meta.label.slice(0, 6)}
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-[8px] tracking-tight uppercase">
                        {isWaiting ? (
                          <span className="text-cyan-300">GATE</span>
                        ) : latest ? (
                          <span className={isGemini ? 'text-violet-300' : 'text-slate-400'}>
                            {isGemini
                              ? typeof latest.durationMs === 'number'
                                ? `AI ${latest.durationMs}ms`
                                : 'LIVE AI'
                              : agentKey === 'observer'
                                ? 'DET'
                                : 'FALLBK'}
                          </span>
                        ) : (
                          <span className="text-slate-600">IDLE</span>
                        )}
                      </div>
                    </div>
                  );
                },
              )}
            </div>

            {traces.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-center px-6 py-10">
                <Bot className="h-8 w-8 text-slate-600 mb-3" />
                <div className="text-[13px] font-medium text-slate-200">
                  SRE swarm standing by
                </div>
                <p className="mt-1.5 text-[12px] text-slate-500 max-w-[290px] leading-relaxed">
                  All 8 services are operating within nominal SLOs. Inject a chaos scenario below to watch Observer, Diagnostician, Remediation, Commander, and Post-Mortem collaborate live.
                </p>
              </div>
            ) : (
              <AnimatePresence initial={false}>
                {traces.map((ev) => {
                  const meta = AGENT_META[ev.agent];
                  const Icon = meta.icon;
                  const expanded = expandedTraceIds.has(ev.id);
                  const hasDetail = Boolean(ev.detail && Object.keys(ev.detail).length > 0);
                  const steps = Array.isArray(ev.detail?.reasoningSteps)
                    ? (ev.detail.reasoningSteps as string[])
                    : null;

                  return (
                    <motion.div
                      key={ev.id}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.22 }}
                      className="rounded-lg border border-white/[0.06] bg-[#12151E] p-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`flex h-5 w-5 items-center justify-center rounded border shrink-0 ${meta.bg}`}
                          >
                            <Icon className={`h-3 w-3 ${meta.color}`} />
                          </span>
                          <span className={`text-[11px] font-semibold ${meta.color}`}>
                            {meta.label}
                          </span>
                          <span className="text-slate-600">·</span>
                          <span className="text-[11px] text-slate-300 truncate">
                            {ev.statusVerb}
                          </span>
                        </div>
                        <span className="font-mono text-[10px] text-slate-500 tabular-nums shrink-0">
                          {formatUtcTime(ev.ts)}
                        </span>
                      </div>

                      <p className="mt-1.5 text-[12px] text-slate-300 leading-relaxed">
                        {ev.message}
                      </p>

                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[9.5px]">
                          <span
                            className={`rounded px-1.5 py-0.5 ${
                              ev.source === 'gemini'
                                ? 'bg-violet-500/15 text-violet-200 border border-violet-500/30'
                                : ev.agent === 'observer'
                                  ? 'bg-emerald-500/10 text-emerald-300 border border-emerald-500/20'
                                  : 'bg-white/[0.05] text-slate-400 border border-white/[0.07]'
                            }`}
                          >
                            {ev.source === 'gemini'
                              ? 'LIVE GEMINI'
                              : ev.agent === 'observer'
                                ? 'DETERMINISTIC ENGINE'
                                : 'TEMPLATE FALLBACK'}
                          </span>
                          {ev.model && (
                            <span className="text-slate-500">{ev.model}</span>
                          )}
                          {typeof ev.durationMs === 'number' && (
                            <span className="text-cyan-300/80 tabular-nums">{ev.durationMs}ms</span>
                          )}
                        </div>
                        {hasDetail && (
                          <button
                            type="button"
                            onClick={() => toggleExpand(ev.id)}
                            className="flex items-center gap-1 text-[10px] font-medium text-slate-400 hover:text-cyan-300 transition-colors cursor-pointer"
                          >
                            {expanded ? (
                              <ChevronDown className="h-3 w-3" />
                            ) : (
                              <ChevronRight className="h-3 w-3" />
                            )}
                            <span>{expanded ? 'Hide trace' : 'Inspect payload'}</span>
                          </button>
                        )}
                      </div>

                      {expanded && ev.detail && (
                        <div className="mt-2 rounded border border-white/[0.06] bg-[#0A0C12] p-2 font-mono text-[10.5px] text-slate-300 space-y-1.5">
                          {steps && (
                            <ol className="list-decimal list-inside space-y-1 text-slate-300 font-sans text-[11px]">
                              {steps.map((s, idx) => (
                                <li key={idx} className="leading-snug">
                                  {s}
                                </li>
                              ))}
                            </ol>
                          )}
                          {!steps && (
                            <pre className="fp-scroll overflow-x-auto text-[10px] text-slate-400">
                              {JSON.stringify(ev.detail, null, 2)}
                            </pre>
                          )}
                        </div>
                      )}
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            )}

            {isSwarmThinking && (
              <div className="flex items-center gap-2 rounded-lg border border-violet-500/25 bg-violet-500/[0.06] px-3 py-2 text-[11px] text-violet-300">
                <span className="h-1.5 w-1.5 rounded-full bg-violet-400 fp-blink" />
                <span>
                  {activeInc?.status === 'DIAGNOSING'
                    ? 'Diagnostician correlating logs and commits…'
                    : activeInc?.status === 'REMEDIATING'
                      ? 'Remediation Agent running shadow canary tests…'
                      : activeInc?.status === 'DEPLOYING'
                        ? 'Rolling out canary patch to target replicas…'
                        : activeInc?.status === 'VERIFYING'
                          ? 'Verifying green SLO metrics across mesh…'
                          : 'Observer analyzing metric anomaly…'}
                </span>
              </div>
            )}

            {activeInc?.status === 'AWAITING_APPROVAL' && (
              <button
                type="button"
                onClick={() => onChangeTab('remediation')}
                className="w-full rounded-lg border border-cyan-500/45 bg-cyan-500/10 hover:bg-cyan-500/18 px-3 py-2.5 text-[12px] font-medium text-cyan-200 transition-colors cursor-pointer"
              >
                Commander Gate ready — Review diff &amp; approve deployment →
              </button>
            )}

            {activeInc?.status === 'RESOLVED' && activeInc.postMortemAvailable && (
              <button
                type="button"
                onClick={() => onOpenIncident(activeInc.id)}
                className="w-full rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/18 px-3 py-2.5 text-[12px] font-medium text-emerald-200 transition-colors cursor-pointer"
              >
                Incident resolved (MTTR {formatDuration(activeInc.mttrSeconds)}) — Open post-mortem →
              </button>
            )}

            <div ref={swarmEndRef} />
          </div>
        )}

        {/* --- REMEDIATION DECK --- */}
        {activeTab === 'remediation' && (
          <div className="fp-scroll h-full overflow-y-auto p-3 space-y-3">
            {!activeInc || !activeInc.rootCause ? (
              <div className="flex h-full flex-col items-center justify-center text-center px-6 py-10">
                <ShieldCheck className="h-8 w-8 text-slate-600 mb-3" />
                <div className="text-[13px] font-medium text-slate-200">
                  No active remediation
                </div>
                <p className="mt-1.5 text-[12px] text-slate-500 max-w-[280px]">
                  When an incident triggers and the Remediation Agent finishes shadow validation, the risk-scored diff and approval controls appear here.
                </p>
              </div>
            ) : (
              <>
                {/* Incident Summary Header */}
                <div className="rounded-lg border border-white/[0.07] bg-[#12151E] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <AlertTriangle
                        className={`h-4 w-4 shrink-0 ${
                          activeInc.status === 'RESOLVED' ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      />
                      <span className="text-[13px] font-semibold text-white truncate">
                        {activeInc.scenarioName}
                      </span>
                    </div>
                    <span className="font-mono text-[10px] text-slate-400 shrink-0">
                      {activeInc.severity} · {activeInc.status.replace('_', ' ')}
                    </span>
                  </div>

                  <p className="mt-2 text-[12px] text-slate-300 leading-relaxed">
                    {activeInc.rootCause.summary}
                  </p>

                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10.5px] text-slate-400">
                    <span>
                      service: <strong className="text-slate-200">{activeInc.rootCause.service}</strong>
                    </span>
                    {activeInc.rootCause.commitSha && (
                      <span>
                        commit:{' '}
                        <strong className="text-violet-300">{activeInc.rootCause.commitSha}</strong>
                      </span>
                    )}
                    <span className="tabular-nums">
                      confidence:{' '}
                      <strong className="text-emerald-300">{activeInc.rootCause.confidence}%</strong>
                    </span>
                  </div>

                  {/* Evidence */}
                  <div className="mt-2.5 pt-2 border-t border-white/[0.06] space-y-1">
                    {activeInc.rootCause.evidence.map((item, idx) => (
                      <div key={idx} className="text-[11px] flex gap-2 text-slate-400">
                        <span className="font-mono text-[10px] text-slate-500 shrink-0 w-12">
                          {item.type}
                        </span>
                        <span className="text-slate-300">{item.value}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Patch Diff + Risk + Sandbox */}
                {activeInc.remediation && (
                  <>
                    <div className="flex items-center justify-between gap-2 px-0.5">
                      <div className="min-w-0">
                        <div className="text-[12px] font-semibold text-white truncate">
                          {activeInc.remediation.patch.title}
                        </div>
                        <div className="font-mono text-[10px] text-slate-500">
                          Strategy: {activeInc.remediation.patch.strategy} · Attempt #{activeInc.attemptCount}
                        </div>
                      </div>
                    </div>

                    <CodeDiffViewer
                      file={activeInc.remediation.patch.file}
                      language={activeInc.remediation.patch.language}
                      additions={activeInc.remediation.patch.additions}
                      deletions={activeInc.remediation.patch.deletions}
                      originalCode={activeInc.remediation.patch.originalCode}
                      patchedCode={activeInc.remediation.patch.patchedCode}
                      unifiedDiff={activeInc.remediation.patch.unifiedDiff}
                      maxHeightClass="max-h-[210px]"
                    />

                    {/* Risk Gauge + Sandbox Checklist */}
                    <div className="grid grid-cols-1 gap-2.5 rounded-lg border border-white/[0.07] bg-[#12151E] p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-slate-200">
                          Risk score
                        </span>
                        <RiskGauge risk={activeInc.remediation.patch.riskScore} />
                      </div>

                      <div className="pt-2 border-t border-white/[0.06] grid grid-cols-2 gap-1.5">
                        {activeInc.remediation.patch.sandboxChecks.map((chk) => (
                          <div
                            key={chk.id}
                            className="flex items-start gap-1.5 text-[10.5px] text-slate-300"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0 mt-0.5" />
                            <div className="min-w-0">
                              <div className="font-medium truncate">{chk.label}</div>
                              <div className="text-[9.5px] text-slate-500 truncate">{chk.detail}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Primary Action Controls */}
                    <div className="flex flex-wrap items-center gap-2 pb-1">
                      {(activeInc.status === 'AWAITING_APPROVAL' || activeInc.status === 'ESCALATED') && (
                        <>
                          <button
                            type="button"
                            disabled={decisionBusy}
                            onClick={() => void onDecision(activeInc.id, 'approve')}
                            className="flex-1 flex items-center justify-center gap-1.5 rounded-lg bg-[#22D3EE] hover:bg-[#38E2FC] disabled:opacity-50 px-3.5 py-2 text-[12px] font-semibold text-[#061318] transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>
                              {activeInc.status === 'ESCALATED'
                                ? 'Re-deploy Patch'
                                : 'Approve & Deploy'}
                            </span>
                          </button>

                          {activeInc.status === 'AWAITING_APPROVAL' && (
                            <button
                              type="button"
                              disabled={decisionBusy}
                              onClick={() => void onDecision(activeInc.id, 'reject')}
                              className="flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.03] hover:bg-white/[0.08] disabled:opacity-50 px-3 py-2 text-[12px] font-medium text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <XCircle className="h-3.5 w-3.5 text-amber-400" />
                              <span>Reject</span>
                            </button>
                          )}
                        </>
                      )}

                      {(activeInc.status === 'DEPLOYING' || activeInc.status === 'VERIFYING') && (
                        <button
                          type="button"
                          disabled={decisionBusy}
                          onClick={() => void onDecision(activeInc.id, 'rollback')}
                          className="w-full flex items-center justify-center gap-1.5 rounded-lg border border-rose-500/45 bg-rose-500/12 hover:bg-rose-500/20 disabled:opacity-50 px-3.5 py-2 text-[12px] font-semibold text-rose-200 transition-colors cursor-pointer"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>Rollback Canary Patch</span>
                        </button>
                      )}

                      {activeInc.status === 'RESOLVED' && activeInc.postMortemAvailable && (
                        <button
                          type="button"
                          onClick={() => onOpenIncident(activeInc.id)}
                          className="w-full flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/12 hover:bg-emerald-500/20 px-3.5 py-2 text-[12px] font-semibold text-emerald-200 transition-colors cursor-pointer"
                        >
                          <FileText className="h-3.5 w-3.5" />
                          <span>View Generated Post-Mortem</span>
                        </button>
                      )}
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        )}

        {/* --- LOG STREAM --- */}
        {activeTab === 'logs' && (
          <div className="flex h-full flex-col overflow-hidden">
            <div className="flex flex-wrap items-center gap-1.5 border-b border-white/[0.07] bg-[#0B0D13] px-2.5 py-2 shrink-0">
              <div className="relative flex-1 min-w-[120px]">
                <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-slate-500" />
                <input
                  type="text"
                  value={logQuery}
                  onChange={(e) => setLogQuery(e.target.value)}
                  placeholder="Regex filter…"
                  className="w-full rounded border border-white/[0.08] bg-[#10131B] pl-6 pr-2 py-1 font-mono text-[11px] text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/60"
                />
              </div>

              <select
                value={logService}
                onChange={(e) => setLogService(e.target.value as 'ALL' | ServiceId)}
                className="rounded border border-white/[0.08] bg-[#10131B] px-1.5 py-1 font-mono text-[10.5px] text-slate-300 focus:outline-none focus:border-cyan-400/60"
              >
                <option value="ALL">All services</option>
                {snapshot.services
                  .filter((s) => s.type !== 'edge')
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>

              <div className="flex items-center rounded border border-white/[0.07] bg-black/30 p-0.5 text-[10px] font-mono">
                {(['ALL', 'INFO', 'WARN', 'ERROR'] as const).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setLogLevel(lvl)}
                    className={`px-1.5 py-0.5 rounded transition-colors cursor-pointer ${
                      logLevel === lvl
                        ? 'bg-white/12 text-white'
                        : 'text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    {lvl}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setLogsPaused((p) => !p)}
                className={`flex items-center gap-1 rounded border px-2 py-1 text-[10px] font-medium transition-colors cursor-pointer ${
                  logsPaused
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                    : 'border-white/[0.08] bg-[#10131B] text-slate-300 hover:text-white'
                }`}
                title={logsPaused ? 'Resume live stream' : 'Pause auto-scroll'}
              >
                {logsPaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
                <span>{logsPaused ? 'Resume' : 'Pause'}</span>
              </button>
            </div>

            <div className="fp-scroll flex-1 overflow-y-auto bg-[#090B10] font-mono text-[10.5px] divide-y divide-white/[0.03]">
              {filteredLogs.length === 0 ? (
                <div className="p-6 text-center text-slate-500 text-[11px]">
                  No log lines match the current filter.
                </div>
              ) : (
                filteredLogs.map((l) => (
                  <div
                    key={l.id}
                    className={`px-2.5 py-1.5 leading-snug ${
                      l.level === 'ERROR'
                        ? 'bg-rose-500/[0.09] text-rose-100'
                        : l.level === 'WARN'
                          ? 'bg-amber-500/[0.05] text-amber-100'
                          : 'text-slate-300'
                    }`}
                  >
                    <div className="flex items-baseline gap-2">
                      <span className="text-slate-500 tabular-nums shrink-0 text-[10px]">
                        {formatUtcTime(l.ts)}
                      </span>
                      <span
                        className={`shrink-0 w-10 text-[10px] font-semibold ${
                          l.level === 'ERROR'
                            ? 'text-rose-400'
                            : l.level === 'WARN'
                              ? 'text-amber-400'
                              : 'text-emerald-400'
                        }`}
                      >
                        {l.level}
                      </span>
                      <span className="text-cyan-300/90 shrink-0 truncate max-w-[125px]">
                        {l.service}
                      </span>
                    </div>
                    <div className="mt-0.5 pl-[4.5rem] break-words">{l.message}</div>
                    {l.stack && (
                      <pre className="mt-1 pl-[4.5rem] text-[9.5px] text-rose-300/80 whitespace-pre-wrap">
                        {l.stack}
                      </pre>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* --- SERVICE INSPECTOR --- */}
        {activeTab === 'inspector' && (
          <div className="fp-scroll h-full overflow-y-auto p-3 space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
              <div>
                <div className="text-[14px] font-semibold text-white">
                  {inspectedService.name}
                </div>
                <div className="font-mono text-[10.5px] text-slate-400">
                  {inspectedService.version} · {inspectedService.replicas} replicas · {inspectedService.type}
                </div>
              </div>
              <span
                className={`font-mono text-[11px] font-semibold ${
                  inspectedService.status === 'CRITICAL'
                    ? 'text-rose-400'
                    : inspectedService.status === 'DEGRADED'
                      ? 'text-amber-400'
                      : inspectedService.status === 'RECOVERING'
                        ? 'text-violet-300'
                        : 'text-emerald-400'
                }`}
              >
                {inspectedService.status}
              </span>
            </div>

            <div className="grid grid-cols-4 gap-2 font-mono text-[11px] tabular-nums">
              <div className="rounded-lg border border-white/[0.06] bg-[#12151E] p-2">
                <div className="text-[9.5px] text-slate-500">p99</div>
                <div className="text-slate-100 font-semibold">{Math.round(inspectedService.latencyP99)}ms</div>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#12151E] p-2">
                <div className="text-[9.5px] text-slate-500">Error</div>
                <div className="text-slate-100 font-semibold">{inspectedService.errorRate.toFixed(2)}%</div>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#12151E] p-2">
                <div className="text-[9.5px] text-slate-500">CPU</div>
                <div className="text-slate-100 font-semibold">{Math.round(inspectedService.cpu)}%</div>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#12151E] p-2">
                <div className="text-[9.5px] text-slate-500">Mem</div>
                <div className="text-slate-100 font-semibold">{Math.round(inspectedService.memory)}%</div>
              </div>
            </div>

            <div className="rounded-lg border border-white/[0.06] bg-[#12151E] p-2.5">
              <div className="text-[11px] font-medium text-slate-300 mb-2">
                Rolling p99 latency (ms)
              </div>
              <div className="h-[115px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={inspectedChartData}>
                    <defs>
                      <linearGradient id="inspGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#22D3EE" stopOpacity={0.35} />
                        <stop offset="100%" stopColor="#22D3EE" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <XAxis dataKey="t" hide />
                    <YAxis width={36} tick={{ fill: '#64748B', fontSize: 10 }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0E1016',
                        border: '1px solid rgba(255,255,255,0.1)',
                        borderRadius: '6px',
                        fontSize: '11px',
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="p99"
                      stroke="#22D3EE"
                      strokeWidth={1.8}
                      fill="url(#inspGrad)"
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-lg border border-white/[0.06] bg-[#12151E] p-2.5">
              <div className="text-[11px] font-medium text-slate-300 mb-1.5">
                Dependencies
              </div>
              <div className="font-mono text-[11px] text-slate-400">
                {inspectedService.dependencies.length > 0
                  ? inspectedService.dependencies.join('  ·  ')
                  : 'Leaf datastore / terminal service'}
              </div>
            </div>

            {inspectedCommits.length > 0 && (
              <div className="rounded-lg border border-white/[0.06] bg-[#12151E] p-2.5 space-y-1.5">
                <div className="text-[11px] font-medium text-slate-300 flex items-center gap-1.5">
                  <GitCommitHorizontal className="h-3.5 w-3.5 text-violet-400" />
                  <span>Recent commits</span>
                </div>
                {inspectedCommits.map((c) => (
                  <div key={c.sha} className="text-[11px] flex items-baseline justify-between gap-2">
                    <span className="text-slate-300 truncate">{c.message}</span>
                    <span className="font-mono text-[10px] text-violet-300 shrink-0">{c.sha}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-lg border border-white/[0.06] bg-[#12151E] p-2.5 space-y-1.5">
              <div className="text-[11px] font-medium text-slate-300">Recent service logs</div>
              {inspectedLogs.length === 0 ? (
                <div className="text-[11px] text-slate-500">No recent log lines yet.</div>
              ) : (
                inspectedLogs.slice(0, 6).map((l) => (
                  <div key={l.id} className="font-mono text-[10px] leading-snug text-slate-300">
                    <span
                      className={
                        l.level === 'ERROR'
                          ? 'text-rose-400'
                          : l.level === 'WARN'
                            ? 'text-amber-400'
                            : 'text-emerald-400'
                      }
                    >
                      [{l.level}]
                    </span>{' '}
                    {l.message}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
