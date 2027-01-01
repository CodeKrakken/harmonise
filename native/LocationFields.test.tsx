import React, { act, useState } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { EventLocation } from "../shared.types";
import { LocationFields } from "./LocationFields";
import { locationService } from "./locationService";
import { Button } from "./theme";

vi.mock("react-native", () => ({
  Pressable: "Pressable", ActivityIndicator: "ActivityIndicator", Text: "Text", TextInput: "TextInput", View: "View",
  StyleSheet: { create: (styles: object) => styles },
}));
vi.mock("./locationService", () => ({ locationService: {
  venues: vi.fn(), cities: vi.fn(), citiesForPostcode: vi.fn(), postcodes: vi.fn(), postcodesForCity: vi.fn(),
} }));

const currency = { currencyCode: "GBP", currencySymbol: "£" };
let renderer: ReactTestRenderer;
function Form() {
  const [location, setLocation] = useState<EventLocation>({ city: "", postcode: "" });
  return <><LocationFields value={location} onChange={setLocation} busy={false} />
    <TextResult value={location} /></>;
}
function TextResult(_props: { value: EventLocation }) { return null; }
async function enter(label: string, value: string) {
  await act(async () => { renderer.root.findByProps({ accessibilityLabel: label }).props.onChangeText(value); });
}
async function waitForSearch() {
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
}
async function press(title: string) {
  const button = renderer.root.findAllByType(Button).find((item) => item.props.title === title);
  expect(button).toBeDefined();
  await act(async () => { button?.props.onPress(); });
}
const result = () => renderer.root.findByType(TextResult).props.value as EventLocation;

beforeAll(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); });
beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  vi.mocked(locationService.venues).mockResolvedValue([{ id: "venue", name: "Belfast Stage", city: "Belfast",
    postcode: "BT1 5GS", ...currency }]);
  vi.mocked(locationService.cities).mockResolvedValue([{ name: "Belfast", ...currency }]);
  vi.mocked(locationService.postcodes).mockResolvedValue([{ postcode: "BT1 5GS", ...currency }]);
  vi.mocked(locationService.citiesForPostcode).mockResolvedValue([{ name: "Belfast", ...currency }]);
  vi.mocked(locationService.postcodesForCity).mockResolvedValue([{ postcode: "BT1 5GS", ...currency }]);
  await act(async () => { renderer = create(<Form />); });
});
afterEach(async () => {
  await act(async () => { renderer.unmount(); });
  vi.useRealTimers();
});

describe("gig location selection", () => {
  it("selects a Belfast venue, locks its location, and allows manual entry after clearing", async () => {
    await enter("Venue", "Belfast");
    await waitForSearch();
    await press("Belfast Stage — Belfast, BT1 5GS");
    expect(result()).toEqual({ venueId: "venue", venueName: "Belfast Stage", city: "Belfast", postcode: "BT1 5GS", ...currency });
    expect(renderer.root.findByProps({ accessibilityLabel: "City" }).props.editable).toBe(false);
    expect(renderer.root.findByProps({ accessibilityLabel: "Postcode" }).props.editable).toBe(false);
    for (const label of ["City", "Postcode"]) {
      expect(renderer.root.findByProps({ accessibilityLabel: label }).props.style)
        .toContainEqual({ color: "#B3B3B3", backgroundColor: "#202020", borderColor: "#383838" });
    }
    await enter("Venue", "");
    expect(result()).toEqual({ city: "", postcode: "" });
    expect(renderer.root.findByProps({ accessibilityLabel: "City" }).props.editable).toBe(true);
  });

  it("links city and postcode suggestions in both directions and uses the city currency", async () => {
    await enter("City", "Belfast");
    await waitForSearch();
    expect(result().currencySymbol).toBe("£");
    await press("Belfast");
    await waitForSearch();
    expect(locationService.postcodesForCity).toHaveBeenCalledWith("Belfast", expect.any(AbortSignal));
    await press("BT1 5GS");
    await waitForSearch();
    expect(locationService.citiesForPostcode).toHaveBeenCalledWith("BT1 5GS", expect.any(AbortSignal));
    await press("Belfast");
    expect(result()).toMatchObject({ city: "Belfast", postcode: "BT1 5GS", ...currency });
  });

  it("uses postcode currency when a manually entered city has no exact city suggestion", async () => {
    vi.mocked(locationService.cities).mockResolvedValue([]);
    await enter("City", "Unmatched town");
    await waitForSearch();
    await enter("Postcode", "BT1");
    await waitForSearch();
    await press("BT1 5GS");
    expect(result()).toMatchObject({
      city: "Unmatched town", postcode: "BT1 5GS", currencyCode: "GBP", currencySymbol: "£",
    });
  });

  it("accepts manually entered city and postcode without selecting a suggestion", async () => {
    await enter("City", "Belfast");
    await waitForSearch();
    await enter("Postcode", "BT1 5GS");
    expect(result()).toMatchObject({ city: "Belfast", postcode: "BT1 5GS", ...currency });
  });

  it("warns that manual postcodes may be invalid or inconsistent and clears them when the city changes", async () => {
    await enter("City", "Belfast");
    await enter("Postcode", "not a postcode");
    expect(result()).toMatchObject({ city: "Belfast", postcode: "not a postcode" });
    expect(JSON.stringify(renderer.toJSON())).toContain("check that city and postcode match");
    await enter("Postcode", "SW1A 1AA");
    expect(result()).toMatchObject({ city: "Belfast", postcode: "SW1A 1AA" });
    await enter("City", "London");
    expect(result()).toMatchObject({ city: "London", postcode: "", currencyCode: undefined, currencySymbol: undefined });
  });

  it("ignores stale requests and displays lookup failures", async () => {
    let finish!: (value: { name: string; currencyCode: string; currencySymbol: string }[]) => void;
    vi.mocked(locationService.cities).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }))
      .mockRejectedValueOnce(new Error("Lookup unavailable"));
    await enter("City", "Bel");
    await waitForSearch();
    await enter("City", "Bristol");
    await act(async () => { finish([{ name: "Belfast", ...currency }]); });
    await waitForSearch();
    expect(renderer.root.findAllByProps({ title: "Belfast" })).toHaveLength(0);
    expect(JSON.stringify(renderer.toJSON())).toContain("Lookup unavailable");
  });
});
