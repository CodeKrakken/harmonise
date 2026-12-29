import React, { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { EmptyGigTumbleweed } from "./EmptyGigTumbleweed";

const mocks = vi.hoisted(() => ({
  getReduceMotion: vi.fn<() => Promise<boolean>>(),
  addListener: vi.fn(),
  removeListener: vi.fn(),
  listener: undefined as ((enabled: boolean) => void) | undefined,
  start: vi.fn(),
  stop: vi.fn(),
  delay: vi.fn(() => ({})),
  timing: vi.fn((_value: unknown, _config: object) => ({})),
  sequence: vi.fn((_animations: object[]) => ({})),
  loop: vi.fn((_animation: object) => ({ start: mocks.start, stop: mocks.stop })),
}));

vi.mock("react-native", () => ({
  AccessibilityInfo: {
    isReduceMotionEnabled: mocks.getReduceMotion,
    addEventListener: mocks.addListener,
  },
  Animated: {
    Image: "AnimatedImage",
    Value: class {
      interpolate(config: object) { return config; }
      setValue() {}
    },
    delay: mocks.delay,
    timing: mocks.timing,
    sequence: mocks.sequence,
    loop: mocks.loop,
  },
  Easing: { linear: "linear" },
  StyleSheet: { create: (styles: object) => styles },
  View: "View",
}));

let renderer: ReactTestRenderer | undefined;
beforeAll(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); });
beforeEach(() => {
  vi.resetAllMocks();
  mocks.listener = undefined;
  mocks.getReduceMotion.mockResolvedValue(false);
  mocks.addListener.mockImplementation((_event, listener: (enabled: boolean) => void) => {
    mocks.listener = listener;
    return { remove: mocks.removeListener };
  });
});
afterEach(async () => {
  if (renderer) await act(async () => { renderer?.unmount(); });
  renderer = undefined;
});

async function layout() {
  await act(async () => {
    renderer?.root.findByProps({ testID: "empty-gig-state" }).props.onLayout({ nativeEvent: { layout: { width: 300 } } });
  });
}

describe("empty gig tumbleweed", () => {
  it("rolls across the available width repeatedly and stops when inactive", async () => {
    await act(async () => { renderer = create(<EmptyGigTumbleweed active />); });
    await layout();
    expect(mocks.delay).toHaveBeenCalledWith(2500);
    expect(mocks.timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      toValue: 1, useNativeDriver: true, isInteraction: false,
    }));
    expect(mocks.loop).toHaveBeenCalledOnce();
    expect(mocks.start).toHaveBeenCalledOnce();
    const transforms = renderer?.root.findByType("AnimatedImage").props.style[1].transform;
    expect(transforms[0].translateX.outputRange).toEqual([-72, 300]);
    expect(parseFloat(transforms[1].rotate.outputRange[1])).toBeGreaterThan(360);
    await act(async () => { renderer?.update(<EmptyGigTumbleweed active={false} />); });
    expect(mocks.stop).toHaveBeenCalledOnce();
    expect(mocks.removeListener).not.toHaveBeenCalled();
    await act(async () => { renderer?.unmount(); });
    renderer = undefined;
    expect(mocks.removeListener).toHaveBeenCalledOnce();
  });

  it("shows a still tumbleweed for reduced motion and responds to setting changes", async () => {
    mocks.getReduceMotion.mockResolvedValue(true);
    await act(async () => { renderer = create(<EmptyGigTumbleweed active />); });
    await layout();
    expect(mocks.start).not.toHaveBeenCalled();
    expect(renderer?.root.findByType("AnimatedImage").props.style[1].transform).toEqual([
      { translateX: 114 }, { rotate: "0deg" },
    ]);
    await act(async () => { mocks.listener?.(false); });
    expect(mocks.start).toHaveBeenCalledOnce();
    await act(async () => { mocks.listener?.(true); });
    expect(mocks.stop).toHaveBeenCalledOnce();
  });

  it("does not override a newer motion setting with a delayed initial response", async () => {
    let resolve: ((enabled: boolean) => void) | undefined;
    mocks.getReduceMotion.mockReturnValue(new Promise((done) => { resolve = done; }));
    await act(async () => { renderer = create(<EmptyGigTumbleweed active />); });
    await layout();
    await act(async () => { mocks.listener?.(true); resolve?.(false); });
    expect(mocks.start).not.toHaveBeenCalled();
    expect(renderer?.root.findByType("AnimatedImage").props.style[1].transform[1]).toEqual({ rotate: "0deg" });
  });
});
