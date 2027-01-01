/* Team-side competitions data layer — 100% local-only.
   Reads the exact same shared snapshot tables the Admin page writes
   (competitions, competition_progress) and scopes everything to one team
   member. Team members see every competition whose audience is 'team' or
   'both' — Admin Only / Draft rows never reach this layer. Zero Supabase,
   zero network. */

import {
  audienceIncludesTeam,
  loadExtendedCompetitions,
  type ExtendedCompetition,
} from '@/lib/competitionsAwards';
import { readTable, readKV, writeKV } from '@/lib/snapshotStore';
import { safeObj, safeTrim } from '@/lib/strings';
import { newId } from '@/lib/modelCompetitions';

/* ---------- Dates (strict dd/mm/yyyy) ---------- */

export function fmtDdMmYyyyTeam(dateIso: string): string {
  const [y, m, d] = safeTrim(dateIso).split('-').map(Number);
  if (!y || !m || !d) return safeTrim(dateIso) || '—';
  return (
    String(d).padStart(2, '0') +
    '/' +
    String(m).padStart(2, '0') +
    '/' +
    y
  );
}

/* ---------- Eligibility ---------- */

export function isTeamEligible(competition: ExtendedCompetition, memberId: string): boolean {
  const id = safeTrim(memberId);
  if (!id) return false;
  if (!audienceIncludesTeam(competition.audience)) return false;
  return competition.eligibleIds.length === 0 || competition.eligibleIds.includes(id);
}

export function loadTeamCompetitions(memberId: string): ExtendedCompetition[] {
  const id = safeTrim(memberId);
  if (!id) return [];
  return loadExtendedCompetitions().filter((competition) => isTeamEligible(competition, id));
}

/* ---------- Leaderboards (reads competition_progress) ---------- */

export interface TeamLeaderboardRow {
  participantId: string;
  value: number;
}

export function leaderboardFor(competition: ExtendedCompetition): TeamLeaderboardRow[] {
  const scoped = readTable<Record<string, unknown>>('competition_progress')
    .map((raw) => safeObj(raw))
    .filter((row) => safeTrim(row.competition_id) === competition.id)
    .map((row) => ({
      participantId: safeTrim(row.creator_id),
      value: Math.max(0, Number(row.progress_value) || 0),
    }))
    .filter((row) => {
      if (!row.participantId) return false;
      return competition.eligibleIds.length === 0 || competition.eligibleIds.includes(row.participantId);
    });
  return scoped.sort((a, b) => b.value - a.value);
}

export function progressValueFor(memberId: string, competitionId: string): number | null {
  const row = readTable<Record<string, unknown>>('competition_progress')
    .map((entry) => safeObj(entry))
    .find(
      (entry) =>
        safeTrim(entry.competition_id) === safeTrim(competitionId) &&
        safeTrim(entry.creator_id) === safeTrim(memberId)
    );
  if (!row) return null;
  const value = Number(row.progress_value);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

/* Rank of one participant within the leaderboard — 1 plus the count strictly
   ahead, so ties share a rank. */
export function rankOf(participantId: string, competition: ExtendedCompetition): number | null {
  const board = leaderboardFor(competition);
  const mine = board.find((row) => row.participantId === safeTrim(participantId));
  if (!mine) return null;
  return board.filter((row) => row.value > mine.value).length + 1;
}

/* ---------- Entries / progress notes (per member per competition) ---------- */

export interface TeamCompetitionEntry {
  id: string;
  memberId: string;
  competitionId: string;
  note: string;
  value: number | null;
  created_at: string;
}

const ENTRIES_KV_PREFIX = 'minicookies_team_competition_entries_';

function entriesKey(memberId: string): string {
  return ENTRIES_KV_PREFIX + safeTrim(memberId);
}

function normalizeEntry(raw: unknown): TeamCompetitionEntry | null {
  const row = safeObj(raw);
  const id = safeTrim(row.id);
  const memberId = safeTrim(row.memberId);
  const competitionId = safeTrim(row.competitionId);
  if (!id || !memberId || !competitionId) return null;
  const value = Number(row.value);
  return {
    id,
    memberId,
    competitionId,
    note: safeTrim(row.note),
    value: Number.isFinite(value) && value >= 0 ? value : null,
    created_at: safeTrim(row.created_at),
  };
}

export function loadTeamEntries(memberId: string): TeamCompetitionEntry[] {
  const id = safeTrim(memberId);
  if (!id) return [];
  return readKV<TeamCompetitionEntry[]>(entriesKey(id), [])
    .map((raw) => normalizeEntry(raw))
    .filter((entry): entry is TeamCompetitionEntry => entry !== null)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function loadTeamEntriesForCompetition(memberId: string, competitionId: string): TeamCompetitionEntry[] {
  const target = safeTrim(competitionId);
  return loadTeamEntries(memberId).filter((entry) => entry.competitionId === target);
}

/* Returns true on success; false means the write failed (storage full). */
export function saveTeamEntry(
  memberId: string,
  competitionId: string,
  note: string,
  value: number | null
): boolean {
  const member = safeTrim(memberId);
  const competition = safeTrim(competitionId);
  const text = safeTrim(note);
  if (!member || !competition || (!text && value === null)) return false;
  const entry: TeamCompetitionEntry = {
    id: 'tentry-' + newId(),
    memberId: member,
    competitionId: competition,
    note: text,
    value: value !== null && Number.isFinite(value) && value >= 0 ? value : null,
    created_at: new Date().toISOString(),
  };
  return writeKV(entriesKey(member), [entry, ...loadTeamEntries(member)]);
}
