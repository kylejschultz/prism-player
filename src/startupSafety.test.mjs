import { test } from "node:test";
import assert from "node:assert/strict";
import { finiteSettingNumber, preferenceStorage, defaultLowPerformanceMode, recoverySettings } from "./startupSafety.ts";

test("saved numbers reject malformed values and preserve valid zero and numeric strings", () => {
  for (const value of [undefined, null, "", "  ", "bad", {}, [], true, NaN, Infinity]) {
    assert.equal(finiteSettingNumber(value, 0.82, 0, 1), 0.82);
  }
  assert.equal(finiteSettingNumber(0, 0.82, 0, 1), 0);
  assert.equal(finiteSettingNumber("0.4", 0.82, 0, 1), 0.4);
  assert.equal(finiteSettingNumber(-10, 0.82, 0, 1), 0);
  assert.equal(finiteSettingNumber(10, 0.82, 0, 1), 1);
});

test("denied storage and exhausted quota do not interrupt startup or preference changes", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  try {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw new Error("denied"); } });
    assert.equal(preferenceStorage.getItem("test"), null);
    assert.doesNotThrow(() => preferenceStorage.setItem("test", "value"));
    assert.doesNotThrow(() => preferenceStorage.removeItem("test"));
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
      getItem: () => "saved",
      setItem() { throw new Error("quota exceeded"); },
      removeItem() { throw new Error("denied"); },
    } });
    assert.equal(preferenceStorage.getItem("test"), "saved");
    assert.doesNotThrow(() => preferenceStorage.setItem("test", "value"));
    assert.doesNotThrow(() => preferenceStorage.removeItem("test"));
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
    else delete globalThis.localStorage;
  }
});

test("non-native environments keep the normal appearance default", () => {
  assert.equal(defaultLowPerformanceMode(), false);
});

test("recovery keeps radio stations and privacy choices while repairing playback and effects", () => {
  const saved = { analyticsEnabled: false, radioStationUrls: ["https://radio.fixture.invalid"], lastVolume: "bad", lowPerformanceMode: false };
  assert.deepEqual(recoverySettings(JSON.stringify(saved)), { ...saved, lastVolume: 0.82, trackTransitionSeconds: 0, lowPerformanceMode: true });
  for (const raw of [null, "broken", "null", "[]", "42"]) {
    assert.deepEqual(recoverySettings(raw), { lastVolume: 0.82, trackTransitionSeconds: 0, lowPerformanceMode: true });
  }
});

test("native Windows defaults to reduced effects; macOS and browser previews do not", () => {
  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  try {
    Object.defineProperty(globalThis, "window", { configurable: true, value: { __TAURI_INTERNALS__: {} } });
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { platform: "Win32" } });
    assert.equal(defaultLowPerformanceMode(), true);
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { platform: "MacIntel" } });
    assert.equal(defaultLowPerformanceMode(), false);
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { platform: "Win32" } });
    Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
    assert.equal(defaultLowPerformanceMode(), false);
  } finally {
    if (windowDescriptor) Object.defineProperty(globalThis, "window", windowDescriptor);
    else delete globalThis.window;
    if (navigatorDescriptor) Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
    else delete globalThis.navigator;
  }
});
