/* Reconciliation checks for the Daily Earnings sheet (local-only).
   Compares each stored Day row against the sheet's own money invariants —
   the same ones recomputeDayRowTotals() enforces on write — and reports
   where the stored columns no longer add up (e.g. after an external sheet
   edit or a manual import with explicit totals). The sheet's imported
   Agency Share, Net Model Payout and Agency Split % are trusted as-is:
   they are never compared against the default split formulas. Hours are
   NOT reconciled either: the sheet's Total Hours Streamed column is the
   single hours source and per-platform hours overlap on simulcast, so
   they are never summed and never checked against the total.
   Zero Supabase, zero network. */

import type { EarningsDayRow } from '@/lib/earningsSheet';

const round2 = (value: number): number => Math.round(value * 100) / 100;

/* Currency tolerance — imported sheets routinely carry rounded cells. */
const TOLERANCE = 0.02;

export type ReconciliationCheck = 'gross' | 'subSplit';

export interface ReconciliationIssue {
  model: string;
  date: string; // ISO yyyy-mm-dd
  check: ReconciliationCheck;
  expected: number;
  actual: number;
  difference: number;
}

export interface ReconciliationSummary {
  checkedRows: number;
  issues: ReconciliationIssue[];
  /* Aggregate expected-vs-actual deltas across all flagged rows. */
  totals: {
    gross: { expected: number; actual: number };
    subscription: { expected: number; actual: number };
  };
}

function issue(
  row: EarningsDayRow,
  check: ReconciliationCheck,
  expected: number,
  actual: number
): ReconciliationIssue {
  return {
    model: row.model_name,
    date: row.earning_date,
    check,
    expected: round2(expected),
    actual: round2(actual),
    difference: round2(actual - expected),
  };
}

export function reconcileDayRows(rows: EarningsDayRow[]): ReconciliationSummary {
  const issues: ReconciliationIssue[] = [];
  const totals = {
    gross: { expected: 0, actual: 0 },
    subscription: { expected: 0, actual: 0 },
  };

  for (const row of rows) {
    /* Gross: streaming + off-platform + subscription must equal column U. */
    const expectedGross = round2(
      (row.total_streaming_usd || 0) +
        (row.total_off_platform_usd || 0) +
        (row.total_subscription_usd || 0)
    );
    const actualGross = round2(row.total_gross_usd || 0);
    if (Math.abs(actualGross - expectedGross) > TOLERANCE) {
      issues.push(issue(row, 'gross', expectedGross, actualGross));
      totals.gross.expected += expectedGross;
      totals.gross.actual += actualGross;
    }

    /* Subscription splits: S + T must equal R. */
    const expectedSub = round2((row.sub_agency_split_usd || 0) + (row.sub_model_split_usd || 0));
    const actualSub = round2(row.total_subscription_usd || 0);
    if (Math.abs(actualSub - expectedSub) > TOLERANCE) {
      issues.push(issue(row, 'subSplit', expectedSub, actualSub));
      totals.subscription.expected += expectedSub;
      totals.subscription.actual += actualSub;
    }

    /* Agency Share (V), Net Model Payout (W) and Agency Split % are
       trusted exactly as imported — no payout-split check against the
       default formulas. */
  }

  return {
    checkedRows: rows.length,
    issues,
    totals: {
      gross: { expected: round2(totals.gross.expected), actual: round2(totals.gross.actual) },
      subscription: {
        expected: round2(totals.subscription.expected),
        actual: round2(totals.subscription.actual),
      },
    },
  };
}
