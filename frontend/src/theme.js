export const DEFAULT_THEME = "comfort";
export const THEME_OPTIONS = [
  { value: "comfort", label: "护眼" },
  { value: "dark", label: "深色" },
  { value: "light", label: "浅色" },
];

const PALETTES = {
  comfort: {
    bg: "#e5ebe5",
    surface: "#eef2ed",
    hover: "#d8e1d8",
    border: "#b8c5bb",
    text: "#2b3931",
    muted: "#526259",
    accent: "#356f65",
    "accent-soft": "#356f6514",
    green: "#236b55",
    red: "#a64545",
    "chart-grid": "#d6dfd6",
    "chart-blue": "#416d9a",
    "chart-gold": "#977120",
    "chart-violet": "#7a6593",
    "chart-neutral": "#6f7e72",
  },
  dark: {
    bg: "#13161b",
    surface: "#181c23",
    hover: "#242a34",
    border: "#2a2e37",
    text: "#d9dee7",
    muted: "#8c96a5",
    accent: "#598aff",
    "accent-soft": "#598aff19",
    green: "#26a69a",
    red: "#ef5350",
    "chart-grid": "#1e222a",
    "chart-blue": "#598aff",
    "chart-gold": "#f5d76e",
    "chart-violet": "#c491f9",
    "chart-neutral": "#808080",
  },
  light: {
    bg: "#ffffff",
    surface: "#f8f9fb",
    hover: "#edf0f5",
    border: "#e3e5e9",
    text: "#242832",
    muted: "#626c79",
    accent: "#2962ff",
    "accent-soft": "#2962ff10",
    green: "#207d68",
    red: "#c34242",
    "chart-grid": "#edf0f5",
    "chart-blue": "#2962ff",
    "chart-gold": "#977120",
    "chart-violet": "#8063a5",
    "chart-neutral": "#808080",
  },
};

const resolveTheme = (value) =>
  THEME_OPTIONS.some((option) => option.value === value)
    ? value
    : DEFAULT_THEME;

export function themePalette(value) {
  return PALETTES[resolveTheme(value)];
}

export function readTheme(storage) {
  try {
    return resolveTheme(
      (storage ?? globalThis.localStorage)?.getItem("assetwise.theme"),
    );
  } catch {
    return DEFAULT_THEME;
  }
}

export function applyTheme(
  value,
  root = globalThis.document?.documentElement,
  storage,
) {
  const theme = resolveTheme(value);
  if (root) {
    root.setAttribute("data-theme", theme);
    root.style.colorScheme = theme === "dark" ? "dark" : "light";
    for (const [token, color] of Object.entries(themePalette(theme))) {
      root.style.setProperty(`--${token}`, color);
    }
  }
  try {
    (storage ?? globalThis.localStorage)?.setItem("assetwise.theme", theme);
  } catch {}
  return theme;
}
