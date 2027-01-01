/* Stream Efficiency & Averages — derived-only admin section for Statistics.
   Every figure is computed on the fly from completed streaming shifts
   (schedule_shifts) plus revenue entries inside the active dd/mm/yyyy date
   range and model filter. Nothing is ever stored. Completed streams only —
   Scheduled / Missed bookings never skew the averages. Zero Supabase, zero
   network (reads the shared local snapshot store). */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Gauge } from 'lucide-react';
import type { Creator } from '@/lib/supabase';
import { assignmentsOf, effectiveMinutes, loadShifts, type Shift } from '@/lib/schedule';
import { safeTrim } from '@/lib/strings';
import { subscribe } from '@/lib/snapshotStore';
import { metricsForShift } from '@/lib/platformMetrics';
import SectionAccordion from '@/components/statistics/SectionAccordion';
import type { RevenueEntry } from '@/lib/statistics';
import { loadEarningsDayRows, type EarningsDayRow } from '@/lib/earningsSheet';
import { rowsInIsoRange, sumDayRows } from '@/lib/earningsAggregate';
import { normalizeModelKey } from '@/lib/modelMatch';

export interface StreamSectionState {
  kpis: boolean;
}

interface StreamEfficiencyProps {
  entries: RevenueEntry[];
  creators: Creator[];
  range: { start: string; end: string } | null;
  selectedModels: string[];
  selectedPlatforms: string[];
  open: StreamSectionState;
  onToggle: (key: keyof StreamSectionState) => void;
}

