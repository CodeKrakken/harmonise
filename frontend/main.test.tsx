import { beforeEach, describe, expect, it, vi } from "vitest";

const { createRootMock, renderMock } = vi.hoisted(() => ({
  createRootMock: vi.fn(),
  renderMock: vi.fn(),
}));

vi.mock("react-dom/client", () => ({
  createRoot: createRootMock,
}));

describe("application entry point", () => {
  beforeEach(() => {
    vi.resetModules();
    createRootMock.mockReturnValue({ render: renderMock });
    renderMock.mockClear();
  });

  it("mounts the app into the root element", async () => {
    document.body.innerHTML = '<div id="root"></div>';
    const rootElement = document.getElementById("root");

    await import("./main");

    expect(createRootMock).toHaveBeenCalledWith(rootElement);
    expect(renderMock).toHaveBeenCalledOnce();
  }, 10_000);

  it("throws when the root element is missing", async () => {
    document.body.innerHTML = "";

    await expect(import("./main")).rejects.toThrow(
      "App root element is missing.",
    );
  });
});
