// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { isValidElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { HostIconGlyph } from "@/hosts/host-icon-glyph";
import { HostIcon } from "./host-icon";

/** The props `HostIconGlyph` hands its themed Lucide glyph. */
function glyphProps(props: Parameters<typeof HostIconGlyph>[0]): Record<string, unknown> {
  const glyph = HostIconGlyph(props);
  if (!isValidElement<Record<string, unknown>>(glyph)) throw new Error("No themed glyph");
  return glyph.props;
}

afterEach(cleanup);

describe("HostIcon", () => {
  it("leaves the glyph in the host's color unless a plugin passes one", () => {
    expect(glyphProps({ icon: "laptop", color: "teal", size: 20 })).not.toHaveProperty("color");
    expect(
      glyphProps({ icon: "laptop", color: "teal", size: 20, foreground: "#123456" }),
    ).toMatchObject({ color: "#123456", size: 20 });
  });

  it("renders nothing for an unknown host", () => {
    const { result } = renderHook(() => HostIcon({ hostId: "missing" }));

    expect(result.current).toBeNull();
  });
});
