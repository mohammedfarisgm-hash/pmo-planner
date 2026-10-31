/**
 * Light/dark theme, pure parts. The choice is kept in localStorage under `theme` ("light" | "dark" | "system") and
 * applied as a `dark` class on <html>. `THEME_SCRIPT` runs before first paint, added with `next/script` (`beforeInteractive`) in the root
 * layout: a raw <script> in JSX, from a client or a server component, makes React 19 log a console error, which the
 * Next.js dev overlay shows as "1 Issue".
 */
export type ThemeChoice = "light" | "dark" | "system";
export const THEME_KEY = "theme";

export const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem("${THEME_KEY}");if(t!=="light"&&t!=="dark")t="system";var d=t==="dark"||(t==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches);var c=document.documentElement.classList;if(d)c.add("dark");else c.remove("dark");}catch(e){}})();`;

export function parseTheme(raw: string | null): ThemeChoice {
  return raw === "light" || raw === "dark" ? raw : "system";
}

/** What the page actually looks like for a choice. */
export function resolveTheme(choice: ThemeChoice, systemDark: boolean): "light" | "dark" {
  return choice === "system" ? (systemDark ? "dark" : "light") : choice;
}