function fmtUsd(value: number): string {
  return (
    '$' +
    (Number.isFinite(value) ? value : 0).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

function fmtNum(value: number | null, suffix = ''): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return (Math.round(value * 10) / 10).toLocaleString('en-US') + suffix;
}

function inRange(dateIso: string, range: { start: string; end: string } | null): boolean {
  const iso = safeTrim(dateIso);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  if (!range) return true;
  return iso >= range.start && iso <= range.end;
}

export default function StreamEfficiency({ entries, creators, range, selectedModels, selectedPlatforms, open, onToggle }: StreamEfficiencyProps) {
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [dayRows, setDayRows] = useState<EarningsDayRow[]>([]);

  const platformAllowed = useCallback(
    (platform: string) => selectedPlatforms.length === 0 || selectedPlatforms.includes(safeTrim(platform)),
    [selectedPlatforms]
  );

  useEffect(() => {
    const reload = async () => {
      const shiftRows = await loadShifts();
      setShifts(shiftRows);
      setDayRows(loadEarningsDayRows());
    };
    reload();
    return subscribe(reload);
  }, []);

  const modelScoped = useCallback(
    (creatorId: string) => selectedModels.length === 0 || selectedModels.includes(creatorId),
    [selectedModels]
  );

  /* Gross per (creator, platform, calendar day) from streaming revenue
     entries inside the range, model and platform filters — a completed
     stream's gross is everything its model earned on that stream's date. */
  const grossByCreatorPlatformDate = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of entries) {
      if (entry.source !== 'streaming') continue;
      const date = safeTrim(entry.entry_date);
      if (!inRange(date, range)) continue;
      let creatorId = safeTrim(entry.creator_id);
      if (!creatorId) {
        const name = safeTrim(entry.model_name).toLowerCase();
        const match = creators.find(
          (c) =>
            safeTrim(c.display_name).toLowerCase() === name ||
            safeTrim(c.handle).toLowerCase().replace(/^@+/, '') === name.replace(/^@+/, '')
        );
        creatorId = match?.id ?? '';
      }
      if (!creatorId || !modelScoped(creatorId)) continue;
      if (!platformAllowed(entry.platform)) continue;
      const key = creatorId + '|' + safeTrim(entry.platform) + '|' + date;
      map.set(key, (map.get(key) ?? 0) + (Number(entry.gross_usd) || 0));
    }
    return map;
  }, [entries, range, modelScoped, platformAllowed, creators]);

  const grossFor = useCallback(
    (creatorId: string, platform: string, date: string) => {
      const direct = grossByCreatorPlatformDate.get(creatorId + '|' + safeTrim(platform) + '|' + date);
      if (direct !== undefined) return direct;
      if (selectedPlatforms.length > 0) return 0;
      // Unfiltered view: attribute the model's whole streaming day gross
      // to the shift, regardless of which platform label the entry used.
      let total = 0;
      for (const [key, value] of grossByCreatorPlatformDate) {
        if (key.startsWith(creatorId + '|') && key.endsWith('|' + date)) total += value;
      }
      return total;
    },
    [grossByCreatorPlatformDate, selectedPlatforms.length]
  );

  /* Imported sheet Day rows scoped by the same range/model filters — display
     name or @handle both match, so CSV model names that differ in casing,
     spacing or leading @ never silently drop out. Platform filters don't
     apply — each Day row already carries every platform column. */
  const sheetScoped = useMemo(() => {
    if (selectedModels.length === 0) return rowsInIsoRange(dayRows, range);
    const keys = new Set<string>();
    for (const creator of creators) {
      if (!selectedModels.includes(creator.id)) continue;
      const name = normalizeModelKey(creator.display_name);
      const handle = normalizeModelKey(creator.handle);
      if (name) keys.add(name);
      if (handle) keys.add(handle);
    }
    if (keys.size === 0) return [];
    return rowsInIsoRange(
      dayRows.filter((row) => keys.has(normalizeModelKey(row.model_name))),
      range
    );
  }, [dayRows, creators, selectedModels, range]);

  /* Total Hours Streamed is the sheet's single authoritative hours column —
     per-platform hours overlap on simulcast and are never summed into it. */
  const csvHoursTotal = useMemo(
    () =>
      Math.round(
        sheetScoped.reduce((sum, row) => sum + (Number(row.total_hours_streamed) || 0), 0) * 100
      ) / 100,
    [sheetScoped]
  );

  /* A stream is a sheet Day row that actually logged streamed hours. */
  const sheetStreams = useMemo(
    () => sheetScoped.filter((row) => (Number(row.total_hours_streamed) || 0) > 0).length,
    [sheetScoped]
  );

  /* Exact sheet column sums over the scoped Day rows — every imported CSV
     (per model or combined) upserts into the same Day-row store, so the
     totals aggregate across files and never double-count. */
  const sheetTotals = useMemo(() => sumDayRows(sheetScoped), [sheetScoped]);

  /* Per-stream stats for completed streams only, inside every active filter.
     Tokens and net come from the shift's own platformMetrics rows (one entry
     per streaming platform, stored on the shift); gross falls back to the
     revenue ledger when no metrics were logged yet. */
  const completedStats = useMemo(() => {
    const stats: { shift: Shift; creatorId: string; actualHours: number; tokens: number; gross: number; net: number }[] = [];
    for (const shift of shifts) {
      if (shift.category !== 'streaming') continue;
      if (!inRange(shift.shift_date, range)) continue;
      if (!modelScoped(shift.creator_id)) continue;
      if (!platformAllowed(shift.platform)) continue;
      if (safeTrim(shift.status) !== 'Completed') continue;
      const extraHours = assignmentsOf(shift).reduce(
        (sum, slot) => sum + (typeof slot.extraHours === 'number' && slot.extraHours > 0 ? slot.extraHours : 0),
        0
      );
      const baseHours = effectiveMinutes(shift) / 60;
      const metrics = metricsForShift(shift).filter((m) => platformAllowed(m.platform));
      const metricTokens = metrics.reduce((sum, m) => sum + (Number(m.tokens) || 0), 0);
      const metricGross = metrics.reduce((sum, m) => sum + (Number(m.gross) || 0), 0);
      const metricNet = metrics.reduce((sum, m) => sum + (Number(m.net) || 0), 0);
      const ledgerGross = grossFor(shift.creator_id, shift.platform, shift.shift_date);
      const gross = metricGross > 0 ? metricGross : ledgerGross;
      const net = metricNet > 0 ? metricNet : 0;
      const tokens = metricTokens > 0 ? metricTokens : 0;
      stats.push({ shift, creatorId: shift.creator_id, actualHours: baseHours + extraHours, tokens, gross, net });
    }
    return stats;
  }, [shifts, range, modelScoped, platformAllowed, grossFor]);

  /* Top KPI figures — null renders as an em dash. */
  const kpis = useMemo(() => {
    const booked = shifts.filter(
      (s) =>
        s.category === 'streaming' &&
        inRange(s.shift_date, range) &&
        modelScoped(s.creator_id) &&
        platformAllowed(s.platform)
    ).length;
    const completed = completedStats.length;
    const gross = completedStats.reduce((sum, s) => sum + s.gross, 0);
    const net = completedStats.reduce((sum, s) => sum + s.net, 0);
    const tokens = completedStats.reduce((sum, s) => sum + s.tokens, 0);
    const hours = completedStats.reduce((sum, s) => sum + s.actualHours, 0);
    return {
      streams: sheetStreams,
      hours,
      csvHours: csvHoursTotal,
      gross,
      net,
      tokens,
      eph: hours > 0 ? gross / hours : null,
      completion: booked > 0 ? (completed / booked) * 100 : null,
    };
  }, [shifts, range, modelScoped, platformAllowed, completedStats, csvHoursTotal, sheetStreams]);

  const fmtTokens = (value: number): string => Math.round(value).toLocaleString('en-US');

  const fmtHours = (value: number): string =>
    value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + 'h';

  const kpiCards = [
    { label: 'TOTAL STREAMS', value: fmtNum(kpis.streams), note: 'Sheet Day rows with streamed hours' },
    { label: 'TOTAL HOURS (CSV)', value: kpis.csvHours > 0 ? fmtHours(kpis.csvHours) : '—', note: "Sheet 'Total Hours Streamed' column on Day rows" },
    { label: 'TOTAL GROSS', value: fmtUsd(sheetTotals.totalStreaming), note: "Sheet 'Total Streaming (USD)' column on Day rows" },
    { label: 'TOTAL NET', value: fmtUsd(sheetTotals.streamingAgencySplit), note: "Sheet 'Streaming Agency Split (USD)' column on Day rows" },
    { label: 'TOTAL TOKENS', value: fmtTokens(sheetTotals.totalTokens), note: "Sheet 'Total Tokens' column on Day rows" },
    { label: 'EARNINGS / STREAM HOUR', value: kpis.eph === null ? '—' : fmtUsd(kpis.eph), note: 'Completed gross ÷ actual hours (incl. extra)' },
    { label: 'COMPLETION RATE', value: kpis.completion === null ? '—' : fmtNum(kpis.completion, '%'), note: 'Completed ÷ booked streams' },
  ];

  return (
    <SectionAccordion
      title="Streaming Efficiency"
      subtitle="Completed streams only — scheduled or missed bookings never skew the averages."
      icon={<Gauge size={17} />}
      open={open.kpis}
      onToggle={() => onToggle('kpis')}
    >
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpiCards.map((kpi) => (
          <div key={kpi.label} className="rounded-2xl border border-white/10 bg-[#0A0A0A] p-5">
            <p className="text-[11px] tracking-wide text-[#888888]">{kpi.label}</p>
            <p className="mt-3 text-2xl font-semibold text-white">{kpi.value}</p>
            <p className="mt-2 text-xs text-[#666666]">{kpi.note}</p>
          </div>
        ))}
      </div>
    </SectionAccordion>
  );
}
