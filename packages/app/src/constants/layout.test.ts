import { describe, expect, it } from "vitest";
import { isCompactViewportWidth } from "@/shell-layout/viewport-model";

describe("isCompactViewportWidth", () => {
  it("uses the viewport width outside VS Code", () => {
    expect(isCompactViewportWidth(390, false)).toBe(true);
    expect(isCompactViewportWidth(600, false)).toBe(false);
  });

  it("always uses wide layout inside VS Code", () => {
    expect(isCompactViewportWidth(390, true)).toBe(false);
    expect(isCompactViewportWidth(600, true)).toBe(false);
  });
});
