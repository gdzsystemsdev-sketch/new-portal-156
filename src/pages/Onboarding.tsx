import { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Loader as Loader2, Lock, Plus, Search } from 'lucide-react';
import { supabase, type Creator } from '@/lib/supabase';
import {
  APPLICANT_STAGES,
  STAGE_PILL_CLASS,
  deleteApplicant,
  insertApplicant,
  loadApplicants,
  updateApplicant,
  type Applicant,
  type ApplicantStage,
  type NewApplicantInput,
} from '@/lib/onboarding';
import { isAdminRole, loadPortalRole } from '@/lib/roleStore';
import IntakeModal from '@/components/onboarding/IntakeModal';
import ApplicantDrawer from '@/components/onboarding/ApplicantDrawer';

type StageFilter = 'all' | ApplicantStage;

const DATE_FMT = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
const TIME_FMT = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });

function formatCallSlot(callDate: string, callTime: string): string {
  const date = callDate?.trim() ?? '';
  if (!date) return 'Not scheduled';
  const time = callTime?.trim() ?? '';
  const parsed = new Date(time ? date + 'T' + time : date + 'T00:00:00');
  if (Number.isNaN(parsed.getTime())) return date + (time ? ' · ' + time : '');
  const dateLabel = DATE_FMT.format(parsed);
  return time ? dateLabel + ' · ' + TIME_FMT.format(parsed) : dateLabel;
}

function formatAppliedDate(appliedDate: string): string {
  const date = appliedDate?.trim() ?? '';
  if (!date) return '—';
  const parsed = new Date(date + 'T00:00:00');
  return Number.isNaN(parsed.getTime()) ? date : DATE_FMT.format(parsed);
}

