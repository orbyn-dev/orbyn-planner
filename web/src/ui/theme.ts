export const THEMES = ["light", "dark", "dim"] as const;
export type Theme = (typeof THEMES)[number];
/** What the person picked: a theme, or whatever the system prefers. */
export type ThemeChoice = Theme | "system";
export const CHOICES: readonly ThemeChoice[] = ["system", ...THEMES];
export const THEME_KEY = "orbyn-planner.theme";
/** Which dark theme System and Dark use: Dark or Dim (Settings › Planning › Dark theme). */
export const DARK_KEY = "orbyn-planner.dark-theme";
export type DarkTheme = "dark" | "dim";

export function isChoice(value: unknown): value is ThemeChoice {
  return typeof value === "string" && (CHOICES as readonly string[]).includes(value);
}

export function readStoredChoice(): ThemeChoice {
  try {
    const value = localStorage.getItem(THEME_KEY);
    return isChoice(value) ? value : "system";
  } catch {
    return "system";
  }
}

/** The choice of this visit, kept only when storage refused it. */
let unsaved: ThemeChoice | null = null;
let unsavedDark: DarkTheme | null = null;
const listeners = new Set<() => void>();
const notify = () => { listeners.forEach((listener) => listener()); };

/** The theme can be picked in two places (Settings and the profile menu), so each follows the other. */
export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const currentChoice = (): ThemeChoice => unsaved ?? readStoredChoice();

function storeChoice(choice: ThemeChoice): void {
  try {
    localStorage.setItem(THEME_KEY, choice);
    unsaved = null;
  } catch {
    // Storage can be blocked; the choice then lasts for this visit only.
    unsaved = choice;
  }
}

const DARK_QUERY = "(prefers-color-scheme: dark)";

export function systemTheme(): Theme {
  const dark = typeof window.matchMedia === "function" && window.matchMedia(DARK_QUERY).matches;
  return dark ? "dark" : "light";
}

function explicitDarkTheme(): DarkTheme | null {
  if (unsavedDark) return unsavedDark;
  try {
    const value = localStorage.getItem(DARK_KEY);
    return value === "dark" || value === "dim" ? value : null;
  } catch {
    return null;
  }
}

/** A Dim choice made before the dark-variant setting existed also counts as Dim. */
export function readDarkTheme(): DarkTheme {
  return explicitDarkTheme() ?? (currentChoice() === "dim" ? "dim" : "dark");
}

export function setDarkTheme(theme: DarkTheme): void {
  try {
    localStorage.setItem(DARK_KEY, theme);
    unsavedDark = null;
  } catch {
    unsavedDark = theme;
  }
  notify();
}

export function resolveTheme(choice: ThemeChoice): Theme {
  if (choice !== "system") return choice;
  return systemTheme() === "dark" ? readDarkTheme() : "light";
}

export function applyChoice(choice: ThemeChoice): void {
  document.documentElement.dataset.theme = resolveTheme(choice);
}

export function chooseTheme(choice: ThemeChoice): void {
  // Preserve the only record of a legacy Dim preference before replacing the active choice.
  if ((choice === "light" || choice === "system") && currentChoice() === "dim" && !explicitDarkTheme()) {
    setDarkTheme("dim");
  }
  storeChoice(choice);
  applyChoice(choice);
  notify();
}

/** Follows the system while the choice is "system". Returns a function that stops. */
export function watchSystemTheme(): () => void {
  if (typeof window.matchMedia !== "function") return () => undefined;
  const query = window.matchMedia(DARK_QUERY);
  const onChange = () => {
    if (currentChoice() === "system") applyChoice("system");
  };
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
