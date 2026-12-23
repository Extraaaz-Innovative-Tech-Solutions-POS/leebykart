"use client";

import { createContext, useCallback, useContext, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export const KART_THEMES = ["saffron", "indigo", "rani"] as const;
export type KartTheme = (typeof KART_THEMES)[number];

const STORAGE_KEY = "kart-theme";
const listeners = new Set<() => void>();

function readTheme(): KartTheme {
  const stored = window.localStorage.getItem(STORAGE_KEY);
  return KART_THEMES.includes(stored as KartTheme) ? (stored as KartTheme) : "saffron";
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

const KartThemeContext = createContext<{ theme: KartTheme; setTheme: (theme: KartTheme) => void }>({
  theme: "saffron",
  setTheme: () => {},
});

export function useKartTheme() {
  return useContext(KartThemeContext);
}

/** The seller app's surface: Kart tokens, the chosen accent direction, and the app's base type. */
export function KartRoot({ children, className }: { children: ReactNode; className?: string }) {
  const theme = useSyncExternalStore(subscribe, readTheme, () => "saffron" as KartTheme);
  const setTheme = useCallback((next: KartTheme) => {
    window.localStorage.setItem(STORAGE_KEY, next);
    listeners.forEach((listener) => listener());
  }, []);
  const value = useMemo(() => ({ theme, setTheme }), [theme, setTheme]);

  return (
    <KartThemeContext.Provider value={value}>
      <div data-kart-theme={theme} className={cn("kart min-h-dvh font-sans antialiased", className)}>
        {children}
      </div>
    </KartThemeContext.Provider>
  );
}
