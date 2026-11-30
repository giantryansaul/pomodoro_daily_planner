import { useCallback, useEffect, useState } from "react";
import { readJson, StorageKeys, writeJson } from "./storage/local";

/** Themes change colour only; the tokens for each live in `index.css`. */
export const THEMES = [
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
  { id: "paper", label: "Paper" },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];

export function isThemeId(value: unknown): value is ThemeId {
  return THEMES.some((theme) => theme.id === value);
}

/** A saved choice wins; otherwise follow the system light/dark setting. */
export function resolveInitialTheme(stored: unknown, systemPrefersDark: boolean): ThemeId {
  if (isThemeId(stored)) return stored;
  return systemPrefersDark ? "dark" : "light";
}

function systemPrefersDark(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches === true;
}

export function useTheme(): { theme: ThemeId; setTheme: (theme: ThemeId) => void } {
  const [theme, setThemeState] = useState<ThemeId>(() =>
    resolveInitialTheme(readJson<unknown>(StorageKeys.theme), systemPrefersDark()),
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const setTheme = useCallback((next: ThemeId) => {
    writeJson(StorageKeys.theme, next);
    setThemeState(next);
  }, []);

  return { theme, setTheme };
}
