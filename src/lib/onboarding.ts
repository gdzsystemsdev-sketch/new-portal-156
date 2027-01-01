import { supabase } from '@/lib/supabase';
import { safeTrim } from '@/lib/strings';

export const APPLICANT_STAGES = [
  'Applied',
  'Call Scheduled',
  'Under Review',
  'Accepted',
  'Declined',
] as const;
export type ApplicantStage = (typeof APPLICANT_STAGES)[number];

/* Legacy pipeline rows map onto the closest new stage on read. */
export function normalizeStage(value: unknown): ApplicantStage {
  const raw = safeTrim(value);
  const exact = APPLICANT_STAGES.find((stage) => stage === raw);
  if (exact) return exact;
  const lower = raw.toLowerCase();
  if (lower.includes('declin') || lower.includes('reject')) return 'Declined';
  if (lower.includes('ready') || lower.includes('accept') || lower.includes('active')) return 'Accepted';
  if (lower.includes('call') || lower.includes('discovery')) return 'Call Scheduled';
  if (
    lower.includes('review') ||
    lower.includes('verification') ||
    lower.includes('booking') ||
    lower.includes('media')
  )
    return 'Under Review';
  return 'Applied';
}

export const DISCOVERY_STATUSES = ['Not Scheduled', 'Scheduled', 'Completed', 'No-Show'] as const;
export type DiscoveryStatus = (typeof DISCOVERY_STATUSES)[number];

export const ONBOARDING_PATHS = ['path_a', 'path_b', 'path_c'] as const;
export type OnboardingPath = (typeof ONBOARDING_PATHS)[number];

export const PATH_TITLE: Record<OnboardingPath, string> = {
  path_a: 'Path A: New Accounts',
  path_b: 'Path B: Existing Accounts',
  path_c: 'Path C: Hybrid',
};

export const PATH_PILL_CLASS: Record<OnboardingPath, string> = {
  path_a: 'border-sky-400/30 bg-sky-400/10 text-sky-300',
  path_b: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300',
  path_c: 'border-amber-400/30 bg-amber-400/10 text-amber-300',
};

export const DISCOVERY_PILL_CLASS: Record<DiscoveryStatus, string> = {
  'Not Scheduled': 'border-white/15 bg-white/5 text-[#888888]',
  'Scheduled': 'border-amber-400/30 bg-amber-400/10 text-amber-300',
  'Completed': 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300',
  'No-Show': 'border-red-400/30 bg-red-400/10 text-red-300',
};

export const STAGE_PILL_CLASS: Record<ApplicantStage, string> = {
  Applied: 'border-sky-400/30 bg-sky-400/10 text-sky-300',
  'Call Scheduled': 'border-amber-400/30 bg-amber-400/10 text-amber-300',
  'Under Review': 'border-[#FF1493]/30 bg-[#FF1493]/10 text-[#FF1493]',
  Accepted: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300',
  Declined: 'border-red-400/30 bg-red-400/10 text-red-300',
};

export interface Applicant {
  id: string;
  name: string;
  handle: string;
  email: string;
  contact: string;
  whatsapp: string;
  notes: string;
  call_date: string;
  call_time: string;
  applied_date: string;
  path: OnboardingPath;
  discovery_status: DiscoveryStatus;
  stage: ApplicantStage;
  checklist: Record<string, boolean>;
  hardware: string[];
  toys: string[];
  wardrobe: string[];
  environments: string[];
  equipment_requests: string;
  activated: boolean;
  creator_created: boolean;
  created_at: string;
  updated_at: string;
}

export interface NewApplicantInput {
  name: string;
  handle: string;
  email: string;
  contact: string;
  notes?: string;
  creator_created?: boolean;
  path: OnboardingPath;
  discovery_status: DiscoveryStatus;
  stage: ApplicantStage;
}

