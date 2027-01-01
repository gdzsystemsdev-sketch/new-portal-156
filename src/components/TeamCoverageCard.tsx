/* Admin "Team & Coverage" controls (Step 3) — per-model, two strictly
   separated panels:
   1. Real Operational Roster (Admin Only) -> writes ONLY `realAssignments`
   2. Model-Facing Coverage Display        -> writes ONLY `coverageDisplay`
   Guardrail: the Universal Full-Coverage template, the sync-from-real
   action and every slot override write coverageDisplay exclusively —
   realAssignments is never mutated by display controls.
   Persisted through the shared snapshot store (projectSnapshot.json
   compatible). Zero Supabase, zero network. */

import { useEffect, useMemo, useState } from 'react';
import { Eye, Plus, RefreshCcw, ShieldCheck, Trash2, TriangleAlert, Users, X } from 'lucide-react';
import { subscribe } from '@/lib/snapshotStore';
import { safeTrim } from '@/lib/strings';
import { TEAM_ROLES, loadTeamRecords } from '@/lib/teamOnboarding';
import {
  COVERAGE_AREA_LABEL,
  COVERAGE_DISPLAY_MODES,
  COVERAGE_MODE_LABEL,
  activePlatformsFor,
  buildUniversalSlots,
  coverageFieldsFor,
  loadCoverageDisplay,
  loadRealAssignments,
  saveCoverageDisplay,
  saveRealAssignments,
  syncCoverageDisplayToActivePlatforms,
  type CoverageArea,
  type CoverageDisplayMode,
  type CoverageSlot,
  type RealAssignmentEntry,
} from '@/lib/modelCoverage';
import { newId } from '@/lib/modelSettings';

const AREAS: CoverageArea[] = ['streams', 'off_platform', 'subscription'];

function statusPillClass(status: CoverageSlot['status']): string {
  if (status === 'covered') return 'border-[#25D366]/40 bg-[#25D366]/10 text-[#25D366]';
  if (status === 'needs_cover') return 'border-[#FF1493]/40 bg-[#FF1493]/10 text-[#FF1493]';
  return 'border-white/15 bg-white/5 text-[#888888]';
}

const STATUS_LABEL: Record<CoverageSlot['status'], string> = {
  covered: 'Covered',
  needs_cover: 'Needs Cover',
  hidden: 'Hidden',
};

/* Slot pickers offer only ACTIVE platforms — matching /model/coverage, a
   platform without an Active status can never appear on the display. */
function platformOptionsFor(creatorId: string, area: CoverageArea): string[] {
  return activePlatformsFor(creatorId)[area];
}

function fmtDdMmYyyy(dateIso: string): string {
  const parts = safeTrim(dateIso).split('-');
  if (parts.length !== 3) return safeTrim(dateIso);
  const [y, m, d] = parts;
  return d + '/' + m + '/' + y;
}

function fmtStamp(iso: string): string {
  const value = safeTrim(iso);
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return pad(date.getDate()) + '/' + pad(date.getMonth() + 1) + '/' + date.getFullYear() + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
}

