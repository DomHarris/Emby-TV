const MAX_DAYS = 100_000;
const DAY_MS = 24 * 3600_000;

interface WallParts {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
}

function wallPartsAt(fmt: Intl.DateTimeFormat, ms: number): WallParts {
  const p: Record<string, number> = {};
  for (const part of fmt.formatToParts(new Date(ms))) {
    if (part.type !== 'literal') p[part.type] = Number(part.value);
  }
  return { y: p.year, mo: p.month, d: p.day, h: p.hour, mi: p.minute, s: p.second };
}

/** UTC ms at which the wall clock in `fmt`'s zone reads y-mo-d h:00:00. */
function wallToUtc(fmt: Intl.DateTimeFormat, y: number, mo: number, d: number, h: number): number {
  const target = Date.UTC(y, mo - 1, d, h);
  let ms = target;
  for (let i = 0; i < 2; i++) {
    const w = wallPartsAt(fmt, ms);
    const asUtc = Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);
    ms -= asUtc - target;
  }
  return ms;
}

/** Lazily extended, DST-safe grid of local calendar days from an anchor. */
export function makeDayGrid(timeZone: string, anchorMs: number) {
  const fmt = partsFormatter(timeZone);
  const a = wallPartsAt(fmt, anchorMs);
  const starts: number[] = [wallToUtc(fmt, a.y, a.mo, a.d, 0)];
  const dates: WallParts[] = [a];

  function ensure(index: number): void {
    if (index > MAX_DAYS) throw new Error(`day grid walk exceeded ${MAX_DAYS} days`);
    while (starts.length <= index) {
      const prev = dates[starts.length - 1];
      const nextDate = new Date(Date.UTC(prev.y, prev.mo - 1, prev.d + 1, 12));
      const next: WallParts = {
        y: nextDate.getUTCFullYear(),
        mo: nextDate.getUTCMonth() + 1,
        d: nextDate.getUTCDate(),
        h: 0,
        mi: 0,
        s: 0,
      };
      dates.push(next);
      starts.push(wallToUtc(fmt, next.y, next.mo, next.d, 0));
    }
  }

  return {
    dayIndex(ms: number): number {
      if (ms < starts[0]) return -1;
      let i = Math.max(0, Math.floor((ms - starts[0]) / DAY_MS) - 2);
      ensure(i + 1);
      for (;;) {
        ensure(i + 1);
        if (ms < starts[i]) i -= 1;
        else if (ms >= starts[i + 1]) i += 1;
        else return i;
        if (i < 0) return -1;
      }
    },
    dayStart(index: number): number {
      ensure(index);
      return starts[index];
    },
    wallHour(index: number, hour: number): number {
      ensure(index);
      const d = dates[index];
      return wallToUtc(fmt, d.y, d.mo, d.d, hour);
    },
  };
}

