"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from "react";
import { THEME_KEY, parseTheme, resolveTheme, type ThemeChoice } from "@/lib/theme";

interface ThemeValue {
  theme: ThemeChoice;
  resolvedTheme: "light" | "dark";
  setTheme: (t: ThemeChoice) => void;
}

const ThemeContext = createContext<ThemeValue>({
  theme: "system",
  resolvedTheme: "light",
  setTheme: () => {},
});

const DARK_QUERY = "(prefers-color-scheme: dark)";
const CHANGED = "theme-changed";

function subscribe(onChange: () => void) {
  const media = window.matchMedia(DARK_QUERY);
  media.addEventListener("change", onChange);
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGED, onChange);
  return () => {
    media.removeEventListener("change", onChange);
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGED, onChange);
  };
}

function savedChoice(): ThemeChoice {
  try {
    return parseTheme(localStorage.getItem(THEME_KEY));
  } catch {
    return "system";
  }
}

/**
 * Light/dark/system theme. The class on <html> is set before first paint by the script in the server layout
 * (`THEME_SCRIPT`); this keeps it in step when the person changes the choice or the system setting.
 * The saved choice and the system setting are read as external stores, so the server render and the first client
 * render agree ("system", light) and no state is set inside an effect.
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const theme = useSyncExternalStore(subscribe, savedChoice, () => "system" as ThemeChoice);
  const systemDark = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(DARK_QUERY).matches,
    () => false
  );
  const resolvedTheme = resolveTheme(theme, systemDark);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", resolvedTheme === "dark");
  }, [resolvedTheme]);

  const setTheme = useCallback((t: ThemeChoice) => {
    try {
      localStorage.setItem(THEME_KEY, t);
    } catch {
      // not saved: the choice is lost on reload, but nothing breaks
    }
    window.dispatchEvent(new Event(CHANGED));
  }, []);

  const value = useMemo(
    () => ({ theme, resolvedTheme, setTheme }),
    [theme, resolvedTheme, setTheme]
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
