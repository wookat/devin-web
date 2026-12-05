import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import LanguageDetector from "i18next-browser-languagedetector";

type LocaleCode = "en" | "zh";

function detectInitialLocale(): LocaleCode {
  try {
    const stored = localStorage.getItem("dw-lang");
    if (stored && stored.toLowerCase().startsWith("zh")) return "zh";
    if (stored && stored.toLowerCase().startsWith("en")) return "en";
  } catch { /* private mode */ }
  const nav = typeof navigator !== "undefined" ? (navigator.language || "") : "";
  return nav.toLowerCase().startsWith("zh") ? "zh" : "en";
}

const loadedLocales = new Set<LocaleCode>();

async function loadLocaleBundle(lng: string): Promise<Record<string, unknown>> {
  const code: LocaleCode = lng.toLowerCase().startsWith("zh") ? "zh" : "en";
  const mod = code === "zh" ? await import("./locales/zh.json") : await import("./locales/en.json");
  return mod.default as Record<string, unknown>;
}

export async function ensureLocale(lng: string): Promise<LocaleCode> {
  const code: LocaleCode = lng.toLowerCase().startsWith("zh") ? "zh" : "en";
  if (loadedLocales.has(code)) return code;
  const bundle = await loadLocaleBundle(code);
  if (i18n.isInitialized) {
    i18n.addResourceBundle(code, "translation", bundle, true, true);
  }
  loadedLocales.add(code);
  return code;
}

const initialLng = detectInitialLocale();

export const i18nReady: Promise<void> = (async () => {
  const initialBundle = await loadLocaleBundle(initialLng);
  loadedLocales.add(initialLng);
  await i18n
    .use(LanguageDetector)
    .use(initReactI18next)
    .init({
      lng: initialLng,
      resources: { [initialLng]: { translation: initialBundle } },
      fallbackLng: initialLng,
      supportedLngs: ["en", "zh"],
      detection: { order: ["localStorage", "navigator"], caches: ["localStorage"], lookupLocalStorage: "dw-lang" },
      interpolation: { escapeValue: false },
      returnNull: false,
    });
  applyTitle(i18n.language || initialLng);
})();

const origChangeLanguage = i18n.changeLanguage.bind(i18n);
i18n.changeLanguage = (async (lng?: string, callback?: Parameters<typeof origChangeLanguage>[1]) => {
  if (lng) {
    const code = await ensureLocale(lng);
    try { localStorage.setItem("dw-lang", code); } catch { /* ignore */ }
    return origChangeLanguage(code, callback);
  }
  return origChangeLanguage(lng, callback);
}) as typeof i18n.changeLanguage;

const TITLES: Record<string, string> = { zh: "Devin 工作台 · 本地", en: "Devin Web · Local" };
function applyTitle(lng: string) {
  if (typeof document !== "undefined") {
    document.title = TITLES[lng.startsWith("zh") ? "zh" : "en"] ?? TITLES.en;
  }
}
i18n.on("languageChanged", applyTitle);

export default i18n;