export function checklistKeysFor(path: OnboardingPath): { key: string; label: string }[] {
  const base: { key: string; label: string }[] = [
    { key: 'preferred_username', label: 'Preferred Username' },
    { key: 'geo_blocking', label: 'Geo-Blocking Configured' },
  ];
  if (path === 'path_a' || path === 'path_c') {
    base.push({ key: 'id_verification', label: 'ID/Passport & Verification Selfie' });
  }
  if (path === 'path_b' || path === 'path_c') {
    base.push({ key: 'existing_handles', label: 'Existing Handles & Emails' });
  }
  base.push(
    { key: 'platform_photos', label: 'Platform Photos (10–15/platform)' },
    { key: 'platform_videos', label: 'Platform & NSFW Videos' },
    { key: 'of_scripts', label: 'Custom OnlyFans Scripts' },
    { key: 'initial_shift', label: 'Mandatory Initial Shift Booked' }
  );
  return base;
}

export function checklistProgress(applicant: Pick<Applicant, 'path' | 'checklist'>): number {
  const keys = checklistKeysFor(applicant.path);
  const done = keys.filter((k) => applicant.checklist[k.key]).length;
  return keys.length === 0 ? 0 : Math.round((done / keys.length) * 100);
}

function stringListValue(value: unknown): string[] {
  return Array.isArray(value) ? value.map((entry) => safeTrim(entry)).filter(Boolean) : [];
}

/* Null-safe read of one applicant row: every field defaults, legacy stages
   map onto the new pipeline, and WhatsApp falls back to the contact field. */
export function normalizeApplicant(row: Record<string, unknown>): Applicant | null {
  const id = safeTrim(row.id);
  if (!id) return null;
  const checklist =
    row.checklist && typeof row.checklist === 'object' && !Array.isArray(row.checklist)
      ? (row.checklist as Record<string, boolean>)
      : {};
  return {
    id,
    name: safeTrim(row.name),
    handle: safeTrim(row.handle),
    email: safeTrim(row.email),
    contact: safeTrim(row.contact),
    whatsapp: safeTrim(row.whatsapp) || safeTrim(row.contact),
    notes: safeTrim(row.notes),
    call_date: safeTrim(row.call_date),
    call_time: safeTrim(row.call_time),
    applied_date: safeTrim(row.applied_date) || safeTrim(row.created_at).slice(0, 10),
    path: ONBOARDING_PATHS.find((path) => path === row.path) ?? 'path_a',
    discovery_status:
      DISCOVERY_STATUSES.find((status) => status === row.discovery_status) ?? 'Not Scheduled',
    stage: normalizeStage(row.stage),
    checklist,
    hardware: stringListValue(row.hardware),
    toys: stringListValue(row.toys),
    wardrobe: stringListValue(row.wardrobe),
    environments: stringListValue(row.environments),
    equipment_requests: safeTrim(row.equipment_requests),
    activated: row.activated === true,
    creator_created: row.creator_created === true,
    created_at: safeTrim(row.created_at),
    updated_at: safeTrim(row.updated_at),
  };
}

export async function loadApplicants(): Promise<Applicant[]> {
  const { data, error } = await supabase
    .from('onboarding_applicants')
    .select('*')
    .order('created_at', { ascending: true });
  if (error || !data) return [];
  return (data as Record<string, unknown>[])
    .map((row) => normalizeApplicant(row))
    .filter((applicant): applicant is Applicant => applicant !== null);
}

export async function insertApplicant(input: NewApplicantInput): Promise<Applicant | null> {
  const { data, error } = await supabase.from('onboarding_applicants').insert(input).select().single();
  if (error || !data) return null;
  return data as Applicant;
}

export async function updateApplicant(
  id: string,
  patch: Partial<NewApplicantInput & Pick<Applicant, 'checklist' | 'hardware' | 'toys' | 'wardrobe' | 'environments' | 'equipment_requests' | 'activated' | 'creator_created' | 'notes' | 'call_date' | 'call_time'>>
): Promise<Applicant | null> {
  const { data, error } = await supabase
    .from('onboarding_applicants')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
  if (error || !data) return null;
  return data as Applicant;
}

export async function deleteApplicant(id: string): Promise<boolean> {
  const { error } = await supabase.from('onboarding_applicants').delete().eq('id', id);
  return !error;
}
