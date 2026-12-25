import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  Bell,
  Box,
  Cpu,
  CreditCard,
  Database,
  Globe,
  HardDrive,
  LayoutGrid,
  Network,
  Shield,
  ShoppingCart,
  Zap,
} from 'lucide-react';
import type { CanaryState, MeshSnapshot, ServiceId, ServiceState } from '../shared/types.ts';

interface ServiceNodeData extends Record<string, unknown> {
  service: ServiceState;
  selected: boolean;
  isRootCause: boolean;
  onSelect: (id: ServiceId) => void;
}

interface CanaryNodeData extends Record<string, unknown> {
  canary: CanaryState;
}

const DEFAULT_POSITIONS: Record<ServiceId, { x: number; y: number }> = {
  internet: { x: 20, y: 185 },
  'api-gateway': { x: 205, y: 175 },
  'auth-service': { x: 420, y: 30 },
  'payments-service': { x: 420, y: 145 },
  'orders-service': { x: 420, y: 265 },
  'inventory-service': { x: 420, y: 380 },
  'redis-cache': { x: 660, y: 80 },
  'postgres-primary': { x: 660, y: 215 },
  'notifications-service': { x: 660, y: 345 },
};

function ServiceIcon({ id, className }: { id: ServiceId; className?: string }) {
  switch (id) {
    case 'internet':
      return <Globe className={className} />;
    case 'api-gateway':
      return <Network className={className} />;
    case 'auth-service':
      return <Shield className={className} />;
    case 'payments-service':
      return <CreditCard className={className} />;
    case 'orders-service':
      return <ShoppingCart className={className} />;
    case 'inventory-service':
      return <Box className={className} />;
    case 'notifications-service':
      return <Bell className={className} />;
    case 'postgres-primary':
      return <Database className={className} />;
    case 'redis-cache':
      return <HardDrive className={className} />;
  }
}

