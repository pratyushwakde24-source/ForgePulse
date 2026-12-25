import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Download,
  FileText,
  Search,
} from 'lucide-react';
import type { IncidentDetail, IncidentSummary } from '../shared/types.ts';
import { formatCurrency, formatDuration, formatShortDate, formatUtcTime } from '../lib/format.ts';
import { CodeDiffViewer } from './CodeDiffViewer.tsx';

/** Safe, declarative Markdown renderer (no dangerouslySetInnerHTML). */
function MarkdownArticle({ content }: { content: string }) {
  const lines = content.split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Code block
    if (line.startsWith('```')) {
      const lang = line.slice(3).trim();
      const buf: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].startsWith('```')) {
        buf.push(lines[i]);
        i += 1;
      }
      blocks.push(
        <pre
          key={`code-${i}`}
          className="fp-scroll overflow-x-auto rounded-lg border border-white/[0.08] bg-[#090B10] p-3 font-mono text-[11px] leading-relaxed text-slate-200 my-3"
        >
          {lang === 'diff'
            ? buf.map((dl, di) => (
                <div
                  key={di}
                  className={
                    dl.startsWith('+')
                      ? 'text-emerald-300 bg-emerald-500/10 px-1'
                      : dl.startsWith('-')
                        ? 'text-rose-300 bg-rose-500/10 px-1'
                        : 'text-slate-400 px-1'
                  }
                >
                  {dl || ' '}
                </div>
              ))
            : buf.join('\n')}
        </pre>,
      );
      i += 1;
      continue;
    }

    // Markdown table
    if (line.startsWith('|') && i + 1 < lines.length && lines[i + 1].includes('---')) {
      const headers = line
        .split('|')
        .map((c) => c.trim())
        .filter(Boolean);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].startsWith('|')) {
        rows.push(
          lines[i]
            .split('|')
            .map((c) => c.trim())
            .filter(Boolean),
        );
        i += 1;
      }
      blocks.push(
        <div key={`tbl-${i}`} className="overflow-x-auto my-3 rounded-lg border border-white/[0.07]">
          <table className="w-full text-left text-[12px]">
            <thead className="bg-[#12151E] text-slate-400 font-medium border-b border-white/[0.07]">
              <tr>
                {headers.map((h, hi) => (
                  <th key={hi} className="px-3 py-2">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {rows.map((r, ri) => (
                <tr key={ri} className="text-slate-300">
                  {r.map((c, ci) => (
                    <td key={ci} className="px-3 py-2 font-mono text-[11px]">
                      {c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    if (line.startsWith('# ')) {
      blocks.push(
        <h1 key={i} className="text-[20px] font-semibold text-white tracking-tight mt-1 mb-3">
          {line.slice(2)}
        </h1>,
      );
    } else if (line.startsWith('## ')) {
      blocks.push(
        <h2 key={i} className="text-[14px] font-semibold text-slate-100 mt-5 mb-2 pb-1 border-b border-white/[0.06]">
          {line.slice(3)}
        </h2>,
      );
    } else if (line.startsWith('### ')) {
      blocks.push(
        <h3 key={i} className="text-[13px] font-semibold text-slate-200 mt-4 mb-1.5">
          {line.slice(4)}
        </h3>,
      );
    } else if (/^---+$/.test(line.trim())) {
      blocks.push(<hr key={i} className="my-4 border-white/[0.08]" />);
    } else if (line.startsWith('- ') || line.startsWith('* ') || /^\d+\.\s/.test(line)) {
      const cleaned = line.replace(/^([-*]\s+|\d+\.\s+)/, '').replace(/^\[ \]\s*/, '☐ ');
      blocks.push(
        <div key={i} className="text-[12.5px] text-slate-300 leading-relaxed pl-3 my-1">
          {renderInline(cleaned)}
        </div>,
      );
    } else if (line.trim() === '') {
      blocks.push(<div key={i} className="h-1.5" />);
    } else {
      blocks.push(
        <p key={i} className="text-[12.5px] text-slate-300 leading-relaxed my-1">
          {renderInline(line)}
        </p>,
      );
    }
    i += 1;
  }

  return <div className="max-w-[78ch]">{blocks}</div>;
}

function renderInline(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((tok, idx) => {
    if (tok.startsWith('**') && tok.endsWith('**')) {
      return (
        <strong key={idx} className="font-semibold text-slate-100">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    if (tok.startsWith('`') && tok.endsWith('`')) {
      return (
        <code
          key={idx}
          className="rounded bg-white/[0.07] px-1 py-0.5 font-mono text-[11px] text-cyan-200"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{tok}</span>;
  });
}

interface IncidentsViewProps {
  selectedIncidentId: string | null;
  onSelectIncident: (id: string | null) => void;
}

export function IncidentsView({
  selectedIncidentId,
  onSelectIncident,
}: IncidentsViewProps) {
  const [incidents, setIncidents] = useState<IncidentSummary[]>([]);
  const [detail, setDetail] = useState<IncidentDetail | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'RESOLVED' | 'ACTIVE'>('ALL');

  useEffect(() => {
    let cancelled = false;
    setLoadingList(true);
    fetch('/api/incidents')
      .then((r) => r.json())
      .then((data: { incidents: IncidentSummary[] }) => {
        if (!cancelled) setIncidents(data.incidents ?? []);
      })
      .catch(() => {
        if (!cancelled) setIncidents([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingList(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedIncidentId]);

  useEffect(() => {
    if (!selectedIncidentId) {
      setDetail(null);
      setDetailError(null);
      return;
    }
    let cancelled = false;
    setLoadingDetail(true);
    setDetailError(null);
    fetch(`/api/incident/${encodeURIComponent(selectedIncidentId)}`, { credentials: 'same-origin' })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data: IncidentDetail) => {
        if (!cancelled) setDetail(data);
      })
      .catch(() => {
        if (!cancelled) {
          setDetail(null);
          setDetailError('Could not load incident record. Please retry.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedIncidentId, refreshTick]);

  // Auto-subscribe via SSE when an incident is resolved (or resolving) and post-mortem is still generating
  const awaitingPostMortem = Boolean(
    selectedIncidentId && detail && !detail.postMortem && detail.status === 'RESOLVED',
  );
  useEffect(() => {
    if (!selectedIncidentId || !awaitingPostMortem) return;
    let cancelled = false;
    const es = new EventSource(`/api/incident/${encodeURIComponent(selectedIncidentId)}/stream`, {
      withCredentials: true,
    });
    const handleTrace = (event: MessageEvent<string>) => {
      try {
        const ev = JSON.parse(event.data) as { eventType?: string };
        if (ev.eventType === 'postmortem_ready' && !cancelled) {
          setRefreshTick((t) => t + 1);
          es.close();
        }
      } catch {
        // Ignore malformed frame
      }
    };
    es.addEventListener('trace', handleTrace);

    // Bounded fallback poll in case the SSE event arrived before subscription
    const fallbackTimer = setTimeout(() => {
      if (!cancelled) setRefreshTick((t) => t + 1);
    }, 3500);

    return () => {
      cancelled = true;
      clearTimeout(fallbackTimer);
      es.close();
    };
  }, [selectedIncidentId, awaitingPostMortem]);

  const filtered = useMemo(
    () =>
      incidents
        .filter((inc) => {
          if (statusFilter === 'RESOLVED') return inc.status === 'RESOLVED';
          if (statusFilter === 'ACTIVE') return inc.status !== 'RESOLVED';
          return true;
        })
        .filter((inc) => {
          if (!query.trim()) return true;
          const q = query.toLowerCase();
          return (
            inc.scenarioName.toLowerCase().includes(q) ||
            inc.affectedService.toLowerCase().includes(q) ||
            inc.id.toLowerCase().includes(q)
          );
        }),
    [incidents, query, statusFilter],
  );

  if (selectedIncidentId) {
    return (
      <div className="fp-scroll h-full overflow-y-auto px-6 py-5 max-w-[1280px] mx-auto w-full">
        <div className="flex items-center justify-between gap-4 mb-5">
          <button
            type="button"
            onClick={() => onSelectIncident(null)}
            className="flex items-center gap-1.5 text-[12px] font-medium text-slate-400 hover:text-white transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to incident history</span>
          </button>

          {detail?.postMortem && (
            <a
              href={`/api/incident/${encodeURIComponent(detail.id)}/postmortem?format=md`}
              className="flex items-center gap-1.5 rounded-lg bg-[#22D3EE] hover:bg-[#38E2FC] px-3 py-1.5 text-[12px] font-semibold text-[#061318] transition-colors whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download Markdown</span>
            </a>
          )}
        </div>

        {loadingDetail ? (
          <div className="rounded-xl border border-white/[0.07] bg-[#0E1016] p-8 text-[13px] text-slate-400">
            Loading incident replay…
          </div>
        ) : !detail ? (
          <div className="rounded-xl border border-white/[0.07] bg-[#0E1016] p-8 text-[13px] text-slate-400">
            Incident record could not be loaded.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 space-y-5">
              {/* Post-Mortem Markdown Viewer */}
              <div className="rounded-xl border border-white/[0.07] bg-[#0E1016] p-6">
                <div className="flex items-center justify-between mb-4 pb-3 border-b border-white/[0.06]">
                  <div className="flex items-center gap-2">
                    <FileText className="h-4 w-4 text-emerald-400" />
                    <span className="text-[13px] font-semibold text-white">Post-mortem report</span>
                  </div>
                  {detail.postMortem && (
                    <span className="font-mono text-[10.5px] text-slate-500">
                      source: {detail.postMortem.source}
                    </span>
                  )}
                </div>

                {detail.postMortem ? (
                  <MarkdownArticle content={detail.postMortem.markdown} />
                ) : detail.status === 'RESOLVED' ? (
                  <div className="space-y-3 py-4">
                    <div className="flex items-center gap-2.5 text-[13px] font-medium text-cyan-200">
                      <span className="h-2 w-2 rounded-full bg-cyan-400 fp-blink" />
                      <span>Generating AI post-mortem report…</span>
                    </div>
                    <p className="text-[12px] text-slate-400 max-w-md leading-relaxed">
                      The Post-Mortem agent is archiving the final timeline and report. This view will update automatically as soon as it is ready.
                    </p>
                    <button
                      type="button"
                      onClick={() => setRefreshTick((t) => t + 1)}
                      className="rounded-lg border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.09] px-3 py-1.5 text-[11.5px] font-medium text-slate-200 transition-colors cursor-pointer"
                    >
                      Refresh now
                    </button>
                  </div>
                ) : (
                  <p className="text-[12.5px] text-slate-400">
                    Post-mortem will be generated automatically once this incident verifies recovery and resolves.
                  </p>
                )}
                {detailError && (
                  <p className="mt-2 text-[11.5px] text-rose-400">{detailError}</p>
                )}
              </div>

              {detail.remediation && (
                <CodeDiffViewer
                  file={detail.remediation.patch.file}
                  language={detail.remediation.patch.language}
                  additions={detail.remediation.patch.additions}
                  deletions={detail.remediation.patch.deletions}
                  originalCode={detail.remediation.patch.originalCode}
                  patchedCode={detail.remediation.patch.patchedCode}
                  unifiedDiff={detail.remediation.patch.unifiedDiff}
                  maxHeightClass="max-h-[320px]"
                />
              )}
            </div>

            <div className="lg:col-span-5 space-y-4">
              <div className="rounded-xl border border-white/[0.07] bg-[#0E1016] p-4 grid grid-cols-2 gap-3 font-mono text-[11px] tabular-nums">
                <div>
                  <div className="text-slate-500 text-[10px]">Severity</div>
                  <div className="text-rose-300 font-semibold mt-0.5">{detail.severity}</div>
                </div>
                <div>
                  <div className="text-slate-500 text-[10px]">Status</div>
                  <div className="text-emerald-300 font-semibold mt-0.5">{detail.status}</div>
                </div>
                <div>
                  <div className="text-slate-500 text-[10px]">MTTR</div>
                  <div className="text-white font-semibold mt-0.5">
                    {formatDuration(detail.mttrSeconds)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 text-[10px]">Est. Revenue Risk</div>
                  <div className="text-white font-semibold mt-0.5">
                    {formatCurrency(detail.revenueAtRiskUsd)}
                  </div>
                </div>
              </div>

              {/* Agent Timeline Replay */}
              <div className="rounded-xl border border-white/[0.07] bg-[#0E1016] p-4">
                <div className="text-[12px] font-semibold text-white mb-3">
                  Agent trace replay ({detail.traces.length})
                </div>
                <div className="space-y-2.5">
                  {detail.traces.map((tr) => (
                    <div
                      key={tr.id}
                      className="rounded-lg border border-white/[0.06] bg-[#12151E] p-2.5"
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-cyan-300 capitalize">
                          {tr.agent} · {tr.statusVerb}
                        </span>
                        <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                          {formatUtcTime(tr.ts)}
                        </span>
                      </div>
                      <p className="mt-1 text-[11.5px] text-slate-300 leading-snug">
                        {tr.message}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="fp-scroll h-full overflow-y-auto px-6 py-6 max-w-[1220px] mx-auto w-full">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
        <div>
          <h1 className="text-[22px] font-semibold text-white tracking-tight">
            Incident history
          </h1>
          <p className="mt-1 text-[13px] text-slate-400">
            Auditable archive of autonomous detections, root-cause traces, remediation diffs, and post-mortems.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search scenario or service…"
              className="w-[220px] rounded-lg border border-white/[0.09] bg-[#0E1016] pl-8 pr-3 py-1.5 text-[12px] text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/60"
            />
          </div>

          <div className="flex items-center rounded-lg border border-white/[0.08] bg-[#0E1016] p-0.5 text-[11px] font-medium">
            {(['ALL', 'RESOLVED', 'ACTIVE'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                  statusFilter === st
                    ? 'bg-white/10 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {st === 'ALL' ? 'All' : st === 'RESOLVED' ? 'Resolved' : 'Active'}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-white/[0.07] bg-[#0E1016]">
        {loadingList ? (
          <div className="p-8 text-[13px] text-slate-400">Loading incidents…</div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center">
            <div className="text-[13px] font-medium text-slate-200">No matching incidents</div>
            <p className="mt-1 text-[12px] text-slate-500">
              Try clearing your filter or inject a chaos scenario from the War Room.
            </p>
          </div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.07] bg-[#12151E] text-[11px] font-medium text-slate-400">
                <th className="px-4 py-2.5">Scenario</th>
                <th className="px-4 py-2.5">Service</th>
                <th className="px-4 py-2.5">Severity</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5 text-right">MTTR</th>
                <th className="px-4 py-2.5 text-right">Est. Risk</th>
                <th className="px-4 py-2.5 text-right">Started</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] text-[12.5px]">
              {filtered.map((inc) => (
                <tr
                  key={inc.id}
                  onClick={() => onSelectIncident(inc.id)}
                  className="hover:bg-white/[0.03] transition-colors cursor-pointer"
                >
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-100">{inc.scenarioName}</div>
                    <div className="font-mono text-[10px] text-slate-500">{inc.id}</div>
                  </td>
                  <td className="px-4 py-3 font-mono text-[11.5px] text-cyan-300">
                    {inc.affectedService}
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] text-rose-300">
                    {inc.severity}
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px]">
                    <span
                      className={
                        inc.status === 'RESOLVED' ? 'text-emerald-400' : 'text-amber-300'
                      }
                    >
                      {inc.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-[11.5px] text-slate-200 tabular-nums">
                    {formatDuration(inc.mttrSeconds)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-[11.5px] text-slate-300 tabular-nums">
                    {formatCurrency(inc.revenueAtRiskUsd)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-[11px] text-slate-400 tabular-nums">
                    {formatShortDate(inc.startedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
