import { describe, expect, it } from 'vitest';
import {
  contrastRatio,
  DEFAULT_BRAND_COLOR,
  deriveBrandTokens,
  isValidHex,
  normalizeHex,
} from './theme';

describe('theme WCAG color derivation', () => {
  it('validates and normalizes 3-digit and 6-digit hex codes', () => {
    expect(isValidHex('#1d4ed8')).toBe(true);
    expect(isValidHex('#abc')).toBe(true);
    expect(isValidHex('nope')).toBe(false);
    expect(normalizeHex('#AbC')).toBe('#aabbcc');
    expect(normalizeHex('invalid')).toBe(DEFAULT_BRAND_COLOR);
  });

  it('guarantees WCAG AA (>= 4.5:1) text and button contrast even for extreme colors', () => {
    const extremes = ['#ffff00', '#00e5ff', '#f59e0b', '#000000', '#ffffff', '#1d4ed8', '#be123c'];
    for (const hex of extremes) {
      for (const mode of ['light', 'dark'] as const) {
        const tokens = deriveBrandTokens(hex, mode, 'brand');
        const surface = mode === 'dark' ? '#11182d' : '#ffffff';
        expect(contrastRatio(tokens.inkDeep, surface)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(tokens.inkDeep, tokens.inkWash)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(tokens.onBrand, tokens.ink)).toBeGreaterThanOrEqual(4.5);
        expect(tokens.contrastOnSurface).toBeGreaterThanOrEqual(4.5);
        expect(tokens.contrastOnBrand).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('switches sidebar tokens cleanly between brand, dark, and light tones', () => {
    const brand = deriveBrandTokens('#0f766e', 'light', 'brand');
    const dark = deriveBrandTokens('#0f766e', 'light', 'dark');
    const light = deriveBrandTokens('#0f766e', 'light', 'light');
    expect(light.nav1).toBe('#ffffff');
    expect(contrastRatio(light.navText, light.nav1)).toBeGreaterThanOrEqual(7);
    expect(brand.nav1).not.toBe(dark.nav1);
    expect(contrastRatio(brand.navText, brand.nav1)).toBeGreaterThanOrEqual(7);
  });
});
