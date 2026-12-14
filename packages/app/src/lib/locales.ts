import { t, type TranslationKey } from "@vcad/core";
import { supportedLocales, type SupportedLocale } from "@/stores/locale-store";

/** Display names for each supported locale, with Simplified Chinese labeled explicitly. */
export const LOCALE_LABELS: Record<string, string> = {
  zh: "简体中文",
  en: "English",
  "zh-tw": "繁體中文",
  ja: "日本語",
  ko: "한국어",
  de: "Deutsch",
  fr: "Français",
  es: "Español",
  it: "Italiano",
  pt: "Português",
  ru: "Русский",
  cs: "Čeština",
  nl: "Nederlands",
  pl: "Polski",
  tr: "Türkçe",
};

const PRIORITY_ORDER: string[] = ["zh", "en", "zh-tw"];

/** Returns supported locales with Simplified Chinese, English, and Traditional Chinese surfaced first. */
export function getOrderedLocales(): SupportedLocale[] {
  const all = supportedLocales();
  return [...all].sort((a, b) => {
    const ia = PRIORITY_ORDER.indexOf(a);
    const ib = PRIORITY_ORDER.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b);
  });
}

export function getLocaleLabel(locale: string): string {
  return LOCALE_LABELS[locale] ?? locale;
}

const EXAMPLE_KEYS: Record<string, TranslationKey> = {
  plate: "example.plate",
  bracket: "example.bracket",
  mascot: "example.mascot",
  container: "example.container",
  flange: "example.flange",
  ribbon: "example.ribbon",
  spring: "example.spring",
  vase: "example.vase",
  wineglass: "example.wineglass",
  "robot-arm": "example.robot-arm",
  "sheet-metal-bracket": "example.sheet-metal-bracket",
  "unitree-g1": "example.unitree-g1",
  "unitree-go2": "example.unitree-go2",
};

export function getExampleLabel(id: string, fallback: string): string {
  const key = EXAMPLE_KEYS[id];
  return key ? t(key) : fallback;
}

const MOLECULE_KEYS: Record<string, TranslationKey> = {
  buckyball: "molecule.buckyball",
  nanotube: "molecule.nanotube",
  diamond: "molecule.diamond",
  gold: "molecule.gold",
  salt: "molecule.salt",
  benzene: "molecule.benzene",
  water: "molecule.water",
};

export function getMoleculeLabel(id: string, fallback: string): string {
  const key = MOLECULE_KEYS[id];
  return key ? t(key) : fallback;
}

const SKETCH_STATUS_KEYS: Record<string, TranslationKey> = {
  under: "sketch.status.under",
  solved: "sketch.status.solved",
  over: "sketch.status.over",
  error: "sketch.status.error",
  pending: "sketch.status.pending",
};

export function getSketchStatusLabel(status: string): string {
  const key = SKETCH_STATUS_KEYS[status];
  return key ? t(key) : status;
}

const SKETCH_OP_KEYS: Record<string, TranslationKey> = {
  extrude: "sketch.op.extrude",
  revolve: "sketch.op.revolve",
  sweep: "sketch.op.sweep",
  loft: "sketch.op.loft",
};

export function getSketchOpLabel(kind: string): string {
  const key = SKETCH_OP_KEYS[kind];
  return key ? t(key) : kind;
}
