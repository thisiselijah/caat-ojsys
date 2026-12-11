/**
 * Light, dark or the device's setting. The choice lives in localStorage (a cookie
 * would make every page read it on the server); the `dark` class on <html> is what
 * the styles follow (globals.css: the `dark:` variant and the colour variables).
 */
export type Theme = "system" | "light" | "dark";

export const THEME_KEY = "theme";

/**
 * Runs in <head> before the page is painted, so a dark page never flashes white.
 * Also keeps following the device while on 「系統」, and other tabs' changes.
 * `window.__setTheme` is how the toggle changes it, so the rule is written once.
 */
export const themeScript = `(() => {
  const root = document.documentElement;
  const media = matchMedia("(prefers-color-scheme: dark)");
  const read = () => { try { return localStorage.getItem(${JSON.stringify(THEME_KEY)}); } catch { return null; } };
  const apply = () => {
    const t = read();
    const theme = t === "light" || t === "dark" ? t : "system";
    root.classList.toggle("dark", theme === "dark" || (theme === "system" && media.matches));
    root.dataset.theme = theme;
  };
  window.__setTheme = (theme) => {
    try {
      if (theme === "system") localStorage.removeItem(${JSON.stringify(THEME_KEY)});
      else localStorage.setItem(${JSON.stringify(THEME_KEY)}, theme);
    } catch {}
    apply();
  };
  apply();
  media.addEventListener("change", apply);
  addEventListener("storage", (e) => { if (e.key === ${JSON.stringify(THEME_KEY)} || e.key === null) apply(); });
})();`;