function PanelHeader({
  icon,
  title,
  subtitle,
  tone,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  tone: 'accent' | 'green';
}) {
  return (
    <div className="flex items-start gap-3">
      <span
        className={
          'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ' +
          (tone === 'green' ? 'bg-[#25D366]/15 text-[#25D366]' : 'bg-[#FF1493]/15 text-[#FF1493]')
        }
      >
        {icon}
      </span>
      <div className="min-w-0">
        <h3 className="text-base font-bold text-white">{title}</h3>
        <p className="mt-0.5 text-xs leading-relaxed text-[#888888]">{subtitle}</p>
      </div>
    </div>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return <p className="mb-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#666666]">{children}</p>;
}

const SELECT_CLASS =
  'min-h-[44px] w-full rounded-xl border border-white/10 bg-[#111111] px-3 text-sm text-white outline-none transition-colors focus:border-[#FF1493]';
const INPUT_CLASS =
  'min-h-[44px] w-full rounded-xl border border-white/10 bg-[#111111] px-3 text-sm text-white placeholder:text-[#555555] outline-none transition-colors focus:border-[#FF1493]';

export default function TeamCoverageCard({ creatorId }: { creatorId: string }) {
  const id = safeTrim(creatorId);
  const [tick, setTick] = useState(0);
  const [previewing, setPreviewing] = useState(false);
  const [flash, setFlash] = useState('');

  useEffect(() => {
    if (!id) return;
    const rebuild = () => setTick((t) => t + 1);
    syncCoverageDisplayToActivePlatforms(id);
    rebuild();
    const unsubscribe = subscribe(() => {
      syncCoverageDisplayToActivePlatforms(id);
      rebuild();
    });
    const onStorage = (event: StorageEvent) => {
      if (event.key && event.key.startsWith('minicookies_')) {
        syncCoverageDisplayToActivePlatforms(id);
        rebuild();
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      unsubscribe();
      window.removeEventListener('storage', onStorage);
    };
  }, [id]);

  const fields = useMemo(() => (id ? coverageFieldsFor(id) : null), [id, tick]);
  const members = useMemo(() => loadTeamRecords().filter((member) => member.status === 'approved'), [tick]);

  const notify = (message: string) => {
    setFlash(message);
    window.setTimeout(() => setFlash(''), 3500);
  };

  if (!id || !fields) return null;

  const real = fields.realAssignments;
  const display = fields.coverageDisplay;
  /* What the model actually sees: not hidden AND the Show Role toggle is ON. */
  const visibleSlots = display.slots.filter(
    (slot) => slot.status !== 'hidden' && slot.showRole === true
  );
  const realFilled = real.entries.filter((entry) => safeTrim(entry.memberId)).length;

  const addRealEntry = (entry: Omit<RealAssignmentEntry, 'id'>) => {
    const current = loadRealAssignments(id);
    saveRealAssignments(id, { entries: [{ ...entry, id: newId() }, ...current.entries], updatedAt: current.updatedAt });
    notify('Real assignment saved (admin roster only — never shown to the model).');
  };

  const removeRealEntry = (entryId: string) => {
    const current = loadRealAssignments(id);
    const filtered = current.entries.filter((entry) => entry.id !== entryId);
    saveRealAssignments(id, { entries: filtered, updatedAt: current.updatedAt });
  };

  const saveDisplaySlots = (slots: CoverageSlot[]) => {
    const current = loadCoverageDisplay(id);
    return saveCoverageDisplay(id, { ...current, slots });
  };

  const updateSlot = (slotId: string, patch: Partial<CoverageSlot>) => {
    saveDisplaySlots(loadCoverageDisplay(id).slots.map((slot) => (slot.id === slotId ? { ...slot, ...patch } : slot)));
  };

  const removeSlot = (slotId: string) => {
    saveDisplaySlots(loadCoverageDisplay(id).slots.filter((slot) => slot.id !== slotId));
  };

  const addDisplaySlot = (area: CoverageArea, platform: string, roleLabel: string) => {
    if (!safeTrim(platform) || !safeTrim(roleLabel)) return;
    const current = loadCoverageDisplay(id);
    saveCoverageDisplay(id, {
      ...current,
      slots: [
        /* Show Role defaults OFF — the assignment stays admin-only until the
           admin explicitly opts the role title into the model's view. */
        { id: newId(), area, platform, roleLabel: safeTrim(roleLabel), memberName: '', status: 'covered', showRole: false },
      ],
    });
  };

  const setDisplayMode = (mode: CoverageDisplayMode) => {
    const current = loadCoverageDisplay(id);
    saveCoverageDisplay(id, { ...current, displayMode: mode });
    notify('Display mode changed — this only affects what the model sees, never the real roster.');
  };

  const applyUniversalTemplate = () => {
    const current = loadCoverageDisplay(id);
    saveCoverageDisplay(id, {
      ...current,
      displayMode: 'universal_preset',
      presetLabel: 'Universal Full-Coverage',
      slots: buildUniversalSlots(id),
    });
    notify('Universal Full-Coverage applied to the model view — the real roster was not touched.');
  };

  const syncDisplayFromReal = () => {
    const slots: CoverageSlot[] = real.entries
      .filter((entry) => safeTrim(entry.memberId))
      .map((entry) => ({
        id: newId(),
        area: entry.area,
        platform: entry.platform,
        roleLabel: entry.role,
        memberName: entry.memberName,
        status: 'covered' as const,
        showRole: false,
      }));
    const current = loadCoverageDisplay(id);
    saveCoverageDisplay(id, { ...current, displayMode: 'mirror_real', presetLabel: 'Mirrored from real roster', slots });
    notify('Display mirrored from the real roster (wrote the display only).');
  };

  return (
    <div className="space-y-5">
      {/* Side-by-side audit indicator (admin only) */}
      <div className="rounded-xl border border-white/10 bg-black/40 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#666666]">
            <ShieldCheck size={12} className="text-[#FF1493]" /> Internal audit
          </p>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#25D366]/40 bg-[#25D366]/10 px-3 py-1 text-xs font-bold text-[#25D366]">
            Real Staffed: {realFilled}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#FF1493]/40 bg-[#FF1493]/10 px-3 py-1 text-xs font-bold text-[#FF1493]">
            Model Sees: {visibleSlots.filter((s) => s.status === 'covered').length}/{visibleSlots.length} Roles
          </span>
          {visibleSlots.length > 0 && realFilled < visibleSlots.length && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-amber-400/10 px-3 py-1 text-xs font-semibold text-amber-300">
              <TriangleAlert size={12} /> Staffing gap — model sees more coverage than actually staffed
            </span>
          )}
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-[#666666]">
          The left figure is the true operational roster. The right figure is what /model/coverage displays. Keep the
          gap in mind when the display shows full coverage.
        </p>
      </div>

      {safeTrim(flash) && (
        <p className="rounded-xl border border-[#FF1493]/30 bg-[#FF1493]/10 px-4 py-2.5 text-xs font-semibold text-white">
          {flash}
        </p>
      )}

      <div className="grid gap-5 xl:grid-cols-2">
        {/* Panel 1: Real Operational Roster */}
        <section className="rounded-2xl border border-[#25D366]/25 bg-[#0A0A0A] p-5">
          <PanelHeader
            tone="green"
            icon={<Users size={17} />}
            title="Real Operational Roster (Admin Only)"
            subtitle="Actual staff on real platform accounts and shifts. The model never sees this panel or these names."
          />

          <RealRosterEditor creatorId={id} members={members} onAdd={addRealEntry} />

          {real.entries.length === 0 ? (
            <p className="mt-4 rounded-xl border border-dashed border-white/10 px-4 py-5 text-center text-xs text-[#666666]">
              No real assignments recorded yet — add actual staff above.
            </p>
          ) : (
            <div className="mt-4 space-y-2">
              {real.entries.map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#111111] px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-xs font-semibold text-white">
                      {safeTrim(entry.memberName) || 'Unassigned'}
                      <span className="rounded-full border border-white/10 bg-black/40 px-2 py-0.5 text-[10px] font-medium text-[#888888]">
                        {COVERAGE_AREA_LABEL[entry.area]}
                      </span>
                      <span className="rounded-full border border-white/10 bg-black/40 px-2 py-0.5 text-[10px] font-medium text-[#888888]">
                        {entry.platform}
                      </span>
                    </p>
                    <p className="mt-1 text-[11px] text-[#888888]">
                      {entry.role}
                      {safeTrim(entry.shiftDate) ? ' · ' + fmtDdMmYyyy(entry.shiftDate) : ''}
                      {safeTrim(entry.note) ? ' · ' + entry.note : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeRealEntry(entry.id)}
                    aria-label={'Remove assignment for ' + entry.memberName}
                    className="shrink-0 rounded-lg p-2 text-[#666666] transition-colors hover:bg-white/5 hover:text-red-400"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Panel 2: Model-Facing Coverage Display */}
        <section className="rounded-2xl border border-[#FF1493]/30 bg-[#0A0A0A] p-5">
          <PanelHeader
            tone="accent"
            icon={<Eye size={17} />}
            title="Model-Facing Coverage Display"
            subtitle="Controls exactly what /model/coverage shows. These controls never touch the real roster."
          />

          <button
            type="button"
            onClick={() => setPreviewing((prev) => !prev)}
            className={
              'mt-4 flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border px-4 text-xs font-bold transition-colors ' +
              (previewing
                ? 'border-[#FF1493] bg-[#FF1493]/15 text-[#FF1493]'
                : 'border-white/10 bg-[#111111] text-[#888888] hover:border-[#FF1493]/50 hover:text-white')
            }
          >
            <span className="flex items-center gap-2">
              <Eye size={14} />
              {previewing ? 'Preview Model View: ON' : 'Preview Model View'}
            </span>
            <span className="font-normal text-[#666666]">shown badges are display-only, not real staffing</span>
          </button>

          {previewing && (
            <div className="mt-3 rounded-xl border-2 border-dashed border-[#FF1493]/50 bg-[#FF1493]/[0.04] p-4">
              <p className="mb-3 flex items-center gap-2 rounded-lg border border-[#FF1493]/40 bg-[#FF1493]/10 px-3 py-2 text-[11px] font-bold text-[#FF1493]">
                <TriangleAlert size={12} /> PREVIEW — MODEL VIEW (/model/coverage). Badges below are display-only and do
                not reflect real staffing.
              </p>
              {visibleSlots.length === 0 ? (
                <p className="px-1 py-2 text-xs text-[#666666]">The model currently sees no coverage slots.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {visibleSlots.map((slot) => (
                    <p
                      key={slot.id}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#FF1493]/35 bg-[#FF1493]/10 px-3 py-1.5 text-xs font-semibold text-[#FF1493]"
                    >
                      {slot.roleLabel}
                      <span className="font-normal text-white/50">{slot.platform}</span>
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="mt-4">
            <FieldLabel>Display Mode</FieldLabel>
            <div className="grid gap-2 sm:grid-cols-3">
              {COVERAGE_DISPLAY_MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setDisplayMode(mode)}
                  className={
                    'min-h-[44px] rounded-xl border px-3 text-xs font-semibold transition-colors ' +
                    (display.displayMode === mode
                      ? 'border-[#FF1493]/60 bg-[#FF1493]/15 text-[#FF1493]'
                      : 'border-white/10 bg-[#111111] text-[#888888] hover:text-white')
                  }
                >
                  {COVERAGE_MODE_LABEL[mode]}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={applyUniversalTemplate}
              className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#FF1493] px-4 text-sm font-bold text-white transition-opacity hover:opacity-90"
            >
              <Plus size={15} /> Apply Universal Full-Coverage Template
            </button>
            <button
              type="button"
              onClick={syncDisplayFromReal}
              className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#111111] px-4 text-xs font-semibold text-[#888888] transition-colors hover:border-[#FF1493]/50 hover:text-white"
            >
              <RefreshCcw size={13} /> Sync Display from Real Roster
            </button>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-[#666666]">
            Both buttons write the display only — the real roster panel is never modified by them.
          </p>

          <div className="mt-4">
            <FieldLabel>
              Displayed Slots ({visibleSlots.length} visible · {display.slots.length} total)
            </FieldLabel>
            {display.slots.length === 0 ? (
              <p className="rounded-xl border border-dashed border-white/10 px-4 py-5 text-center text-xs text-[#666666]">
                No display slots yet — apply the template or add one below.
              </p>
            ) : (
              <div className="max-h-[380px] space-y-2 overflow-y-auto pr-1">
                {display.slots.map((slot) => (
                  <div key={slot.id} className="rounded-xl border border-white/10 bg-[#111111] p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full border border-white/10 bg-black/40 px-2 py-0.5 text-[10px] font-medium text-[#888888]">
                        {COVERAGE_AREA_LABEL[slot.area]} · {slot.platform}
                      </span>
                      <span
                        className={
                          'ml-auto inline-block rounded-full border px-2.5 py-0.5 text-[10px] font-bold ' +
                          statusPillClass(slot.status)
                        }
                      >
                        {STATUS_LABEL[slot.status]}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeSlot(slot.id)}
                        aria-label={'Remove displayed slot ' + slot.roleLabel}
                        className="shrink-0 rounded-lg p-1.5 text-[#666666] transition-colors hover:bg-white/5 hover:text-red-400"
                      >
                        <X size={13} />
                      </button>
                    </div>
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      <input
                        value={slot.roleLabel}
                        onChange={(event) => updateSlot(slot.id, { roleLabel: event.target.value })}
                        placeholder="Role label (e.g. Stream Chatter)"
                        className={INPUT_CLASS}
                      />
                      <input
                        value={slot.memberName}
                        onChange={(event) => updateSlot(slot.id, { memberName: event.target.value })}
                        placeholder="Alias shown to the model (optional)"
                        className={INPUT_CLASS}
                      />
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {(['covered', 'needs_cover', 'hidden'] as const).map((status) => (
                        <button
                          key={status}
                          type="button"
                          onClick={() => updateSlot(slot.id, { status })}
                          className={
                            'min-h-[36px] rounded-full border px-3 text-[11px] font-semibold transition-colors ' +
                            (slot.status === status
                              ? statusPillClass(status)
                              : 'border-white/10 bg-black/40 text-[#888888] hover:text-white')
                          }
                        >
                          {STATUS_LABEL[status]}
                        </button>
                      ))}
                      {/* Role-only visibility: the model's page shows the role
                          title ONLY when this is ON — never a name. */}
                      <button
                        type="button"
                        onClick={() => updateSlot(slot.id, { showRole: slot.showRole !== true })}
                        aria-pressed={slot.showRole === true}
                        className={
                          'ml-auto flex min-h-[36px] items-center gap-1.5 rounded-full border px-3 text-[11px] font-semibold transition-colors ' +
                          (slot.showRole === true
                            ? 'border-emerald-400/40 bg-emerald-400/10 text-emerald-300'
                            : 'border-white/10 bg-black/40 text-[#888888] hover:text-white')
                        }
                      >
                        <Eye size={11} />
                        Show Role on Model's Team Page: {slot.showRole === true ? 'ON' : 'OFF'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <AddSlotForm creatorId={id} onAdd={addDisplaySlot} />
          </div>

          {safeTrim(display.updatedAt) && (
            <p className="mt-3 text-[10px] text-[#666666]">Display last updated {fmtStamp(display.updatedAt)}</p>
          )}
        </section>
      </div>
    </div>
  );
}

function RealRosterEditor({
  creatorId,
  members,
  onAdd,
}: {
  creatorId: string;
  members: { id: string; fullName: string }[];
  onAdd: (entry: Omit<RealAssignmentEntry, 'id'>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [area, setArea] = useState<CoverageArea>('streams');
  const [platform, setPlatform] = useState('');
  const [role, setRole] = useState<string>(TEAM_ROLES[0]);
  const [memberId, setMemberId] = useState('');
  const [shiftDate, setShiftDate] = useState('');
  const [note, setNote] = useState('');

  const platforms = platformOptionsFor(creatorId, area);

  useEffect(() => {
    if (!platforms.includes(platform)) setPlatform(platforms[0] ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [area]);

  const submit = () => {
    const member = members.find((entry) => entry.id === memberId);
    if (!member || !safeTrim(platform)) return;
    onAdd({
      area,
      platform,
      role,
      memberId: member.id,
      memberName: member.fullName,
      shiftDate: safeTrim(shiftDate),
      note: safeTrim(note),
    });
    setShiftDate('');
    setNote('');
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-4 flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-[#25D366]/40 bg-[#25D366]/10 px-3 text-xs font-bold text-[#25D366] transition-opacity hover:opacity-85"
      >
        <Plus size={13} /> Add Real Assignment
      </button>
    );
  }

  return (
    <div className="mt-4 space-y-3 rounded-xl border border-[#25D366]/30 bg-black/50 p-4">
      <div className="flex items-center justify-between">
        <p className="text-xs font-bold text-white">New real assignment</p>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Cancel real assignment"
          className="rounded p-1 text-[#888888] transition-colors hover:text-white"
        >
          <X size={14} />
        </button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          <FieldLabel>Area</FieldLabel>
          <select value={area} onChange={(event) => setArea(event.target.value as CoverageArea)} className={SELECT_CLASS}>
            {AREAS.map((entry) => (
              <option key={entry} value={entry} className="bg-[#111111]">
                {COVERAGE_AREA_LABEL[entry]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <FieldLabel>Platform / Account</FieldLabel>
          <select value={platform} onChange={(event) => setPlatform(event.target.value)} className={SELECT_CLASS}>
            {platforms.map((entry) => (
              <option key={entry} value={entry} className="bg-[#111111]">
                {entry}
              </option>
            ))}
          </select>
        </label>
        <label>
          <FieldLabel>Role</FieldLabel>
          <select value={role} onChange={(event) => setRole(event.target.value)} className={SELECT_CLASS}>
            {TEAM_ROLES.map((entry) => (
              <option key={entry} value={entry} className="bg-[#111111]">
                {entry}
              </option>
            ))}
          </select>
        </label>
        <label>
          <FieldLabel>Team Member (real name)</FieldLabel>
          <select value={memberId} onChange={(event) => setMemberId(event.target.value)} className={SELECT_CLASS}>
            <option value="" className="bg-[#111111]">
              Select member…
            </option>
            {members.map((member) => (
              <option key={member.id} value={member.id} className="bg-[#111111]">
                {member.fullName}
              </option>
            ))}
          </select>
        </label>
        <label>
          <FieldLabel>Shift Date (optional)</FieldLabel>
          <input
            type="date"
            value={shiftDate}
            onChange={(event) => setShiftDate(event.target.value)}
            className={SELECT_CLASS + ' [color-scheme:dark]'}
          />
        </label>
        <label>
          <FieldLabel>Note (optional)</FieldLabel>
          <input
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="e.g. overnight cover"
            className={INPUT_CLASS}
          />
        </label>
      </div>
      <button
        type="button"
        onClick={submit}
        disabled={!memberId || !safeTrim(platform)}
        className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#25D366] px-4 text-sm font-bold text-black transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Plus size={14} /> Save Real Assignment
      </button>
      {members.length === 0 && (
        <p className="text-[11px] text-amber-300">
          No approved team members yet — approve team applications first to assign real staff.
        </p>
      )}
    </div>
  );
}

function AddSlotForm({
  creatorId,
  onAdd,
}: {
  creatorId: string;
  onAdd: (area: CoverageArea, platform: string, roleLabel: string) => void;
}) {
  const [area, setArea] = useState<CoverageArea>('streams');
  const [platform, setPlatform] = useState('');
  const [roleLabel, setRoleLabel] = useState('');
  const platforms = platformOptionsFor(creatorId, area);

  useEffect(() => {
    if (!platforms.includes(platform)) setPlatform(platforms[0] ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [area]);

  return (
    <div className="mt-3 grid gap-2 sm:grid-cols-4">
      <select
        value={area}
        onChange={(event) => setArea(event.target.value as CoverageArea)}
        className={SELECT_CLASS}
        aria-label="Slot area"
      >
        {AREAS.map((entry) => (
          <option key={entry} value={entry} className="bg-[#111111]">
            {COVERAGE_AREA_LABEL[entry]}
          </option>
        ))}
      </select>
      <select
        value={platform}
        onChange={(event) => setPlatform(event.target.value)}
        className={SELECT_CLASS}
        aria-label="Slot platform"
      >
        {platforms.map((entry) => (
          <option key={entry} value={entry} className="bg-[#111111]">
            {entry}
          </option>
        ))}
      </select>
      <input
        value={roleLabel}
        onChange={(event) => setRoleLabel(event.target.value)}
        placeholder="Role label"
        className={INPUT_CLASS}
      />
      <button
        type="button"
        onClick={() => {
          onAdd(area, platform, roleLabel);
          setRoleLabel('');
        }}
        disabled={!safeTrim(roleLabel) || !safeTrim(platform)}
        className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#FF1493]/40 bg-[#FF1493]/10 px-3 text-xs font-bold text-[#FF1493] transition-opacity hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Plus size={13} /> Add Slot
      </button>
    </div>
  );
}