export default function Onboarding() {
  const [role, setRole] = useState(() => loadPortalRole());

  useEffect(() => {
    const syncRole = () => setRole(loadPortalRole());
    window.addEventListener('focus', syncRole);
    window.addEventListener('storage', syncRole);
    return () => {
      window.removeEventListener('focus', syncRole);
      window.removeEventListener('storage', syncRole);
    };
  }, []);

  const [creators, setCreators] = useState<Creator[]>([]);
  const [applicants, setApplicants] = useState<Applicant[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const [stageFilter, setStageFilter] = useState<StageFilter>('all');
  const [search, setSearch] = useState('');

  const [intakeOpen, setIntakeOpen] = useState(false);
  const [drawerId, setDrawerId] = useState<string | null>(null);
  const [promotingId, setPromotingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [creatorsRes, applicantsRes] = await Promise.all([
        supabase.from('creators').select('*').order('created_at', { ascending: true }),
        loadApplicants(),
      ]);
      if (cancelled) return;
      setCreators(creatorsRes.data ?? []);
      setApplicants(applicantsRes);
      setLoadError(false);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const counts = useMemo(() => {
    const byStage = Object.fromEntries(APPLICANT_STAGES.map((s) => [s, 0])) as Record<ApplicantStage, number>;
    for (const a of applicants) byStage[a.stage] += 1;
    return byStage;
  }, [applicants]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return applicants.filter((a) => {
      if (stageFilter !== 'all' && a.stage !== stageFilter) return false;
      if (!query) return true;
      const name = (a?.name ?? '').toLowerCase();
      const email = (a?.email ?? '').toLowerCase();
      const whatsapp = (a?.whatsapp ?? '').toLowerCase();
      return name.includes(query) || email.includes(query) || whatsapp.includes(query);
    });
  }, [applicants, stageFilter, search]);

  const drawerApplicant = applicants.find((a) => a.id === drawerId) ?? null;

  const handleIntake = async (input: NewApplicantInput) => {
    const saved = await insertApplicant(input);
    if (!saved) return false;
    setApplicants((prev) => [...prev, saved]);
    return true;
  };

  const handleUpdate = async (id: string, patch: Parameters<typeof updateApplicant>[1]) => {
    const saved = await updateApplicant(id, patch);
    if (!saved) return false;
    setApplicants((prev) => prev.map((a) => (a.id === id ? saved : a)));
    return true;
  };

  const handleCreateCreator = async (applicant: Applicant) => {
    if (promotingId) return false;
    setPromotingId(applicant.id);
    setActionError(null);
    const existing = creators.find(
      (c) => (c.email ?? '').trim().toLowerCase() === applicant.email.trim().toLowerCase()
    );
    let creator = existing ?? null;
    if (!creator) {
      const { data, error } = await supabase
        .from('creators')
        .insert({
          display_name: applicant.name,
          handle: applicant.handle,
          email: applicant.email,
          onboarding_progress: 0,
          stage: 'Pre-Onboarding',
        })
        .select()
        .single();
      if (error || !data) {
        setActionError('Could not create the creator account. Please try again.');
        setPromotingId(null);
        return false;
      }
      creator = data as Creator;
    }
    const marked = await updateApplicant(applicant.id, { creator_created: true });
    if (!marked) {
      setActionError('Could not create the creator account. Please try again.');
      setPromotingId(null);
      return false;
    }
    setApplicants((prev) => prev.map((a) => (a.id === applicant.id ? marked : a)));
    if (!existing) setCreators((prev) => [...prev, creator as Creator]);
    setPromotingId(null);
    return true;
  };

  const handleDelete = async (id: string) => {
    const ok = await deleteApplicant(id);
    if (ok) {
      setApplicants((prev) => prev.filter((a) => a.id !== id));
      setDrawerId((prev) => (prev === id ? null : prev));
    }
  };

  if (!isAdminRole(role)) {
    return (
      <div className="flex min-h-[420px] items-center justify-center rounded-2xl border border-white/10 bg-[#0A0A0A]">
        <div className="max-w-sm px-6 py-10 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-[#FF1493]/40 bg-[#FF1493]/10">
            <Lock size={20} className="text-[#FF1493]" />
          </div>
          <h2 className="mt-5 text-xl font-semibold text-white">Admin access only</h2>
          <p className="mt-2 text-sm leading-relaxed text-[#888888]">
            This page is restricted to agency administrators. Switch the portal role back to Admin to manage the
            onboarding pipeline.
          </p>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex min-h-[400px] items-center justify-center rounded-2xl border border-white/10 bg-[#0A0A0A]">
        <Loader2 size={20} className="animate-spin text-[#888888]" />
      </div>
    );
  }

  const kpis: { label: ApplicantStage; value: number }[] = APPLICANT_STAGES.map((s) => ({
    label: s,
    value: counts[s],
  }));

  return (
    <div>
      <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-white">Onboarding &amp; Application Hub</h1>
          <p className="mt-2 text-sm text-[#888888]">
            Creator intake pipeline, three-way account setup, and equipment audits.
          </p>
        </div>
        <button
          onClick={() => setIntakeOpen(true)}
          className="flex items-center gap-2 rounded-lg bg-[#FF1493] px-4 py-2.5 text-sm font-medium text-white transition-opacity hover:opacity-90"
        >
          <Plus size={15} />
          Add Applicant / Intake
        </button>
      </div>

      {loadError && (
        <div className="mb-6 rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-300">
          Could not load the pipeline. Please refresh the page.
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-6">
        <button
          onClick={() => setStageFilter('all')}
          className={
            'rounded-2xl border p-5 text-left transition-colors ' +
            (stageFilter === 'all'
              ? 'border-[#FF1493]/60 bg-[#FF1493]/15'
              : 'border-white/10 bg-[#0A0A0A] hover:border-white/25')
          }
        >
          <p className={'text-[11px] tracking-wide ' + (stageFilter === 'all' ? 'text-[#FF1493]' : 'text-[#888888]')}>
            All
          </p>
          <p className={'mt-3 text-2xl font-semibold ' + (stageFilter === 'all' ? 'text-[#FF1493]' : 'text-white')}>
            {applicants.length}
          </p>
          <p className="mt-2 text-xs text-[#666666]">All applicants</p>
        </button>
        {kpis.map((kpi) => {
          const active = stageFilter === kpi.label;
          return (
            <button
              key={kpi.label}
              onClick={() => setStageFilter(active ? 'all' : kpi.label)}
              className={
                'rounded-2xl border p-5 text-left transition-colors ' +
                (active
                  ? 'border-[#FF1493]/60 bg-[#FF1493]/15'
                  : 'border-white/10 bg-[#0A0A0A] hover:border-white/25')
              }
            >
              <p className={'text-[11px] tracking-wide ' + (active ? 'text-[#FF1493]' : 'text-[#888888]')}>
                {kpi.label}
              </p>
              <p className={'mt-3 text-2xl font-semibold ' + (active ? 'text-[#FF1493]' : 'text-white')}>
                {kpi.value}
              </p>
              <p className="mt-2 text-xs text-[#666666]">Click to filter</p>
            </button>
          );
        })}
      </div>

      <div className="mt-6 rounded-2xl border border-white/10 bg-[#0A0A0A] p-6">
        <label htmlFor="applicant-search" className="text-xs font-medium uppercase tracking-wide text-[#888888]">
          Search
        </label>
        <div className="relative mt-3">
          <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#666666]" />
          <input
            id="applicant-search"
            type="search"
            placeholder="Search by name, email, or WhatsApp..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-lg border border-white/10 bg-black/50 py-2.5 pl-10 pr-4 text-sm text-white placeholder:text-[#555555] outline-none transition-colors focus:border-[#FF1493]/60"
          />
        </div>
      </div>

      <div className="mt-6 rounded-2xl border border-white/10 bg-[#0A0A0A]">
        <div className="border-b border-white/10 px-6 py-4">
          <h2 className="text-lg font-semibold tracking-tight text-white">APPLICANT PIPELINE</h2>
          <p className="mt-1 text-xs text-[#888888]">
            {filtered.length} of {applicants.length} applicant{applicants.length === 1 ? '' : 's'} shown
          </p>
        </div>

        {filtered.length === 0 ? (
          <div className="flex min-h-[160px] items-center justify-center">
            <p className="text-sm text-[#666666]">
              {applicants.length === 0 ? 'No applications in pipeline yet' : 'No applicants match your filters'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] text-left text-sm">
              <thead>
                <tr className="border-b border-white/10 text-[10px] uppercase tracking-wide text-[#888888]">
                  <th className="px-6 py-3 font-medium">Applicant</th>
                  <th className="px-4 py-3 font-medium">Contact</th>
                  <th className="px-4 py-3 font-medium">Stage</th>
                  <th className="px-4 py-3 font-medium">Call Date/Time</th>
                  <th className="px-4 py-3 font-medium">Applied Date</th>
                  <th className="px-6 py-3 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((applicant) => (
                  <tr
                    key={applicant.id}
                    onClick={() => setDrawerId(applicant.id)}
                    className="cursor-pointer border-b border-white/5 text-[#888888] last:border-0 hover:bg-white/[0.03]"
                  >
                    <td className="px-6 py-4">
                      <span className="flex items-center gap-3">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#FF1493]/15 text-sm font-semibold text-[#FF1493]">
                          {(applicant?.name ?? '').charAt(0).toUpperCase() || '?'}
                        </span>
                        <span>
                          <span className="block font-medium text-white">{applicant?.name ?? 'Unnamed'}</span>
                          <span className="block text-xs">{applicant?.handle ?? ''}</span>
                        </span>
                      </span>
                    </td>
                    <td className="px-4 py-4">
                      <span className="block text-xs text-white">{applicant?.whatsapp || '—'}</span>
                      <span className="block text-xs">{applicant?.email || '—'}</span>
                    </td>
                    <td className="px-4 py-4">
                      <span
                        className={
                          'inline-block rounded-full border px-3 py-1 text-[10px] ' +
                          STAGE_PILL_CLASS[applicant.stage]
                        }
                      >
                        {applicant.stage}
                      </span>
                    </td>
                    <td className="px-4 py-4">
                      <span className={applicant.call_date ? 'text-xs text-white' : 'text-xs text-[#666666]'}>
                        {formatCallSlot(applicant.call_date, applicant.call_time)}
                      </span>
                    </td>
                    <td className="px-4 py-4">
                      <span className="text-xs text-white">{formatAppliedDate(applicant.applied_date)}</span>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setDrawerId(applicant.id);
                        }}
                        className="ml-auto flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#111111] px-3 py-1.5 text-xs text-[#888888] transition-colors hover:border-[#FF1493]/50 hover:text-white"
                      >
                        Review
                        <ChevronRight size={12} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {actionError && (
        <div className="mt-6 rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-300">
          {actionError}
        </div>
      )}

      {intakeOpen && <IntakeModal open onClose={() => setIntakeOpen(false)} onCreate={handleIntake} />}

      {drawerApplicant && (
        <ApplicantDrawer
          applicant={drawerApplicant}
          onClose={() => setDrawerId(null)}
          onUpdate={handleUpdate}
          onCreateCreator={handleCreateCreator}
        />
      )}
    </div>
  );
}
