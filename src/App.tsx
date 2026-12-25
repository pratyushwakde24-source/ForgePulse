import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Lock, LogOut, Volume2, VolumeX, Wifi, WifiOff } from 'lucide-react';
import type {
  AgentTraceEvent,
  ChaosScenarioId,
  MeshSnapshot,
  ScenarioDescriptor,
  ServiceId,
} from './shared/types.ts';
import { alertAudio } from './lib/audio.ts';
import { formatCurrency, formatDuration } from './lib/format.ts';
import { AgentDeck, type DeckTab } from './components/AgentDeck.tsx';
import { ChaosConsole } from './components/ChaosConsole.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { MetricsCharts } from './components/MetricsCharts.tsx';
import { TopologyCanvas } from './components/TopologyCanvas.tsx';

const DocsView = lazy(() => import('./components/DocsView.tsx').then((m) => ({ default: m.DocsView })));
const IncidentsView = lazy(() =>
  import('./components/IncidentsView.tsx').then((m) => ({ default: m.IncidentsView })),
);

type ViewMode = 'war-room' | 'incidents' | 'docs';

function HexLogo() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" className="shrink-0">
      <path
        d="M12 2L20.66 7V17L12 22L3.34 17V7L12 2Z"
        stroke="#22D3EE"
        strokeWidth="1.8"
        fill="rgba(34,211,238,0.12)"
      />
      <path
        d="M7.5 12.5H10L11.5 8.5L13.5 15.5L15 12.5H16.5"
        stroke="#22D3EE"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function App() {
  const [view, setView] = useState<ViewMode>('war-room');
  const [snapshot, setSnapshot] = useState<MeshSnapshot | null>(null);
  const [scenarios, setScenarios] = useState<ScenarioDescriptor[]>([]);
  const [traces, setTraces] = useState<AgentTraceEvent[]>([]);
  const [activeTab, setActiveTab] = useState<DeckTab>('swarm');
  const [selectedService, setSelectedService] = useState<ServiceId | null>(null);
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
  const [soundOn, setSoundOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: 'info' | 'emerald' | 'rose' } | null>(
    null,
  );
  const [utcClock, setUtcClock] = useState(() => new Date().toISOString().slice(11, 19) + ' UTC');
  const [authState, setAuthState] = useState<{ checked: boolean; required: boolean; authenticated: boolean }>({
    checked: false,
    required: false,
    authenticated: true,
  });
  const [loginToken, setLoginToken] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);
  const [sseConnected, setSseConnected] = useState(false);

  const lastIncidentStatusRef = useRef<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((text: string, tone: 'info' | 'emerald' | 'rose' = 'info') => {
    setToast({ text, tone });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 4600);
  }, []);

  // UTC clock
  useEffect(() => {
    const id = setInterval(() => {
      setUtcClock(new Date().toISOString().slice(11, 19) + ' UTC');
    }, 1000);
    return () => clearInterval(id);
  }, []);

  // Check optional server-side session auth status
  useEffect(() => {
    fetch('/api/auth/status', { credentials: 'same-origin' })
      .then((r) => r.json())
      .then((d: { authRequired?: boolean; authenticated?: boolean }) => {
        setAuthState({
          checked: true,
          required: Boolean(d.authRequired),
          authenticated: Boolean(d.authenticated ?? !d.authRequired),
        });
      })
      .catch(() => {
        setAuthState({ checked: true, required: false, authenticated: true });
      });
  }, []);

  const canConnect = authState.checked && (!authState.required || authState.authenticated);

  // Load scenarios
  useEffect(() => {
    if (!canConnect) return;
    fetch('/api/scenarios', { credentials: 'same-origin' })
      .then((r) => r.json())
      .then((d: { scenarios: ScenarioDescriptor[] }) => setScenarios(d.scenarios ?? []))
      .catch(() => {});
  }, [canConnect]);

  // Subscribe to SSE mesh stream
  useEffect(() => {
    if (!canConnect) {
      setSseConnected(false);
      return;
    }
    const es = new EventSource('/api/mesh/stream', { withCredentials: true });
    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);
    es.addEventListener('mesh', (event: MessageEvent<string>) => {
      setSseConnected(true);
      try {
        const snap = JSON.parse(event.data) as MeshSnapshot;
        setSnapshot(snap);
      } catch {
        // Ignore malformed frame
      }
    });
    return () => es.close();
  }, [canConnect]);

  // Subscribe to global SSE agent trace stream
  useEffect(() => {
    if (!canConnect) return;
    const es = new EventSource('/api/agent/stream', { withCredentials: true });
    es.addEventListener('reset', () => {
      setTraces([]);
    });
    es.addEventListener('trace', (event: MessageEvent<string>) => {
      try {
        const ev = JSON.parse(event.data) as AgentTraceEvent;
        setTraces((prev) => {
          if (prev.some((x) => x.id === ev.id)) return prev;
          return [...prev.slice(-80), ev];
        });
      } catch {
        // Ignore malformed frame
      }
    });
    return () => es.close();
  }, [canConnect]);

  // Sound + UX choreography on incident state transitions
  useEffect(() => {
    const nextStatus = snapshot?.activeIncident?.status ?? null;
    const prevStatus = lastIncidentStatusRef.current;
    if (nextStatus !== prevStatus) {
      lastIncidentStatusRef.current = nextStatus;
      if (nextStatus === 'DETECTED') {
        alertAudio.playAnomaly();
        setActiveTab('swarm');
      } else if (nextStatus === 'AWAITING_APPROVAL') {
        alertAudio.playGateChime();
        setActiveTab('remediation');
        showToast('Commander Gate: review diff & approve deployment', 'info');
      } else if (nextStatus === 'RESOLVED' && prevStatus) {
        alertAudio.playResolved();
        const mttr = formatDuration(snapshot?.activeIncident?.mttrSeconds);
        showToast(`Incident resolved — MTTR ${mttr} — Post-mortem ready`, 'emerald');
      } else if (nextStatus === 'ESCALATED' && prevStatus) {
        alertAudio.playAnomaly();
        showToast('Patch rolled back — incident escalated for re-review', 'rose');
      }
    }
  }, [snapshot?.activeIncident?.status, snapshot?.activeIncident?.mttrSeconds, showToast]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginBusy(true);
    setLoginError(null);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ token: loginToken }),
      });
      const data = await res.json();
      if (!res.ok) {
        setLoginError(data.error || 'Authentication failed.');
        return;
      }
      setLoginToken('');
      setAuthState({ checked: true, required: true, authenticated: true });
    } catch {
      setLoginError('Unable to reach server.');
    } finally {
      setLoginBusy(false);
    }
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    } finally {
      setSnapshot(null);
      setTraces([]);
      setAuthState((prev) => ({ ...prev, authenticated: false }));
    }
  };

  const handleToggleSound = () => {
    setSoundOn((prev) => {
      const next = !prev;
      alertAudio.setEnabled(next);
      return next;
    });
  };

  const handleSelectService = useCallback((id: ServiceId) => {
    setSelectedService(id);
    setActiveTab('inspector');
  }, []);

  const handleInjectChaos = useCallback(
    async (scenarioId: ChaosScenarioId) => {
      setBusy(true);
      setTraces([]);
      try {
        const res = await fetch('/api/chaos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scenarioId }),
        });
        const data = await res.json();
        if (!res.ok) {
          showToast(data.error || 'Could not inject chaos scenario.', 'rose');
          return;
        }
        setSnapshot(data.snapshot);
        setActiveTab('swarm');
        showToast('Chaos injected — Observer Agent watching metric streams', 'info');
      } finally {
        setBusy(false);
      }
    },
    [showToast],
  );

  const handleResetMesh = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/chaos/clear', { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setSnapshot(data.snapshot);
        setTraces([]);
        setActiveTab('swarm');
        showToast('Mesh reset to nominal baseline', 'emerald');
      }
    } finally {
      setBusy(false);
    }
  }, [showToast]);

  const handleDecision = useCallback(
    async (incidentId: string, action: 'approve' | 'reject' | 'rollback') => {
      setBusy(true);
      try {
        const res = await fetch(`/api/incident/${encodeURIComponent(incidentId)}/decision`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action }),
        });
        const data = await res.json();
        if (!res.ok) {
          showToast(data.error || 'Action rejected by state machine.', 'rose');
          return;
        }
        setSnapshot(data.snapshot);
        if (action === 'approve') {
          showToast('Canary rollout initiated — verifying green SLOs', 'info');
        } else if (action === 'reject') {
          showToast('Patch rejected — Remediation Agent drafting alternative', 'info');
        }
      } finally {
        setBusy(false);
      }
    },
    [showToast],
  );

  const handleOpenIncident = useCallback((incidentId: string) => {
    setSelectedIncidentId(incidentId);
    setView('incidents');
  }, []);

  const hasActiveIncident = Boolean(
    snapshot?.activeIncident && snapshot.activeIncident.status !== 'RESOLVED',
  );

  return (
    <div className="bg-dot-grid flex h-screen flex-col overflow-hidden text-[#F4F5F7]">
      {/* Global Top Bar — clean single-row, 3-zone contract */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-8 border-b border-white/[0.07] bg-[#0B0C12]/95 px-5 backdrop-blur-sm">
        <button
          type="button"
          onClick={() => {
            setView('war-room');
            setSelectedIncidentId(null);
          }}
          className="flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <HexLogo />
          <span className="text-[14px] font-bold tracking-tight text-white">
            ForgePulse
          </span>
        </button>

        <nav className="flex items-center gap-6 text-[12.5px] font-medium">
          {(
            [
              { id: 'war-room', label: 'War Room' },
              { id: 'incidents', label: 'Incidents' },
              { id: 'docs', label: 'Docs' },
            ] as Array<{ id: ViewMode; label: string }>
          ).map((item) => {
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setView(item.id);
                  if (item.id !== 'incidents') setSelectedIncidentId(null);
                }}
                className={`relative py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active ? 'text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {item.label}
                {active && (
                  <motion.span
                    layoutId="nav-underline"
                    className="absolute left-0 right-0 -bottom-[11px] h-[2px] bg-[#22D3EE]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          {canConnect && (
            <span
              className={`hidden sm:inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${
                sseConnected
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-amber-500/35 bg-amber-500/10 text-amber-300'
              }`}
              title={sseConnected ? 'SSE telemetry stream connected' : 'Reconnecting to SSE stream'}
            >
              {sseConnected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
              <span>{sseConnected ? 'LIVE' : 'RETRY'}</span>
            </span>
          )}
          <span className="hidden md:inline font-mono text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
            {utcClock}
          </span>
          <button
            type="button"
            onClick={handleToggleSound}
            className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              soundOn
                ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-200'
                : 'border-white/[0.08] bg-white/[0.03] text-slate-400 hover:text-slate-200'
            }`}
            title={soundOn ? 'Mute alert sounds' : 'Enable subtle alert sounds'}
          >
            {soundOn ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            <span>{soundOn ? 'Audio on' : 'Muted'}</span>
          </button>
          {authState.required && authState.authenticated && (
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.08] px-2 py-1 text-[11px] text-slate-300 transition-colors cursor-pointer"
              title="Sign out"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </header>

      {authState.checked && authState.required && !authState.authenticated ? (
        <main className="flex flex-1 items-center justify-center p-6">
          <form
            onSubmit={(e) => void handleLogin(e)}
            className="w-full max-w-sm rounded-xl border border-white/[0.09] bg-[#0E1016] p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-500/35 bg-cyan-500/10">
                <Lock className="h-4 w-4 text-cyan-300" />
              </div>
              <div>
                <h1 className="text-[15px] font-semibold text-white">Operator Sign-In</h1>
                <p className="text-[11.5px] text-slate-400">
                  Enter your ForgePulse control token to start a session.
                </p>
              </div>
            </div>
            <input
              type="password"
              value={loginToken}
              onChange={(e) => setLoginToken(e.target.value)}
              placeholder="Control token"
              autoComplete="current-password"
              className="w-full rounded-lg border border-white/[0.1] bg-[#090B10] px-3 py-2 font-mono text-[12.5px] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/70"
            />
            {loginError && (
              <p className="text-[11.5px] text-rose-400">{loginError}</p>
            )}
            <button
              type="submit"
              disabled={loginBusy || !loginToken.trim()}
              className="w-full rounded-lg bg-[#22D3EE] hover:bg-[#38E2FC] disabled:opacity-50 px-4 py-2 text-[12.5px] font-semibold text-[#061318] transition-colors cursor-pointer"
            >
              {loginBusy ? 'Verifying…' : 'Sign in'}
            </button>
          </form>
        </main>
      ) : (
        <>

      {/* Main Content */}
      {view === 'war-room' && (
        <main className="flex flex-1 flex-col gap-3 overflow-y-auto lg:overflow-hidden p-3">
          {/* Compact Telemetry Summary Strip */}
          {snapshot ? (
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-lg border border-white/[0.06] bg-[#0E1016]/90 px-4 py-2 shrink-0 text-[11.5px]">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1 font-mono tabular-nums">
                <div>
                  <span className="text-slate-500 mr-1.5">RPS</span>
                  <span className="text-white font-semibold">
                    {snapshot.meshStats.rps.toLocaleString()}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 mr-1.5">p99</span>
                  <span
                    className={`font-semibold ${
                      snapshot.meshStats.p99 > 1200
                        ? 'text-rose-400'
                        : snapshot.meshStats.p99 > 400
                          ? 'text-amber-400'
                          : 'text-emerald-400'
                    }`}
                  >
                    {Math.round(snapshot.meshStats.p99)}ms
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 mr-1.5">Error</span>
                  <span
                    className={`font-semibold ${
                      snapshot.meshStats.errorRate > 8
                        ? 'text-rose-400'
                        : snapshot.meshStats.errorRate > 2
                          ? 'text-amber-400'
                          : 'text-slate-100'
                    }`}
                  >
                    {snapshot.meshStats.errorRate.toFixed(2)}%
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 mr-1.5">Uptime</span>
                  <span className="text-slate-100 font-semibold">
                    {snapshot.uptimePct.toFixed(2)}%
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 mr-1.5">Active Incidents</span>
                  <span
                    className={`font-semibold ${
                      snapshot.meshStats.activeIncidents > 0 ? 'text-rose-400' : 'text-emerald-400'
                    }`}
                  >
                    {snapshot.meshStats.activeIncidents}
                  </span>
                </div>
                {snapshot.revenueAtRiskTotal > 0 && (
                  <div>
                    <span className="text-slate-500 mr-1.5">Est. Risk</span>
                    <span className="text-rose-300 font-semibold">
                      {formatCurrency(snapshot.revenueAtRiskTotal)}
                    </span>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 font-mono text-[10.5px] text-slate-400">
                <span>{snapshot.environment}</span>
                <span className="text-slate-700">·</span>
                <span className={snapshot.aiMode === 'gemini' ? 'text-violet-300' : 'text-amber-300'}>
                  {snapshot.aiMode === 'gemini' ? 'LIVE GEMINI' : 'MOCK MODE'}
                </span>
                <span className="text-slate-700">·</span>
                <span>seed {snapshot.seed}</span>
              </div>
            </div>
          ) : (
            <div className="h-[38px] rounded-lg border border-white/[0.06] bg-[#0E1016] animate-pulse shrink-0" />
          )}

          {/* Primary 12-Col War Room Split */}
          {snapshot ? (
            <>
              <div className="grid flex-1 min-h-[400px] grid-cols-1 lg:grid-cols-12 gap-3 lg:overflow-hidden">
                <div className="lg:col-span-7 min-h-[380px] lg:min-h-0 h-full">
                  <ErrorBoundary label="Mesh topology">
                    <TopologyCanvas
                      snapshot={snapshot}
                      selectedService={selectedService}
                      onSelectService={handleSelectService}
                    />
                  </ErrorBoundary>
                </div>
                <div className="lg:col-span-5 min-h-[380px] lg:min-h-0 h-full overflow-hidden">
                  <ErrorBoundary label="Agent deck">
                    <AgentDeck
                      snapshot={snapshot}
                      traces={traces}
                      activeTab={activeTab}
                      onChangeTab={setActiveTab}
                      selectedService={selectedService}
                      onDecision={handleDecision}
                      decisionBusy={busy}
                      onOpenIncident={handleOpenIncident}
                    />
                  </ErrorBoundary>
                </div>
              </div>

              {/* Bottom Strip: Chaos Console + Rolling 60s Charts */}
              <div className="grid shrink-0 grid-cols-1 lg:grid-cols-12 gap-3 lg:h-[196px]">
                <div className="lg:col-span-5 min-h-[180px] lg:min-h-0 h-full">
                  <ChaosConsole
                    scenarios={scenarios}
                    hasActiveIncident={hasActiveIncident}
                    busy={busy}
                    onInject={handleInjectChaos}
                    onReset={handleResetMesh}
                  />
                </div>
                <div className="lg:col-span-7 min-h-[180px] lg:min-h-0 h-full">
                  <ErrorBoundary label="Metrics charts">
                    <MetricsCharts history={snapshot.history} markers={snapshot.markers} />
                  </ErrorBoundary>
                </div>
              </div>
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center rounded-xl border border-white/[0.07] bg-[#0E1016] text-[13px] text-slate-400">
              Connecting to ForgePulse telemetry stream…
            </div>
          )}
        </main>
      )}

      {view === 'incidents' && (
        <main className="flex-1 overflow-hidden">
          <ErrorBoundary label="Incidents view">
            <Suspense
              fallback={
                <div className="flex h-full items-center justify-center text-[13px] text-slate-400">
                  Loading incident history…
                </div>
              }
            >
              <IncidentsView
                selectedIncidentId={selectedIncidentId}
                onSelectIncident={setSelectedIncidentId}
              />
            </Suspense>
          </ErrorBoundary>
        </main>
      )}

      {view === 'docs' && (
        <main className="flex-1 overflow-hidden">
          <ErrorBoundary label="Documentation view">
            <Suspense
              fallback={
                <div className="flex h-full items-center justify-center text-[13px] text-slate-400">
                  Loading architecture docs…
                </div>
              }
            >
              <DocsView scenarios={scenarios} />
            </Suspense>
          </ErrorBoundary>
        </main>
      )}
        </>
      )}

      {/* Subtle Floating Toast */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className={`fixed bottom-5 right-5 z-50 rounded-lg border px-4 py-2.5 text-[12px] font-medium shadow-2xl backdrop-blur-md ${
              toast.tone === 'emerald'
                ? 'border-emerald-500/40 bg-[#0D1A15]/95 text-emerald-200'
                : toast.tone === 'rose'
                  ? 'border-rose-500/40 bg-[#1B0E13]/95 text-rose-200'
                  : 'border-cyan-500/40 bg-[#0D171C]/95 text-cyan-100'
            }`}
          >
            {toast.text}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
