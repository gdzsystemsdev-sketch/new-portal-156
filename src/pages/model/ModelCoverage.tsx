import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { UsersRound, ShieldCheck, Clock, ChevronRight, CircleCheck as CheckCircle2, MessageCircle, Heart, MonitorPlay, Info } from 'lucide-react';

import { useModelPortal } from '@/components/ModelPortalProvider';
import { SANDBOX_CREATOR_ID } from '@/lib/creatorStore';
import { subscribe } from '@/lib/snapshotStore';
import {
  COVERAGE_AREA_LABEL,
  countActivePlatforms,
  coverageModelSummary,
  loadCoverageDisplay,
  modelVisibleSlots,
  syncCoverageDisplayToActivePlatforms,
  type CoverageArea,
  type CoverageDisplay,
  type CoverageSlot,
} from '@/lib/modelCoverage';
import { safeTrim } from '@/lib/strings';

const ACCENT = '#FF1493';
const WHATSAPP_GREEN = '#25D366';

const AREAS: CoverageArea[] = ['streams', 'off_platform', 'subscription'];

const AREA_ICONS: Record<CoverageArea, typeof MonitorPlay> = {
  streams: MonitorPlay,
  off_platform: MessageCircle,
  subscription: Heart,
};

/* One-line legend so models understand each universal role without
   exposing any internal staffing detail. */
const ROLE_LEGEND: Record<string, string> = {
  Coach: 'Trains you and reviews your streams to help you grow',
  'Tech Support': 'Fixes technical issues so your streams run smoothly',
  'Profile Operator': 'Keeps your profiles, bios and galleries up to date',
  'Stream Chatter': 'Chats with fans in your chat while you stream',
  Manager: 'Your main point of contact for anything day to day',
  'Chatter 1': 'Handles fan conversations during Shift 1',
  'Chatter 2': 'Handles fan conversations during Shift 2',
  'Chatter 3': 'Handles fan conversations during Shift 3',
};

const legendFor = (roleLabel: string): string => ROLE_LEGEND[safeTrim(roleLabel)] ?? 'Part of your dedicated team';

interface PlatformGroup {
  platform: string;
  slots: CoverageSlot[];
}

function groupByPlatform(slots: CoverageSlot[]): PlatformGroup[] {
  const groups: PlatformGroup[] = [];
  const byName = new Map<string, CoverageSlot[]>();
  slots.forEach((slot) => {
    const list = byName.get(slot.platform);
    if (list) list.push(slot);
    else byName.set(slot.platform, [slot]);
  });
  byName.forEach((list, platform) => groups.push({ platform, slots: list }));
  return groups;
}

function useCoverageDisplay(creatorId: string, isSandbox: boolean): CoverageDisplay | null {
  const [display, setDisplay] = useState<CoverageDisplay | null>(() =>
    isSandbox ? null : loadCoverageDisplay(creatorId)
  );

  useEffect(() => {
    if (isSandbox) {
      setDisplay(null);
      return;
    }
    const reload = () => setDisplay(loadCoverageDisplay(creatorId));
    syncCoverageDisplayToActivePlatforms(creatorId);
    reload();
    const unsubscribe = subscribe(() => {
      syncCoverageDisplayToActivePlatforms(creatorId);
      reload();
    });
    const onStorage = () => {
      syncCoverageDisplayToActivePlatforms(creatorId);
      reload();
    };
    window.addEventListener('storage', onStorage);
    return () => {
      unsubscribe();
      window.removeEventListener('storage', onStorage);
    };
  }, [creatorId, isSandbox]);

  return display;
}

function StatusPill({ label, tone }: { label: string; tone: 'pink' | 'green' | 'neutral' }) {
  const style =
    tone === 'green'
      ? { backgroundColor: 'rgba(37, 211, 102, 0.15)', color: WHATSAPP_GREEN, borderColor: 'rgba(37, 211, 102, 0.4)' }
      : tone === 'pink'
        ? { backgroundColor: 'rgba(255, 20, 147, 0.15)', color: ACCENT, borderColor: 'rgba(255, 20, 147, 0.4)' }
        : { backgroundColor: 'rgba(255, 255, 255, 0.05)', color: '#FFFFFF', borderColor: 'rgba(255, 255, 255, 0.15)' };
  return (
    <span
      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-semibold"
      style={style}
    >
      {tone === 'green' && <CheckCircle2 size={13} />}
      {label}
    </span>
  );
}

/* Role title ONLY — no staff names, handles or personal details ever
   reach the model through this pill. */
function RolePill({ slot }: { slot: CoverageSlot }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold"
      style={{ backgroundColor: 'rgba(255, 20, 147, 0.12)', color: ACCENT, borderColor: 'rgba(255, 20, 147, 0.35)' }}
    >
      {safeTrim(slot.roleLabel)}
      <span className="font-normal text-white/50">{slot.platform}</span>
    </span>
  );
}

