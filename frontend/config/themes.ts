export const THEMES = [
  {
    id: "michelin-blue",
    name: "MICHELIN BLUE",
    description: "Corporate Blue Premium · azul institucional e amarelo Michelin.",
    preview: { background: "#F1F4F9", header: "#27509B", card: "#FFFFFF", accent: "#FCE500" },
  },
  {
    id: "michelin-white",
    name: "MICHELIN WHITE",
    description: "Executive Minimal · superfícies brancas e leitura limpa.",
    preview: { background: "#F8FAFC", header: "#FFFFFF", card: "#FFFFFF", accent: "#27509B" },
  },
  {
    id: "michelin-purple",
    name: "MICHELIN PURPLE",
    description: "Executive Purple Dark · roxo profundo e amarelo de sinalização.",
    preview: { background: "#17111F", header: "#241630", card: "#2E203B", accent: "#FCE500" },
  },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];

export const DEFAULT_THEME: ThemeId = "michelin-blue";
export const THEME_STORAGE_KEY = "psm-theme";
export const REDUCED_MOTION_STORAGE_KEY = "psm-reduced-motion";

export const isThemeId = (value: unknown): value is ThemeId =>
  THEMES.some((theme) => theme.id === value);

// Executado antes da hidratação (em _document) para evitar flash do tema errado.
export const THEME_BOOT_SCRIPT = `(function(){try{var d=document.documentElement;var t=localStorage.getItem("${THEME_STORAGE_KEY}");var ok=${JSON.stringify(THEMES.map((theme) => theme.id))};d.dataset.theme=ok.indexOf(t)>=0?t:"${DEFAULT_THEME}";if(localStorage.getItem("${REDUCED_MOTION_STORAGE_KEY}")==="true"){d.dataset.reducedMotion="true";}}catch(e){document.documentElement.dataset.theme="${DEFAULT_THEME}";}})();`;
