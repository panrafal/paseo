import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useSessionStore, type ProjectDescriptor } from "@/stores/session-store";
import { deriveIdentityColorName, identityColor } from "@/styles/identity-colors";
import { entityRefs } from "../client-state/refs";
import { ProjectIcon } from "./project-icon";

const HOST = "host-project-icon";

function project(projectId: string, projectKey: string, name: string): ProjectDescriptor {
  return {
    projectId,
    projectKey,
    projectDisplayName: name,
    projectCustomName: null,
    projectRootPath: `/repos/${projectId}`,
    projectKind: "git",
  };
}

function rgb(hex: string): string {
  const [red, green, blue] = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16));
  return `rgb(${red}, ${green}, ${blue})`;
}

function backgroundOf(initial: string): string {
  const square = screen.getByText(initial).parentElement;
  if (!square) throw new Error(`No square around ${initial}`);
  return getComputedStyle(square).backgroundColor;
}

beforeEach(() => {
  const store = useSessionStore.getState();
  store.initializeSession(HOST, null);
  store.setProjects(HOST, [
    project("app", "remote:github.com/acme/app", "acme/app"),
    project("lib-one", "remote:github.com/acme/lib", "acme/lib"),
    project("lib-two", "remote:github.com/acme/lib", "acme/zlib"),
  ]);
});

afterEach(() => {
  cleanup();
  useSessionStore.getState().clearSession(HOST);
});

describe("ProjectIcon", () => {
  it("draws the sidebar's lettered square in the sidebar's color", () => {
    render(
      <>
        <ProjectIcon project={entityRefs.project(HOST, "app")} />
        <ProjectIcon project={entityRefs.project(HOST, "lib-two")} size={24} />
      </>,
    );

    // A project key unique on its host colors the square; a key two clones share does not.
    expect(backgroundOf("A")).toBe(
      rgb(identityColor(deriveIdentityColorName("remote:github.com/acme/app"))),
    );
    expect(backgroundOf("Z")).toBe(
      rgb(identityColor(deriveIdentityColorName(JSON.stringify([HOST, "lib-two"])))),
    );
    const large = screen.getByText("Z").parentElement;
    expect(large?.getBoundingClientRect().width).toBe(24);
  });

  it("renders nothing for a project the app does not know", () => {
    const { container } = render(<ProjectIcon project={entityRefs.project(HOST, "missing")} />);

    expect(container.innerHTML).toBe("");
  });
});
