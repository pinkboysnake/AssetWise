import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyTheme,
  DEFAULT_THEME,
  readTheme,
  THEME_OPTIONS,
  themePalette,
} from "../src/theme.js";

function luminance(hex) {
  const channels = hex
    .slice(1)
    .match(/../g)
    .map((value) => {
      const channel = parseInt(value, 16) / 255;
      return channel <= 0.04045
        ? channel / 12.92
        : ((channel + 0.055) / 1.055) ** 2.4;
    });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}
const contrast = (first, second) =>
  (Math.max(luminance(first), luminance(second)) + 0.05) /
  (Math.min(luminance(first), luminance(second)) + 0.05);

test("defaults to comfort and restores each saved theme safely", () => {
  assert.equal(DEFAULT_THEME, "comfort");
  for (const option of THEME_OPTIONS) {
    assert.equal(readTheme({ getItem: () => option.value }), option.value);
  }
  for (const value of [null, "invalid", "constructor"]) {
    assert.equal(readTheme({ getItem: () => value }), "comfort");
  }
  assert.equal(
    readTheme({
      getItem() {
        throw new Error("storage disabled");
      },
    }),
    "comfort",
  );
});

test("updates all root tokens, browser color scheme and saved preference", () => {
  const tokens = new Map();
  const attributes = new Map();
  const saved = new Map();
  const root = {
    setAttribute: (key, value) => attributes.set(key, value),
    style: { setProperty: (key, value) => tokens.set(key, value) },
  };
  const storage = { setItem: (key, value) => saved.set(key, value) };
  for (const option of THEME_OPTIONS) {
    assert.equal(applyTheme(option.value, root, storage), option.value);
    assert.equal(attributes.get("data-theme"), option.value);
    assert.equal(saved.get("assetwise.theme"), option.value);
    assert.equal(
      root.style.colorScheme,
      option.value === "dark" ? "dark" : "light",
    );
    for (const [token, value] of Object.entries(themePalette(option.value)))
      assert.equal(tokens.get(`--${token}`), value);
  }
});

test("theme application still works when preference storage is blocked", () => {
  assert.equal(
    applyTheme("invalid", undefined, {
      setItem() {
        throw new Error("storage disabled");
      },
    }),
    "comfort",
  );
});

test("all themes keep normal text and market status colors legible", () => {
  for (const option of THEME_OPTIONS) {
    const palette = themePalette(option.value);
    for (const background of [palette.bg, palette.surface]) {
      assert.ok(
        contrast(palette.text, background) >= 7,
        `${option.value} body contrast`,
      );
      for (const token of ["muted", "accent", "green", "red"]) {
        assert.ok(
          contrast(palette[token], background) >= 4.5,
          `${option.value} ${token} contrast`,
        );
      }
    }
  }
});

test("comfort background is less luminous than white and charts share its background", () => {
  const comfort = themePalette("comfort");
  assert.ok(luminance(comfort.bg) < luminance(themePalette("light").bg) * 0.85);
  assert.ok(luminance(comfort.bg) > luminance(themePalette("dark").bg));
  assert.notEqual(comfort["chart-grid"], comfort.bg);
  assert.equal(themePalette("invalid"), comfort);
});