function MiniSparkline({ points, stroke }: { points: number[]; stroke: string }) {
  const w = 132;
  const h = 22;
  if (points.length < 2) return null;
  const max = Math.max(...points, 120);
  const min = Math.min(...points, 0);
  const span = Math.max(10, max - min);
  const d = points
    .map((p, i) => {
      const x = (i / (points.length - 1)) * w;
      const y = h - 2 - ((p - min) / span) * (h - 4);
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="overflow-visible">
      <path d={d} fill="none" stroke={stroke} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity={0.9} />
    </svg>
  );
}

const STATUS_STYLE = {
  HEALTHY: {
    border: 'border-emerald-500/35 hover:border-emerald-400/70',
    glow: '0 0 0 1px rgba(16,185,129,0.12), 0 8px 20px rgba(0,0,0,0.45)',
    stroke: '#10B981',
    text: 'text-emerald-400',
    label: 'Healthy',
  },
  DEGRADED: {
    border: 'border-amber-500/60 hover:border-amber-400',
    glow: '0 0 18px rgba(245,158,11,0.18), 0 8px 20px rgba(0,0,0,0.5)',
    stroke: '#F59E0B',
    text: 'text-amber-400',
    label: 'Degraded',
  },
  CRITICAL: {
    border: 'border-rose-500/85 hover:border-rose-400',
    glow: '0 0 24px rgba(244,63,94,0.28), 0 8px 20px rgba(0,0,0,0.55)',
    stroke: '#F43F5E',
    text: 'text-rose-400',
    label: 'Critical',
  },
  RECOVERING: {
    border: 'border-violet-500/65 hover:border-violet-400',
    glow: '0 0 18px rgba(139,92,246,0.2), 0 8px 20px rgba(0,0,0,0.5)',
    stroke: '#8B5CF6',
    text: 'text-violet-300',
    label: 'Recovering',
  },
} as const;

function ServiceNode({ data }: NodeProps<Node<ServiceNodeData>>) {
  const { service, selected, isRootCause, onSelect } = data;
  const st = STATUS_STYLE[service.status];
  const isEdge = service.type === 'edge';

  if (isEdge) {
    return (
      <button
        type="button"
        onClick={() => onSelect(service.id)}
        className={`group relative w-[132px] rounded-xl bg-[#0E1016]/95 border px-3 py-2.5 text-left transition-all duration-200 cursor-pointer ${
          selected ? 'border-cyan-400/80' : 'border-white/10 hover:border-cyan-400/50'
        }`}
        style={{ boxShadow: '0 8px 20px rgba(0,0,0,0.45)' }}
      >
        <div className="flex items-center gap-2 text-slate-200">
          <Globe className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
          <span className="text-[12px] font-semibold tracking-tight truncate">internet</span>
        </div>
        <div className="mt-2 font-mono text-[11px] text-slate-400 tabular-nums">
          <span className="text-slate-100 font-medium">{service.rps.toLocaleString()}</span> rps
        </div>
        <Handle type="source" position={Position.Right} className="!w-1.5 !h-1.5 !bg-cyan-400 !border-0" />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onSelect(service.id)}
      className={`group relative w-[164px] rounded-xl bg-[#0E1016]/95 border px-3 py-2.5 text-left transition-all duration-300 cursor-pointer ${
        st.border
      } ${selected ? 'ring-1 ring-cyan-400/70' : ''} ${service.status === 'CRITICAL' ? 'fp-node-critical' : ''}`}
      style={{ boxShadow: st.glow }}
    >
      <Handle type="target" position={Position.Left} className="!w-1.5 !h-1.5 !bg-white/30 !border-0" />
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <ServiceIcon id={service.id} className={`h-3.5 w-3.5 shrink-0 ${st.text}`} />
          <span className="text-[12px] font-semibold text-slate-100 tracking-tight truncate">
            {service.name}
          </span>
        </div>
        <span className="font-mono text-[10px] text-slate-500 shrink-0 tabular-nums">
          {service.replicas}x
        </span>
      </div>

      <div className="mt-1.5 flex items-baseline justify-between font-mono text-[10px] tabular-nums">
        <span className="text-slate-300">
          p99 <span className={`font-medium ${service.latencyP99 > 400 ? st.text : 'text-slate-100'}`}>{Math.round(service.latencyP99)}ms</span>
        </span>
        <span className={service.errorRate > 2 ? st.text : 'text-slate-400'}>
          {service.errorRate.toFixed(1)}% err
        </span>
      </div>

      <div className="mt-1.5 h-[22px]">
        <MiniSparkline points={service.sparkline} stroke={st.stroke} />
      </div>

      <div className="mt-1 flex items-center justify-between text-[10px] font-mono">
        <span className={`${st.text} font-medium`}>{st.label}</span>
        {isRootCause ? (
          <span className="text-rose-300 font-medium">Root cause</span>
        ) : (
          <span className="text-slate-500 tabular-nums">{Math.round(service.cpu)}% cpu</span>
        )}
      </div>

      <Handle type="source" position={Position.Right} className="!w-1.5 !h-1.5 !bg-white/30 !border-0" />
    </button>
  );
}

function CanaryNode({ data }: NodeProps<Node<CanaryNodeData>>) {
  const { canary } = data;
  return (
    <div
      className="w-[156px] rounded-xl bg-[#131122]/95 border border-violet-500/70 px-3 py-2.5 text-left"
      style={{ boxShadow: '0 0 22px rgba(139,92,246,0.28), 0 8px 20px rgba(0,0,0,0.5)' }}
    >
      <Handle type="target" position={Position.Left} className="!w-1.5 !h-1.5 !bg-violet-400 !border-0" />
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <Cpu className="h-3.5 w-3.5 text-violet-400 shrink-0" />
          <span className="text-[11px] font-semibold text-violet-100 truncate">canary shadow</span>
        </div>
        <Zap className="h-3 w-3 text-violet-400 shrink-0" />
      </div>
      <div className="mt-1 font-mono text-[10px] text-violet-300/90 tabular-nums">
        {canary.status === 'READY'
          ? 'Checks 4/4 passed'
          : canary.status === 'ROLLED_BACK'
            ? 'Rolled back'
            : canary.status === 'DEPLOYING'
              ? `Rollout ${canary.progress}%`
              : `Validating ${canary.progress}%`}
      </div>
      <div className="mt-1.5 h-1 w-full rounded-full bg-violet-950 overflow-hidden">
        <div
          className="h-full bg-violet-400 transition-all duration-300"
          style={{ width: `${Math.max(5, canary.progress)}%` }}
        />
      </div>
      <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-slate-400 tabular-nums">
        <span>p99 {canary.p99}ms</span>
        <span>{canary.syntheticRps} rps</span>
      </div>
    </div>
  );
}

const NODE_TYPES = {
  service: ServiceNode,
  canary: CanaryNode,
};

interface InnerProps {
  snapshot: MeshSnapshot;
  selectedService: ServiceId | null;
  onSelectService: (id: ServiceId) => void;
}

function TopologyInner({ snapshot, selectedService, onSelectService }: InnerProps) {
  const { fitView } = useReactFlow();
  const [lastWaveTick, setLastWaveTick] = useState<number | null>(null);
  const [showSweep, setShowSweep] = useState(false);

  useEffect(() => {
    if (snapshot.recoveryWaveAt && snapshot.recoveryWaveAt !== lastWaveTick) {
      setLastWaveTick(snapshot.recoveryWaveAt);
      setShowSweep(true);
      const timer = setTimeout(() => setShowSweep(false), 1900);
      return () => clearTimeout(timer);
    }
  }, [snapshot.recoveryWaveAt, lastWaveTick]);

  const handleAutoLayout = useCallback(() => {
    void fitView({ padding: 0.14, duration: 350 });
  }, [fitView]);

  const svcMap = useMemo(
    () => new Map(snapshot.services.map((s) => [s.id, s])),
    [snapshot.services],
  );

  const rootCauseService = snapshot.activeIncident?.rootCause?.service ?? null;

  const nodes: Node[] = useMemo(() => {
    const list: Node[] = snapshot.services.map((svc) => ({
      id: svc.id,
      type: 'service',
      position: DEFAULT_POSITIONS[svc.id],
      draggable: true,
      data: {
        service: svc,
        selected: selectedService === svc.id,
        isRootCause: rootCauseService === svc.id && snapshot.activeIncident?.status !== 'RESOLVED',
        onSelect: onSelectService,
      } satisfies ServiceNodeData,
    }));

    if (snapshot.canary) {
      const targetPos = DEFAULT_POSITIONS[snapshot.canary.targetService];
      list.push({
        id: 'canary-shadow',
        type: 'canary',
        position: {
          x: Math.min(820, targetPos.x + 195),
          y: Math.max(16, targetPos.y - 6),
        },
        draggable: true,
        data: {
          canary: snapshot.canary,
        } satisfies CanaryNodeData,
      });
    }

    return list;
  }, [snapshot.services, snapshot.canary, snapshot.activeIncident?.status, selectedService, rootCauseService, onSelectService]);

  const edges: Edge[] = useMemo(() => {
    const list: Edge[] = [];
    for (const src of snapshot.services) {
      for (const dstId of src.dependencies) {
        const dst = svcMap.get(dstId);
        if (!dst) continue;
        const worstCritical = src.status === 'CRITICAL' || dst.status === 'CRITICAL';
        const worstDegraded = src.status === 'DEGRADED' || dst.status === 'DEGRADED';
        const worstRecovering = src.status === 'RECOVERING' || dst.status === 'RECOVERING';

        const color = worstCritical
          ? '#F43F5E'
          : worstDegraded
            ? '#F59E0B'
            : worstRecovering
              ? '#8B5CF6'
              : '#10B981';

        const speed = Math.max(0.45, Math.min(2.2, 1800 / Math.max(400, src.rps)));
        list.push({
          id: `${src.id}->${dstId}`,
          source: src.id,
          target: dstId,
          type: 'smoothstep',
          className: 'fp-edge-flow',
          style: {
            stroke: color,
            strokeWidth: worstCritical ? 2.2 : worstDegraded ? 1.8 : 1.35,
            strokeDasharray: '6 5',
            opacity: worstCritical ? 0.95 : worstDegraded ? 0.85 : 0.48,
            ['--fp-flow-dur' as string]: `${speed.toFixed(2)}s`,
          },
        });
      }
    }

    if (snapshot.canary) {
      list.push({
        id: `${snapshot.canary.targetService}->canary-shadow`,
        source: snapshot.canary.targetService,
        target: 'canary-shadow',
        type: 'smoothstep',
        className: 'fp-edge-flow',
        style: {
          stroke: '#8B5CF6',
          strokeWidth: 2,
          strokeDasharray: '5 4',
          opacity: 0.9,
          ['--fp-flow-dur' as string]: '0.8s',
        },
      });
    }

    return list;
  }, [snapshot.services, snapshot.canary, svcMap]);

  const activeInc = snapshot.activeIncident;
  const showAlertBanner = Boolean(activeInc && activeInc.status !== 'RESOLVED');

  return (
    <div className="relative h-full w-full overflow-hidden rounded-xl border border-white/[0.07] bg-[#0B0C12]">
      {/* Canvas Header Bar */}
      <div className="absolute top-3 left-3 right-3 z-20 flex items-center justify-between pointer-events-none">
        <div className="pointer-events-auto flex items-center gap-2.5 rounded-lg bg-[#0E1016]/90 border border-white/[0.08] px-3 py-1.5 backdrop-blur-sm">
          <span className="text-[12px] font-semibold text-slate-200">Mesh topology</span>
          <span className="text-slate-600">·</span>
          <span className="font-mono text-[11px] text-slate-400 tabular-nums">
            {snapshot.meshStats.healthyCount}/8 healthy
          </span>
          {snapshot.meshStats.degradedCount > 0 && (
            <>
              <span className="text-slate-600">·</span>
              <span className="font-mono text-[11px] text-amber-400 tabular-nums">
                {snapshot.meshStats.degradedCount} degraded
              </span>
            </>
          )}
          {snapshot.meshStats.criticalCount > 0 && (
            <>
              <span className="text-slate-600">·</span>
              <span className="font-mono text-[11px] text-rose-400 tabular-nums">
                {snapshot.meshStats.criticalCount} critical
              </span>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={handleAutoLayout}
          className="pointer-events-auto flex items-center gap-1.5 rounded-lg bg-[#0E1016]/90 border border-white/[0.08] px-2.5 py-1.5 text-[11px] font-medium text-slate-300 hover:text-white hover:border-white/20 transition-colors cursor-pointer"
          title="Fit & center topology"
        >
          <LayoutGrid className="h-3.5 w-3.5" />
          <span>Auto-layout</span>
        </button>
      </div>

      {/* Observer Slide-in Anomaly Banner */}
      <AnimatePresence>
        {showAlertBanner && activeInc && (
          <motion.div
            initial={{ y: -24, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: -20, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 380, damping: 32 }}
            className="absolute top-14 left-3 right-3 z-20 flex items-center justify-between gap-3 rounded-lg border border-rose-500/40 bg-[#1A0D12]/92 px-3.5 py-2 backdrop-blur-sm"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
              <div className="text-[12px] truncate">
                <span className="font-semibold text-rose-200">{activeInc.severity} Anomaly:</span>{' '}
                <span className="font-mono text-rose-100">{activeInc.affectedService}</span>{' '}
                <span className="text-rose-300/90 font-mono tabular-nums">
                  z-score {activeInc.zScore}σ · {activeInc.scenarioName}
                </span>
              </div>
            </div>
            <span className="font-mono text-[11px] text-rose-300 shrink-0">
              {activeInc.status.replace('_', ' ')}
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Recovery Wave Sweep */}
      {showSweep && (
        <div
          className="pointer-events-none absolute inset-0 z-10 fp-recovery-sweep"
          style={{
            background:
              'linear-gradient(90deg, transparent 0%, rgba(16,185,129,0.08) 40%, rgba(16,185,129,0.22) 50%, rgba(16,185,129,0.08) 60%, transparent 100%)',
          }}
        />
      )}

      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        fitView
        fitViewOptions={{ padding: 0.14 }}
        minZoom={0.45}
        maxZoom={1.6}
        proOptions={{ hideAttribution: true }}
        nodesConnectable={false}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={24}
          size={1}
          color="rgba(255,255,255,0.08)"
        />
        <Controls showInteractive={false} position="bottom-left" />
      </ReactFlow>

      {/* Legend */}
      <div className="pointer-events-none absolute bottom-3 right-3 z-20 flex items-center gap-3 rounded-lg bg-[#0E1016]/85 border border-white/[0.06] px-2.5 py-1 text-[10px] font-mono text-slate-400">
        <span className="text-emerald-400">Healthy</span>
        <span className="text-slate-700">·</span>
        <span className="text-amber-400">Degraded</span>
        <span className="text-slate-700">·</span>
        <span className="text-rose-400">Critical</span>
        <span className="text-slate-700">·</span>
        <span className="text-violet-300">Canary</span>
      </div>
    </div>
  );
}

export function TopologyCanvas(props: InnerProps) {
  return (
    <ReactFlowProvider>
      <TopologyInner {...props} />
    </ReactFlowProvider>
  );
}
