import { useMemo, useState } from 'react';
import { Check, Copy, FileCode2 } from 'lucide-react';

interface DiffLine {
  type: 'context' | 'add' | 'del';
  oldNum?: number;
  newNum?: number;
  content: string;
}

function parseUnifiedDiff(diff: string): DiffLine[] {
  const raw = diff.split('\n');
  const lines: DiffLine[] = [];
  let oldNum = 1;
  let newNum = 1;

  for (const line of raw) {
    if (line.startsWith('---') || line.startsWith('+++')) continue;
    if (line.startsWith('@@')) {
      const m = /@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (m) {
        oldNum = Number(m[1]);
        newNum = Number(m[2]);
      }
      continue;
    }
    if (line.startsWith('+')) {
      lines.push({ type: 'add', newNum, content: line.slice(1) });
      newNum += 1;
    } else if (line.startsWith('-')) {
      lines.push({ type: 'del', oldNum, content: line.slice(1) });
      oldNum += 1;
    } else {
      lines.push({
        type: 'context',
        oldNum,
        newNum,
        content: line.startsWith(' ') ? line.slice(1) : line,
      });
      oldNum += 1;
      newNum += 1;
    }
  }
  return lines;
}

/** Lightweight syntax token highlighter (zero CDN/worker dependencies). */
function highlightCode(text: string, lang: 'typescript' | 'yaml') {
  if (!text) return <span>&nbsp;</span>;
  const trimmed = text.trim();
  if (trimmed.startsWith('//') || trimmed.startsWith('#')) {
    return <span className="text-slate-500 italic">{text}</span>;
  }

  if (lang === 'yaml') {
    const colonIdx = text.indexOf(':');
    if (colonIdx > 0 && !trimmed.startsWith('-')) {
      const key = text.slice(0, colonIdx);
      const val = text.slice(colonIdx + 1);
      return (
        <>
          <span className="text-cyan-300">{key}</span>
          <span className="text-slate-500">:</span>
          <span className="text-amber-200">{val}</span>
        </>
      );
    }
    return <span className="text-amber-200">{text}</span>;
  }

  const parts = text.split(/(\b(?:import|from|export|async|function|const|return|if|try|catch|throw|new|await|true|false)\b|'[^']*'|`[^`]*`|"[^"]*")/g);
  return (
    <>
      {parts.map((part, idx) => {
        if (/^(import|from|export|async|function|const|return|if|try|catch|throw|new|await|true|false)$/.test(part)) {
          return <span key={idx} className="text-violet-300">{part}</span>;
        }
        if (/^['"`].*['"`]$/.test(part)) {
          return <span key={idx} className="text-emerald-300">{part}</span>;
        }
        return <span key={idx}>{part}</span>;
      })}
    </>
  );
}

interface CodeDiffViewerProps {
  file: string;
  language: 'typescript' | 'yaml';
  additions: number;
  deletions: number;
  originalCode: string;
  patchedCode: string;
  unifiedDiff: string;
  maxHeightClass?: string;
}

export function CodeDiffViewer({
  file,
  language,
  additions,
  deletions,
  originalCode,
  patchedCode,
  unifiedDiff,
  maxHeightClass = 'max-h-[260px]',
}: CodeDiffViewerProps) {
  const [mode, setMode] = useState<'unified' | 'split'>('unified');
  const [copied, setCopied] = useState(false);

  const lines = useMemo(() => parseUnifiedDiff(unifiedDiff), [unifiedDiff]);
  const oldLines = useMemo(() => originalCode.split('\n'), [originalCode]);
  const newLines = useMemo(() => patchedCode.split('\n'), [patchedCode]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(unifiedDiff);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in some headless iframes
    }
  };

  return (
    <div className="rounded-lg border border-white/[0.08] bg-[#0B0D13] overflow-hidden">
      {/* PR-style File Header */}
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.07] bg-[#10131B] px-3 py-1.5">
        <div className="flex items-center gap-2 min-w-0">
          <FileCode2 className="h-3.5 w-3.5 text-slate-400 shrink-0" />
          <span className="font-mono text-[11px] text-slate-200 truncate">{file}</span>
          <span className="font-mono text-[10px] text-emerald-400 tabular-nums shrink-0">+{additions}</span>
          <span className="font-mono text-[10px] text-rose-400 tabular-nums shrink-0">−{deletions}</span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="flex items-center rounded bg-black/30 border border-white/[0.06] p-0.5 text-[10px] font-medium">
            <button
              type="button"
              onClick={() => setMode('unified')}
              className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                mode === 'unified' ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Unified
            </button>
            <button
              type="button"
              onClick={() => setMode('split')}
              className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                mode === 'split' ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Split
            </button>
          </div>
          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
            title="Copy unified diff"
          >
            {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
      </div>

      {/* Diff Body */}
      <div className={`fp-scroll overflow-auto font-mono text-[11px] leading-[1.55] ${maxHeightClass}`}>
        {mode === 'unified' ? (
          <table className="w-full border-collapse min-w-[420px]">
            <tbody>
              {lines.map((line, i) => {
                const rowBg =
                  line.type === 'add'
                    ? 'bg-emerald-500/[0.11]'
                    : line.type === 'del'
                      ? 'bg-rose-500/[0.12]'
                      : 'bg-transparent';
                const gutter =
                  line.type === 'add' ? '+' : line.type === 'del' ? '−' : ' ';
                const gutterColor =
                  line.type === 'add'
                    ? 'text-emerald-400'
                    : line.type === 'del'
                      ? 'text-rose-400'
                      : 'text-slate-600';

                return (
                  <tr key={i} className={rowBg}>
                    <td className="w-8 select-none px-1.5 text-right text-slate-600 tabular-nums border-r border-white/[0.04]">
                      {line.oldNum ?? ''}
                    </td>
                    <td className="w-8 select-none px-1.5 text-right text-slate-600 tabular-nums border-r border-white/[0.04]">
                      {line.newNum ?? ''}
                    </td>
                    <td className={`w-5 select-none text-center font-semibold ${gutterColor}`}>
                      {gutter}
                    </td>
                    <td className="px-2 py-px whitespace-pre text-slate-200">
                      {highlightCode(line.content, language)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div className="grid grid-cols-2 divide-x divide-white/[0.06] min-w-[520px]">
            <div>
              <div className="sticky top-0 bg-[#141118] px-2 py-0.5 text-[10px] text-rose-300 border-b border-white/[0.05]">
                Before (production)
              </div>
              {oldLines.map((line, idx) => (
                <div key={idx} className="flex px-2 py-px bg-rose-500/[0.04]">
                  <span className="w-7 shrink-0 select-none text-slate-600 text-right pr-2 tabular-nums">
                    {idx + 1}
                  </span>
                  <span className="whitespace-pre text-slate-300">{highlightCode(line, language)}</span>
                </div>
              ))}
            </div>
            <div>
              <div className="sticky top-0 bg-[#0E1614] px-2 py-0.5 text-[10px] text-emerald-300 border-b border-white/[0.05]">
                After (proposed patch)
              </div>
              {newLines.map((line, idx) => (
                <div key={idx} className="flex px-2 py-px bg-emerald-500/[0.04]">
                  <span className="w-7 shrink-0 select-none text-slate-600 text-right pr-2 tabular-nums">
                    {idx + 1}
                  </span>
                  <span className="whitespace-pre text-slate-200">{highlightCode(line, language)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
