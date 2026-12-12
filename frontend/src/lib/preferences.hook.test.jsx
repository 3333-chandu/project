import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { DEFAULT_PREFS, usePreferences } from "./preferences.js";

it("reset restores display settings but keeps voice and speed", () => {
  const { result } = renderHook(() => usePreferences());
  act(() => result.current[1]({ theme: "dark", fontSize: 24, rate: 1.5, voiceURI: "aria" }));
  act(() => result.current[2]());
  expect(result.current[0]).toMatchObject({
    theme: DEFAULT_PREFS.theme,
    fontSize: DEFAULT_PREFS.fontSize,
    rate: 1.5,
    voiceURI: "aria",
  });
});
