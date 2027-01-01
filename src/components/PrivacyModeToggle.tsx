import { Eye, EyeOff } from 'lucide-react';
import { usePrivacyMode } from '@/components/PrivacyModeProvider';

export default function PrivacyModeToggle() {
  const { isPrivacyMode, togglePrivacyMode } = usePrivacyMode();

  const pillClass = isPrivacyMode
    ? 'border-[#FF1493]/60 bg-[#FF1493]/15 text-[#FF1493]'
    : 'border-white/10 bg-black/40 text-[#888888] hover:border-white/20 hover:text-white';
  const knobClass = isPrivacyMode
    ? 'translate-x-4 bg-[#FF1493]'
    : 'translate-x-0 bg-[#666666]';

  return (
    <button
      onClick={togglePrivacyMode}
      role="switch"
      aria-checked={isPrivacyMode}
      aria-label="Toggle Privacy Mode"
      title={isPrivacyMode ? 'Privacy Mode is on' : 'Privacy Mode is off'}
      className={
        'flex shrink-0 items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ' +
        pillClass
      }
    >
      {isPrivacyMode ? <EyeOff size={14} /> : <Eye size={14} />}
      <span className="hidden md:inline">Privacy Mode</span>
      <span className="relative inline-flex h-3.5 w-7 items-center rounded-full border border-white/10 bg-black/60">
        <span
          className={
            'inline-block h-2.5 w-2.5 rounded-full transition-transform duration-200 ' + knobClass
          }
        />
      </span>
    </button>
  );
}
