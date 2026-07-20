export const MINUTE = 60_000;
export const HOUR = 3_600_000;
export const BUCKET_MS = 3 * HOUR;

export function bucketIndex(t: number): number {
  return Math.floor(t / BUCKET_MS);
}

export function bucketRange(idx: number): { from: number; to: number } {
  return { from: idx * BUCKET_MS, to: (idx + 1) * BUCKET_MS };
}

export function bucketsForRange(fromMs: number, toMs: number): number[] {
  const out: number[] = [];
  for (let i = bucketIndex(fromMs); i <= bucketIndex(toMs - 1); i++) out.push(i);
  return out;
}

const timeFmt = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

export function fmtTime(t: number | string): string {
  return timeFmt.format(typeof t === 'string' ? new Date(t) : new Date(t));
}

export function fmtDay(t: number): string {
  return dayFmt.format(new Date(t));
}

export function fmtDuration(seconds: number): string {
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/** "tonight at 21:00" / "tomorrow at 14:30" / "Sat 20 Jul, 14:30" */
export function fmtRelative(t: number, now: number): string {
  const d = new Date(t);
  const today = new Date(now);
  const sameDay = d.toDateString() === today.toDateString();
  const tomorrow = new Date(now + 24 * HOUR);
  if (sameDay) return `today at ${fmtTime(t)}`;
  if (d.toDateString() === tomorrow.toDateString()) return `tomorrow at ${fmtTime(t)}`;
  return `${fmtDay(t)}, ${fmtTime(t)}`;
}

/** "in 3h" / "in 40m" / "3h left" style countdown text */
export function fmtCountdown(msLeft: number): string {
  const mins = Math.max(1, Math.round(msLeft / MINUTE));
  if (mins < 60) return `${mins}m`;
  return `${Math.round(mins / 60)}h`;
}

export function startOfHour(t: number): number {
  return Math.floor(t / HOUR) * HOUR;
}
