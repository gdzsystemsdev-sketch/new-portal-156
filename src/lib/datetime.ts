/* Canonical shared time & date math — the single source of truth for
   midnight-wrapping shift durations, dd/mm/yyyy <-> ISO date conversion and
   simulcast-aware wall-clock hours. Every payout, statistics and schedule
   surface imports from here so overnight shifts (e.g. 18:00–02:00) are never
   zeroed and concurrent streams are never double-counted. Zero dependencies,
   zero network. */

/* ---------- Clock-time parsing ---------- */

/* "HH:mm" (or "H:mm") -> minutes since midnight. Invalid/empty input is 0. */
export function parseHm(value: string): number {
  const match = (typeof value === 'string' ? value.trim() : '').match(/^(\d{1,2}):(\d{2})/);
  return match ? Number(match[1]) * 60 + Number(match[2]) : 0;
}

/* ---------- Midnight-wrapping shift duration ---------- */

/* Duration in minutes between two "HH:mm" wall-clock times. When the end is
   at or before the start the shift is treated as crossing midnight and 24h
   is added to the end — so 18:00–02:00 is 480 minutes, never 0. */
export function shiftMinutes(start: string, end: string): number {
  const s = parseHm(start);
  let e = parseHm(end);
  if (e <= s) e += 24 * 60;
  return e - s;
}

/* Decimal hours for a shift. An admin-logged actualHours override (> 0)
   always wins; otherwise the scheduled window (midnight-wrapping) is used.
   Rounded to 0.01. */
export function shiftHours(start: string, end: string, actualHours?: number | null): number {
  if (actualHours !== null && actualHours !== undefined && Number.isFinite(actualHours) && actualHours > 0) {
    return Math.round(actualHours * 100) / 100;
  }
  return Math.round((shiftMinutes(start, end) / 60) * 100) / 100;
}

/* ---------- dd/mm/yyyy <-> ISO (strict, canonical) ---------- */

/* ISO "yyyy-mm-dd" (optionally with a time suffix) -> "dd/mm/yyyy".
   Returns '' when the input is not a parseable ISO date. */
export function isoToDdMmYyyy(iso: string | null | undefined): string {
  const match = (typeof iso === 'string' ? iso.trim() : '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : '';
}

/* "d/m/yyyy" or "dd/mm/yyyy" -> zero-padded ISO "yyyy-mm-dd". Validates day
   and month ranges; returns '' for anything unparseable. */
export function ddMmYyyyToIso(value: string | null | undefined): string {
  const match = (typeof value === 'string' ? value.trim() : '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return '';
  const day = Number(match[1]);
  const month = Number(match[2]);
  if (day < 1 || day > 31 || month < 1 || month > 12) return '';
  return `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
}

/* ---------- Simulcast wall-clock hours ---------- */

export interface ShiftIntervalInput {
  /** ISO yyyy-mm-dd. */
  date: string;
  /** "HH:mm" — may wrap past midnight (e.g. 18:00–02:00). */
  start: string;
  end: string;
}

/* Wall-clock hours per date across concurrent (simulcast) streams. All
   sessions on a date are merged into interval unions, so a model streaming
   on 3 platforms at the same time counts her hours ONCE — the MAX across
   the concurrent rooms — and overlapping bookings never stack. Sessions on
   different (non-overlapping) time blocks still each count. */
export function simulcastHoursByDate(sessions: ShiftIntervalInput[]): Map<string, number> {
  const byDate = new Map<string, [number, number][]>();
  for (const session of sessions) {
    const date = typeof session?.date === 'string' ? session.date.trim() : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const startMin = parseHm(session.start);
    const mins = shiftMinutes(session.start, session.end);
    if (mins <= 0) continue;
    const list = byDate.get(date) ?? [];
    list.push([startMin, startMin + mins]);
    byDate.set(date, list);
  }

  const result = new Map<string, number>();
  for (const [date, intervals] of byDate) {
    intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let total = 0;
    let openStart = -1;
    let openEnd = -1;
    for (const [s, e] of intervals) {
      if (openStart < 0) {
        openStart = s;
        openEnd = e;
      } else if (s <= openEnd) {
        openEnd = Math.max(openEnd, e);
      } else {
        total += openEnd - openStart;
        openStart = s;
        openEnd = e;
      }
    }
    if (openStart >= 0) total += openEnd - openStart;
    result.set(date, Math.round((total / 60) * 100) / 100);
  }
  return result;
}

/* ---------- Booking vs CSV hours dedupe ---------- */

/* Merges two per-date hour sources (booking-derived primary, CSV-parsed
   secondary). For each date the LARGER source wins, so the same streamed
   hours reported both ways are never double-counted before computing $/hr
   or EPH — while a source covering days the other missed is fully kept. */
export function dedupeHoursByDate(
  primary: Map<string, number>,
  secondary: Map<string, number>
): Map<string, number> {
  const out = new Map<string, number>();
  for (const [date, hours] of primary) out.set(date, hours);
  for (const [date, hours] of secondary) out.set(date, Math.max(out.get(date) ?? 0, hours));
  return out;
}

/* Sum of a per-date hours map, rounded to 0.01. */
export function sumHoursByDate(map: Map<string, number>): number {
  let total = 0;
  for (const hours of map.values()) total += hours;
  return Math.round(total * 100) / 100;
}