export default function ModelCoverage() {
  const { creatorId: portalCreatorId } = useModelPortal();
  const creatorId = portalCreatorId ?? SANDBOX_CREATOR_ID;
  const isSandbox = creatorId === SANDBOX_CREATOR_ID;

  const display = useCoverageDisplay(creatorId, isSandbox);
  const summary = useMemo(() => coverageModelSummary(display), [display]);
  // Same Active-status source of truth as Admin's Platforms & Categories.
  const activePlatformCount = isSandbox ? 0 : countActivePlatforms(creatorId);

  const slotsByArea = useMemo(() => {
    const map = new Map<CoverageArea, CoverageSlot[]>();
    AREAS.forEach((area) => map.set(area, []));
    modelVisibleSlots(display).forEach((slot) => {
      map.get(slot.area)?.push(slot);
    });
    return map;
  }, [display]);

  const coveragePct = summary.totalSlots > 0 ? Math.round((summary.filledSlots / summary.totalSlots) * 100) : 0;
  const [showLegend, setShowLegend] = useState(false);

  return (
    <div className="min-h-screen bg-[#000000] px-4 pb-24 pt-6 sm:px-6">
      <div className="mx-auto w-full max-w-2xl">
        {/* Header */}
        <div className="mb-6 flex items-center gap-3">
          <span
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl"
            style={{ backgroundColor: 'rgba(255, 20, 147, 0.15)', border: '1px solid rgba(255, 20, 147, 0.4)' }}
          >
            <UsersRound size={24} style={{ color: ACCENT }} />
          </span>
          <div>
            <h1 className="text-2xl font-bold text-white">My Team &amp; Coverage</h1>
            <p className="text-sm text-white/60">Who covers your platforms and how your team shows up to fans.</p>
          </div>
        </div>

        {/* Top summary strip */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div
            className="flex flex-col justify-between rounded-2xl border bg-[#0A0A0A] p-4 sm:col-span-1"
            style={{ borderColor: 'rgba(255, 20, 147, 0.35)' }}
          >
            <p className="text-xs font-semibold uppercase tracking-wide text-white/50">Overall Coverage</p>
            {summary.empty ? (
              <p className="mt-2 text-lg font-bold text-white">Being set up</p>
            ) : (
              <p className="mt-2 text-lg font-bold" style={{ color: summary.allCovered ? WHATSAPP_GREEN : ACCENT }}>
                {coveragePct}% Covered
              </p>
            )}
          </div>
          <div className="rounded-2xl border border-white/10 bg-[#0A0A0A] p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-white/50">Active Platforms</p>
            <p className="mt-2 text-lg font-bold text-white">{activePlatformCount}</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-[#0A0A0A] p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-white/50">Shift Protection</p>
            <p className="mt-2 inline-flex items-center gap-1.5 text-lg font-bold" style={{ color: WHATSAPP_GREEN }}>
              <ShieldCheck size={18} />
              24/7
            </p>
          </div>
        </div>

        {summary.empty && (
          <div className="mt-4 rounded-2xl border border-white/10 bg-[#0A0A0A] p-6 text-center">
            <span
              className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full"
              style={{ backgroundColor: 'rgba(255, 20, 147, 0.12)' }}
            >
              <Clock size={26} style={{ color: ACCENT }} />
            </span>
            <h2 className="text-lg font-bold text-white">Your team coverage is being set up</h2>
            <p className="mx-auto mt-2 max-w-md text-base leading-relaxed text-white/60">
              Your agency is putting the finishing touches on your team. As soon as it is live, this page shows
              who handles each account — no action needed from you.
            </p>
          </div>
        )}

        {/* Grouped sections */}
        {AREAS.map((area) => {
          const slots = slotsByArea.get(area) ?? [];
          const groups = groupByPlatform(slots);
          const Icon = AREA_ICONS[area];
          if (groups.length === 0) return null;
          return (
            <section key={area} className="mt-6">
              <div className="mb-3 flex items-center gap-2">
                <Icon size={18} style={{ color: ACCENT }} />
                <h2 className="text-lg font-bold text-white">{COVERAGE_AREA_LABEL[area]}</h2>
                <span className="ml-auto rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-white/50">
                  {groups.length} platform{groups.length === 1 ? '' : 's'}
                </span>
              </div>
              <div className="space-y-3">
                {groups.map((group) => (
                  <article
                    key={group.platform}
                    className="rounded-2xl border border-white/10 bg-[#0A0A0A] p-5"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <h3 className="text-base font-bold text-white">{group.platform}</h3>
                      <StatusPill label="Active" tone="green" />
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {group.slots.map((slot) => (
                        <RolePill key={slot.id} slot={slot} />
                      ))}
                    </div>
                  </article>
                ))}
              </div>
            </section>
          );
        })}

        {/* Role legend */}
        <div className="mt-6 rounded-2xl border border-white/10 bg-[#0A0A0A]">
          <button
            type="button"
            onClick={() => setShowLegend((open) => !open)}
            className="flex min-h-[48px] w-full items-center justify-between gap-3 px-5 py-3 text-left"
          >
            <span className="inline-flex items-center gap-2 text-sm font-semibold text-white/70">
              <Info size={16} style={{ color: ACCENT }} />
              What does each role do?
            </span>
            <ChevronRight
              size={18}
              className="shrink-0 text-white/40 transition-transform"
              style={{ transform: showLegend ? 'rotate(90deg)' : 'none' }}
            />
          </button>
          {showLegend && (
            <ul className="space-y-2 border-t border-white/10 px-5 py-4">
              {Object.entries(ROLE_LEGEND).map(([role, description]) => (
                <li key={role} className="text-sm leading-relaxed text-white/60">
                  <span className="font-semibold" style={{ color: ACCENT }}>
                    {role}
                  </span>{' '}
                  — {description}
                </li>
              ))}
            </ul>
          )}
        </div>

        <Link
          to="/model/onboarding"
          className="mt-6 flex min-h-[48px] items-center justify-center gap-2 rounded-2xl border px-5 py-3 text-sm font-semibold transition-colors"
          style={{ borderColor: 'rgba(255, 20, 147, 0.6)', backgroundColor: 'rgba(255, 20, 147, 0.15)', color: ACCENT }}
        >
          <ShieldCheck size={18} />
          Back to dashboard
          <ChevronRight size={18} />
        </Link>
      </div>
    </div>
  );
}
