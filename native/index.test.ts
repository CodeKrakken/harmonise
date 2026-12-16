import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ register: vi.fn() }));

vi.mock("expo", () => ({ registerRootComponent: mocks.register }));
vi.mock("./crypto", () => ({}));
vi.mock("./App", () => ({ default: () => null }));

describe("native application entry point", () => {
  it("registers the application component with Expo", async () => {
    const { default: App } = await import("./App");
    await import("./index");

    expect(mocks.register).toHaveBeenCalledOnce();
    expect(mocks.register).toHaveBeenCalledWith(App);
  });
});
