import type { SidebarTone } from '@/db/types';

export const DEFAULT_BRAND_COLOR = '#1d4ed8';

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export interface BrandTokens {
  source: string;
  ink: string;
  inkDeep: string;
  inkWash: string;
  onBrand: string;
  ring: string;
  nav1: string;
  nav2: string;
  navText: string;
  navDim: string;
  logo1: string;
  logo2: string;
  themeColor: string;
  contrastOnSurface: number;
  contrastOnBrand: number;
}

export function normalizeHex(input: string, fallback = DEFAULT_BRAND_COLOR): string {
  const raw = input.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(raw)) return `#${raw.toLowerCase()}`;
  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    return `#${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`.toLowerCase();
  }
  return fallback;
}

export function isValidHex(input: string): boolean {
  return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(input.trim());
}

export function hexToRgb(hex: string): Rgb {
  const n = normalizeHex(hex).slice(1);
  return {
    r: parseInt(n.slice(0, 2), 16),
    g: parseInt(n.slice(2, 4), 16),
    b: parseInt(n.slice(4, 6), 16),
  };
}

export function rgbToHex({ r, g, b }: Rgb): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`;
}

export function mixHex(aHex: string, bHex: string, weightB: number): string {
  const t = Math.max(0, Math.min(1, weightB));
  const a = hexToRgb(aHex);
  const b = hexToRgb(bHex);
  return rgbToHex({
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
  });
}

function channelLum(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** WCAG 2.1 relative luminance in [0, 1]. */
export function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  return 0.2126 * channelLum(r) + 0.7152 * channelLum(g) + 0.0722 * channelLum(b);
}

/** WCAG 2.1 contrast ratio in [1, 21]. */
export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

/** Mix `hex` toward `targetHex` via binary search until contrast against `bgHex` reaches `minRatio`. */
function ensureContrast(hex: string, bgHex: string, targetHex: string, minRatio: number): string {
  if (contrastRatio(hex, bgHex) >= minRatio) return normalizeHex(hex);
  let lo = 0;
  let hi = 1;
  let best = normalizeHex(targetHex);
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2;
    const candidate = mixHex(hex, targetHex, mid);
    if (contrastRatio(candidate, bgHex) >= minRatio) {
      best = candidate;
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return best;
}

function bestOnColor(bgHex: string): { hex: string; ratio: number } {
  const whiteRatio = contrastRatio('#ffffff', bgHex);
  const darkHex = '#0c1326';
  const darkRatio = contrastRatio(darkHex, bgHex);
  return whiteRatio >= darkRatio ? { hex: '#ffffff', ratio: whiteRatio } : { hex: darkHex, ratio: darkRatio };
}

export function deriveBrandTokens(
  brandHex: string | undefined,
  theme: 'light' | 'dark',
  sidebarTone: SidebarTone = 'brand',
): BrandTokens {
  const source = normalizeHex(brandHex || DEFAULT_BRAND_COLOR);
  const darkSlate = '#091022';

  let ink: string;
  let inkDeep: string;
  let inkWash: string;

  if (theme === 'dark') {
    const surface = '#11182d';
    // Brighten source enough for crisp AA legibility on dark surfaces
    ink = ensureContrast(mixHex(source, '#ffffff', 0.35), surface, '#ffffff', 4.6);
    inkDeep = ensureContrast(mixHex(ink, '#ffffff', 0.28), surface, '#ffffff', 6.5);
    inkWash = mixHex('#11182d', source, 0.24);
  } else {
    const surface = '#ffffff';
    // Non-text UI controls/borders need >= 3:1; text links need >= 4.5:1 against both white and wash
    ink = ensureContrast(source, surface, darkSlate, 3.1);
    inkWash = mixHex('#ffffff', source, 0.09);
    const textBase = ensureContrast(source, surface, darkSlate, 5.0);
    inkDeep = ensureContrast(textBase, inkWash, darkSlate, 4.6);
  }

  const onBrandPick = bestOnColor(ink);
  const { r, g, b } = hexToRgb(ink);
  const ring = `0 0 0 3px rgba(${r}, ${g}, ${b}, ${theme === 'dark' ? '0.26' : '0.2'})`;

  // Sidebar surface & text tokens
  let nav1: string;
  let nav2: string;
  let navText: string;
  let navDim: string;

  if (sidebarTone === 'light' && theme === 'light') {
    nav1 = '#ffffff';
    nav2 = '#f6f8fc';
    navText = '#1e293b';
    navDim = '#64748b';
  } else if (sidebarTone === 'dark') {
    nav1 = '#0f172a';
    nav2 = '#090e1c';
    navText = '#cbd5e1';
    navDim = '#8494ad';
  } else {
    // 'brand' deep atelier rail harmonized with the brand hue
    nav1 = mixHex('#0d1526', source, theme === 'dark' ? 0.22 : 0.34);
    nav2 = mixHex('#060b16', source, theme === 'dark' ? 0.14 : 0.22);
    navText = mixHex('#eef2ff', source, 0.1);
    navDim = mixHex('#94a3b8', source, 0.16);
  }

  const logo1 = mixHex(source, '#ffffff', 0.22);
  const logo2 = mixHex(source, '#091022', 0.22);
  const contrastSurface = contrastRatio(inkDeep, theme === 'dark' ? '#11182d' : '#ffffff');

  return {
    source,
    ink,
    inkDeep,
    inkWash,
    onBrand: onBrandPick.hex,
    ring,
    nav1,
    nav2,
    navText,
    navDim,
    logo1,
    logo2,
    themeColor: theme === 'dark' ? '#090e1d' : sidebarTone === 'light' ? '#ffffff' : nav1,
    contrastOnSurface: Number(contrastSurface.toFixed(2)),
    contrastOnBrand: Number(onBrandPick.ratio.toFixed(2)),
  };
}

export function applyBrandTheme(
  brandHex: string | undefined,
  theme: 'light' | 'dark',
  sidebarTone: SidebarTone = 'brand',
): BrandTokens {
  const tokens = deriveBrandTokens(brandHex, theme, sidebarTone);
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.dataset.sidebar = theme === 'dark' && sidebarTone === 'light' ? 'dark' : sidebarTone;
    const s = root.style;
    s.setProperty('--ink', tokens.ink);
    s.setProperty('--ink-deep', tokens.inkDeep);
    s.setProperty('--ink-wash', tokens.inkWash);
    s.setProperty('--c-brand', tokens.ink);
    s.setProperty('--c-brand-hover', mixHex(tokens.ink, theme === 'dark' ? '#ffffff' : '#091022', 0.14));
    s.setProperty('--c-brand-soft', tokens.inkWash);
    s.setProperty('--c-brand-text', tokens.inkDeep);
    s.setProperty('--c-on-brand', tokens.onBrand);
    s.setProperty('--c-info', tokens.ink);
    s.setProperty('--c-info-soft', tokens.inkWash);
    s.setProperty('--ring', tokens.ring);
    s.setProperty('--nav-1', tokens.nav1);
    s.setProperty('--nav-2', tokens.nav2);
    s.setProperty('--nav-text', tokens.navText);
    s.setProperty('--nav-dim', tokens.navDim);
    s.setProperty('--logo-1', tokens.logo1);
    s.setProperty('--logo-2', tokens.logo2);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', tokens.themeColor);
  }
  return tokens;
}
