/* Global Privacy Mode — a lightweight React Context persisted in
   localStorage under minicookies_privacy_mode. 100% frontend/local-first:
   no Supabase, no network. Consumers read isPrivacyMode and call
   togglePrivacyMode; masking helpers live in @/utils/privacyMask. */

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

interface PrivacyModeContextValue {
  isPrivacyMode: boolean;
  togglePrivacyMode: () => void;
}

const PrivacyModeContext = createContext<PrivacyModeContextValue>({
  isPrivacyMode: false,
  togglePrivacyMode: () => undefined,
});

const STORAGE_KEY = 'minicookies_privacy_mode';

function readStored(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'on';
  } catch {
    return false;
  }
}

export function PrivacyModeProvider({ children }: { children: ReactNode }) {
  const [isPrivacyMode, setIsPrivacyMode] = useState<boolean>(readStored);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, isPrivacyMode ? 'on' : 'off');
    } catch {
      // storage unavailable — the toggle still works for this session
    }
  }, [isPrivacyMode]);

  const togglePrivacyMode = () => setIsPrivacyMode((prev) => !prev);

  return (
    <PrivacyModeContext.Provider value={{ isPrivacyMode, togglePrivacyMode }}>
      {children}
    </PrivacyModeContext.Provider>
  );
}

export function usePrivacyMode(): PrivacyModeContextValue {
  return useContext(PrivacyModeContext);
}
