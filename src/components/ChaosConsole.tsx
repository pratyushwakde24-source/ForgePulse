import { useState } from 'react';
import { Flame, RotateCcw, ShieldAlert, Skull, Zap } from 'lucide-react';
import type { ChaosScenarioId, ScenarioDescriptor } from '../shared/types.ts';

const SCENARIO_ICONS: Record<ChaosScenarioId, typeof Flame> = {
  'cache-stampede': Flame,
  'n-plus-one': ShieldAlert,
  'retry-storm': Zap,
  'poison-message': Skull,
};

interface ChaosConsoleProps {
  scenarios: ScenarioDescriptor[];
  hasActiveIncident: boolean;
  busy: boolean;
  onInject: (id: ChaosScenarioId) => Promise<void>;
  onReset: () => Promise<void>;
}

export function ChaosConsole({
  scenarios,
  hasActiveIncident,
  busy,
  onInject,
  onReset,
}: ChaosConsoleProps) {
  const [confirming, setConfirming] = useState<ChaosScenarioId | null>(null);

  return (
    <div className="flex h-full flex-col rounded-xl border border-white/[0.07] bg-[#0E1016] p-3">
      <div className="flex items-center justify-between gap-2 mb-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[12px] font-semibold text-slate-200 whitespace-nowrap">
            Chaos console
          </span>
          <span className="text-slate-600 hidden sm:inline">·</span>
          <span className="text-[11px] text-slate-500 truncate hidden sm:inline">
            {hasActiveIncident
              ? 'Incident active — injectors locked'
              : 'Deterministic fault injection'}
          </span>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setConfirming(null);
            void onReset();
          }}
          className="flex items-center gap-1 rounded-md border border-white/[0.09] bg-white/[0.03] hover:bg-white/[0.08] disabled:opacity-40 px-2 py-1 text-[10.5px] font-medium text-slate-300 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
        >
          <RotateCcw className="h-3 w-3" />
          <span>Reset mesh</span>
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2 flex-1 min-h-0">
        {scenarios.map((sc) => {
          const Icon = SCENARIO_ICONS[sc.id];
          const isConfirm = confirming === sc.id;
          return (
            <div
              key={sc.id}
              className="relative flex flex-col justify-between rounded-lg border border-white/[0.07] bg-[#12151E] px-2.5 py-2 hover:border-white/[0.14] transition-colors"
            >
              <div>
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Icon className="h-3.5 w-3.5 text-rose-400 shrink-0" />
                    <span className="text-[11.5px] font-semibold text-slate-100 truncate">
                      {sc.name}
                    </span>
                  </div>
                  <span className="font-mono text-[9.5px] text-slate-500 shrink-0">
                    {sc.severity}
                  </span>
                </div>
                <p className="mt-1 text-[10.5px] text-slate-400 leading-snug line-clamp-2">
                  {sc.shortDesc}
                </p>
              </div>

              <div className="mt-2 flex items-center justify-end gap-1.5">
                {isConfirm ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setConfirming(null)}
                      className="rounded px-2 py-0.5 text-[10px] text-slate-400 hover:text-white cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={busy || hasActiveIncident}
                      onClick={() => {
                        setConfirming(null);
                        void onInject(sc.id);
                      }}
                      className="rounded bg-rose-500 hover:bg-rose-400 disabled:opacity-40 px-2.5 py-0.5 text-[10px] font-semibold text-white transition-colors cursor-pointer"
                    >
                      Confirm
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={busy || hasActiveIncident}
                    title={hasActiveIncident ? 'Resolve active incident before injecting another' : sc.symptom}
                    onClick={() => setConfirming(sc.id)}
                    className="rounded border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-35 disabled:cursor-not-allowed px-2.5 py-0.5 text-[10.5px] font-medium text-rose-200 transition-colors cursor-pointer"
                  >
                    Inject
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
