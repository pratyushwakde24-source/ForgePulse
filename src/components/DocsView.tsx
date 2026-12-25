import type { ScenarioDescriptor } from '../shared/types.ts';

interface DocsViewProps {
  scenarios: ScenarioDescriptor[];
}

export function DocsView({ scenarios }: DocsViewProps) {
  return (
    <div className="fp-scroll h-full overflow-y-auto px-6 py-6 max-w-[1120px] mx-auto w-full space-y-8 pb-12">
      <div>
        <h1 className="text-[24px] font-semibold text-white tracking-tight">
          Architecture &amp; reliability model
        </h1>
        <p className="mt-1.5 text-[13.5px] text-slate-400 max-w-[70ch] leading-relaxed">
          ForgePulse separates deterministic fault detection and patch validation from LLM narration. Detection, dependency correlation, and rollback logic execute cleanly with zero external API keys.
        </p>
      </div>

      {/* Inline crisp SVG Architecture Diagram */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0E1016] p-5">
        <div className="text-[12px] font-semibold text-slate-200 mb-4">
          End-to-end control loop
        </div>
        <div className="overflow-x-auto">
          <svg viewBox="0 0 920 190" className="w-full min-w-[720px] h-auto">
            <defs>
              <marker id="arrowCyan" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="#22D3EE" />
              </marker>
            </defs>

            {[
              { x: 16, title: 'Sim Engine', sub: '500ms tick · Mulberry32', stroke: '#10B981' },
              { x: 168, title: 'Observer', sub: 'Welford z-score >= 3.0σ', stroke: '#F59E0B' },
              { x: 320, title: 'Diagnostician', sub: 'Dependency walk + git diff', stroke: '#8B5CF6' },
              { x: 472, title: 'Remediation', sub: 'Shadow canary sandbox', stroke: '#22D3EE' },
              { x: 624, title: 'Commander', sub: 'HITL approve / reject', stroke: '#F43F5E' },
              { x: 776, title: 'Post-Mortem', sub: 'Markdown + archive', stroke: '#10B981' },
            ].map((box, idx) => (
              <g key={box.title}>
                <rect
                  x={box.x}
                  y={36}
                  width={128}
                  height={72}
                  rx={10}
                  fill="#12151E"
                  stroke={box.stroke}
                  strokeOpacity={0.55}
                  strokeWidth={1.3}
                />
                <text
                  x={box.x + 64}
                  y={68}
                  textAnchor="middle"
                  fill="#F8FAFC"
                  fontSize="12"
                  fontWeight="600"
                  fontFamily="Plus Jakarta Sans, sans-serif"
                >
                  {box.title}
                </text>
                <text
                  x={box.x + 64}
                  y={88}
                  textAnchor="middle"
                  fill="#94A3B8"
                  fontSize="9.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {box.sub}
                </text>
                {idx < 5 && (
                  <line
                    x1={box.x + 130}
                    y1={72}
                    x2={box.x + 148}
                    y2={72}
                    stroke="#22D3EE"
                    strokeOpacity={0.65}
                    strokeWidth={1.4}
                    markerEnd="url(#arrowCyan)"
                  />
                )}
              </g>
            ))}

            {/* SSE & Narration bar */}
            <rect
              x={16}
              y={132}
              width={888}
              height={40}
              rx={8}
              fill="#0A0C12"
              stroke="rgba(255,255,255,0.08)"
              strokeWidth={1}
            />
            <text
              x={460}
              y={156}
              textAnchor="middle"
              fill="#94A3B8"
              fontSize="10.5"
              fontFamily="JetBrains Mono, monospace"
            >
              SSE Streams (/api/mesh/stream · /api/agent/stream)  ·  Persistent Incident Archive  ·  Optional Gemini Narration Layer
            </text>
          </svg>
        </div>
      </div>

      {/* Z-Score Explainer */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl border border-white/[0.07] bg-[#0E1016] p-5 space-y-2.5">
          <h2 className="text-[14px] font-semibold text-white">How anomaly detection works</h2>
          <p className="text-[12.5px] text-slate-400 leading-relaxed">
            Each microservice maintains a rolling Welford mean and variance tracker over baseline p99 latency and error rate. When a fault hits, baseline accumulation freezes so sustained incidents keep an elevated z-score without drifting.
          </p>
          <div className="rounded-lg border border-white/[0.06] bg-[#090B10] px-3.5 py-2.5 font-mono text-[12px] text-cyan-200">
            z = (x − μ) / max(σ, σ_min) &nbsp;·&nbsp; alert threshold z ≥ 3.0
          </div>
          <p className="text-[11.5px] text-slate-500">
            Status gates: Degraded when p99 &gt; 400ms or error rate &gt; 2%. Critical when p99 &gt; 1,200ms or error rate &gt; 8%.
          </p>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0E1016] p-5 space-y-2.5">
          <h2 className="text-[14px] font-semibold text-white">Simulation transparency</h2>
          <p className="text-[12.5px] text-slate-400 leading-relaxed">
            The microservice mesh is a high-fidelity, deterministic in-memory simulation engine powered by a seeded Mulberry32 PRNG. No real Kubernetes cluster, database container, or cloud bill is required.
          </p>
          <p className="text-[12.5px] text-slate-400 leading-relaxed">
            Same chaos scenario + same seed produces identical metric curves, anomaly onset ticks, root-cause correlations, and remediation diffs — making live engineering demos reproducible.
          </p>
        </div>
      </div>

      {/* Scenario Catalog */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0E1016] p-5">
        <h2 className="text-[14px] font-semibold text-white mb-3">Scenario catalog</h2>
        <div className="divide-y divide-white/[0.06]">
          {scenarios.map((sc) => (
            <div key={sc.id} className="py-3 grid grid-cols-1 md:grid-cols-12 gap-2 text-[12px]">
              <div className="md:col-span-3">
                <div className="font-semibold text-slate-100">{sc.name}</div>
                <div className="font-mono text-[10px] text-rose-300">
                  {sc.severity} · {sc.targetService}
                </div>
              </div>
              <div className="md:col-span-5 text-slate-400 leading-snug">{sc.symptom}</div>
              <div className="md:col-span-4 font-mono text-[10.5px] text-cyan-300 md:text-right break-all">
                {sc.guiltyFile}
                {sc.commitSha ? ` (${sc.commitSha})` : ''}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
