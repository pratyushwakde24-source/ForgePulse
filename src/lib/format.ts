export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return '—';
  const m = Math.floor(seconds / 60);
  const s = Math.max(0, Math.round(seconds % 60));
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

export function formatUtcTime(iso: string): string {
  if (!iso) return '00:00:00';
  return iso.slice(11, 19);
}

export function formatShortDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatCurrency(amount: number): string {
  return '$' + Math.round(amount).toLocaleString('en-US');
}
