import React, { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { Button, colors } from "./theme";

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  StyleSheet: { create: (styles: object) => styles },
}));

let renderer: ReactTestRenderer | undefined;

beforeAll(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); });
afterEach(async () => {
  if (renderer) await act(async () => { renderer?.unmount(); });
  renderer = undefined;
});

describe("native themed buttons", () => {
  it("uses accessible white-on-red primary and bordered dark secondary controls", async () => {
    const onPress = vi.fn();
    await act(async () => {
      renderer = create(<>
        <Button title="Save" color={colors.primary} onPress={onPress} />
        <Button title="Cancel" color={colors.card} onPress={onPress} />
      </>);
    });
    const [primary, secondary] = renderer!.root.findAllByType("Pressable");
    expect(primary.props.accessibilityLabel).toBe("SAVE");
    expect(primary.props.style[1]).toMatchObject({ backgroundColor: colors.primary });
    expect(primary.findByType("Text").props.style[0]).toMatchObject({ color: colors.text });
    expect(secondary.props.style[1]).toMatchObject({ backgroundColor: colors.card, borderColor: colors.border });
    await act(async () => { primary.props.onPress(); });
    expect(onPress).toHaveBeenCalledOnce();
  });

  it("keeps disabled controls dark and makes selected options visible", async () => {
    await act(async () => {
      renderer = create(<>
        <Button title="Saving" color={colors.primary} disabled onPress={() => {}} />
        <Button title="Selected" color={colors.card} accessibilityState={{ selected: true }} onPress={() => {}} />
      </>);
    });
    const [disabled, selected] = renderer!.root.findAllByType("Pressable");
    expect(disabled.props.disabled).toBe(true);
    expect(disabled.props.accessibilityState.disabled).toBe(true);
    expect(disabled.props.style[1]).toMatchObject({ backgroundColor: colors.secondaryBackground });
    expect(disabled.findByType("Text").props.style[1]).toMatchObject({ color: colors.secondaryText });
    expect(selected.props.accessibilityState.selected).toBe(true);
    expect(selected.props.style[1]).toMatchObject({ backgroundColor: colors.border, borderColor: colors.text });
  });
});
