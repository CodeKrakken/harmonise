import React, { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createBasicProfile } from "../backend/components/profileStore/profileStore";
import type { AccountType, LocalAccount, Profile } from "../shared.types";
import { ProfileContext, ProfileScreen } from "./ProfileScreen";

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ActivityIndicator: "ActivityIndicator",
  Button: "Button",
  Image: "Image",
  KeyboardAvoidingView: "KeyboardAvoidingView",
  Platform: { OS: "android" },
  ScrollView: "ScrollView",
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
  StyleSheet: { create: (styles: object) => styles },
}));

const backend = {
  getOwnProfile: vi.fn<() => Promise<Profile | undefined>>(),
  saveOwnProfile: vi.fn<(profile: Profile) => Promise<void>>(),
};

function account(type: AccountType): LocalAccount {
  return { id: "user-1", username: "Artist", email: "artist@example.com", accountType: type };
}

let renderer: ReactTestRenderer;

beforeAll(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

beforeEach(() => {
  vi.clearAllMocks();
  backend.saveOwnProfile.mockResolvedValue(undefined);
});

afterEach(async () => {
  if (renderer) await act(async () => { renderer.unmount(); });
});

async function renderProfile(type: AccountType): Promise<void> {
  const signedIn = account(type);
  await act(async () => {
    renderer = create(
      <ProfileContext.Provider value={{ account: signedIn, backend }}>
        <ProfileScreen />
      </ProfileContext.Provider>,
    );
  });
}

async function press(title: string): Promise<void> {
  await act(async () => { renderer.root.findByProps({ title }).props.onPress(); });
}

async function enter(label: string, value: string): Promise<void> {
  await act(async () => {
    renderer.root.findByProps({ accessibilityLabel: label }).props.onChangeText(value);
  });
}

async function fillRequired(): Promise<void> {
  await enter("Location", "London");
  await enter("Description", "Live music");
  await enter("Genre", "Soul");
}

describe("native profile screen", () => {
  it.each([
    ["band", "Technical details", "Two microphones"],
    ["promoter", "Typical event sizes", "50-200"],
    ["venue", "Capacity", "120"],
  ] as const)("loads and renders the %s profile", async (type, label, value) => {
    const basic = createBasicProfile(account(type));
    const profile: Profile = basic.accountType === "band"
      ? { ...basic, technicalDetails: value }
      : basic.accountType === "promoter"
        ? { ...basic, typicalEventSizes: value }
        : { ...basic, capacity: Number(value) };
    backend.getOwnProfile.mockResolvedValue(profile);

    await renderProfile(type);
    expect(backend.getOwnProfile).toHaveBeenCalledOnce();
    expect(JSON.stringify(renderer.toJSON())).toContain("Artist");
    expect(JSON.stringify(renderer.toJSON())).toContain(label);
    expect(JSON.stringify(renderer.toJSON())).toContain(value);
    expect(renderer.root.findByProps({ title: "Edit profile" })).toBeDefined();
  });

  it("centres the profile name and displays requested values without field labels", async () => {
    const profile = createBasicProfile(account("band"));
    if (profile.accountType !== "band") throw new Error("Expected band profile.");
    backend.getOwnProfile.mockResolvedValue({
      ...profile, location: "Bristol", description: "Live soul", genre: "Soul",
      contactEmail: "contact@example.test", contactPhone: "123456",
      website: "https://example.test", socialLinks: [{ label: "Social account", url: "https://example.test/social" }],
      mediaLinks: [{ label: "Recording", url: "https://example.test/audio" }],
    });
    await renderProfile("band");
    const texts = renderer.root.findAllByType("Text");
    expect(texts.find((node) => node.children.includes("Artist"))?.props.style).toContainEqual({ textAlign: "center" });
    const values = texts.map((node) => node.children.join(""));
    expect(values).toEqual(expect.arrayContaining([
      "Bristol", "Live soul", "Soul", "contact@example.test", "123456", "https://example.test",
      "Social account - https://example.test/social", "Recording - https://example.test/audio",
    ]));
    for (const prefix of ["Account type:", "Location:", "Description:", "Genre:", "Contact email:",
      "Contact phone:", "Website:", "Social:", "Media:"]) {
      expect(values.some((value) => value.startsWith(prefix))).toBe(false);
    }
  });

  it("edits and saves band details while preserving identity and computed fields", async () => {
    const profile = createBasicProfile(account("band"));
    if (profile.accountType !== "band") throw new Error("Expected band profile.");
    backend.getOwnProfile.mockResolvedValue({
      ...profile, socialLinks: [{ label: "Existing", url: "https://example.test/old" }],
    });
    await renderProfile("band");
    await press("Edit profile");
    expect(renderer.root.findByProps({ accessibilityLabel: "Social links" }).props.value)
      .toBe("Existing | https://example.test/old");
    await fillRequired();
    await enter("Website", "https://example.test");
    await enter("Social links", "Social | https://example.test/social");
    await enter("Music and video links", "Live | https://example.test/live");
    await enter("Technical details", "Two microphones");
    await press("Save profile");

    expect(backend.saveOwnProfile).toHaveBeenCalledWith(expect.objectContaining({
      id: "user-1", accountType: "band", isBasic: false, location: "London",
      website: "https://example.test", socialLinks: [{ label: "Social", url: "https://example.test/social" }],
      mediaLinks: [{ label: "Live", url: "https://example.test/live" }], technicalDetails: "Two microphones",
      reputation: profile.reputation, completedEvents: profile.completedEvents,
    }));
    expect(JSON.stringify(renderer.toJSON())).toContain("Two microphones");
  });

  it("reports the loaded and successfully saved profile to the header", async () => {
    const profile = createBasicProfile(account("band"));
    const onProfileChanged = vi.fn();
    backend.getOwnProfile.mockResolvedValue(profile);
    await act(async () => {
      renderer = create(<ProfileContext.Provider value={{ account: account("band"), backend, onProfileChanged }}>
        <ProfileScreen />
      </ProfileContext.Provider>);
    });
    expect(onProfileChanged).toHaveBeenCalledWith(profile);
    await press("Edit profile");
    await fillRequired();
    await enter("Profile image URL", "https://example.test/new.png");
    await press("Save profile");
    expect(onProfileChanged).toHaveBeenLastCalledWith(expect.objectContaining({
      id: "user-1", profileImage: "https://example.test/new.png",
    }));
  });

  it("cancels editing without saving", async () => {
    backend.getOwnProfile.mockResolvedValue(createBasicProfile(account("band")));
    await renderProfile("band");
    await press("Edit profile");
    await enter("Profile name", "Unsaved name");
    await press("Cancel");

    expect(backend.saveOwnProfile).not.toHaveBeenCalled();
    expect(renderer.root.findByProps({ title: "Edit profile" })).toBeDefined();
    expect(JSON.stringify(renderer.toJSON())).not.toContain("Unsaved name");
  });

  it("shows a broken profile image fallback and edits all shared contact details", async () => {
    const profile = createBasicProfile(account("band"));
    backend.getOwnProfile.mockResolvedValue({
      ...profile,
      profileImage: "https://example.test/artist.png",
    });
    await renderProfile("band");

    expect(renderer.root.findByProps({ accessibilityLabel: "Profile image" }).props.source)
      .toEqual({ uri: "https://example.test/artist.png" });
    await act(async () => {
      renderer.root.findByProps({ accessibilityLabel: "Profile image" }).props.onError();
    });
    expect(JSON.stringify(renderer.toJSON())).toContain("Profile image unavailable.");

    await press("Edit profile");
    await fillRequired();
    await enter("Profile image URL", "https://example.test/new.png");
    await enter("Contact email", "contact@example.test");
    await enter("Contact phone", "+44 20 1234 5678");
    await enter("Additional information", "Available for tours");
    await press("Save profile");

    expect(backend.saveOwnProfile).toHaveBeenCalledWith(expect.objectContaining({
      profileImage: "https://example.test/new.png",
      contactEmail: "contact@example.test",
      contactPhone: "+44 20 1234 5678",
      additionalInfo: "Available for tours",
    }));
  });

  it("saves promoter and venue-specific fields", async () => {
    backend.getOwnProfile.mockResolvedValue(createBasicProfile(account("promoter")));
    await renderProfile("promoter");
    await press("Edit profile");
    await fillRequired();
    await enter("Typical event sizes", "50-200");
    await press("Save profile");
    expect(backend.saveOwnProfile).toHaveBeenCalledWith(expect.objectContaining({
      accountType: "promoter", typicalEventSizes: "50-200",
    }));

    await act(async () => { renderer.unmount(); });
    backend.getOwnProfile.mockResolvedValue(createBasicProfile(account("venue")));
    await renderProfile("venue");
    await press("Edit profile");
    await fillRequired();
    await enter("Capacity", "150");
    await enter("Street address", "1 Road");
    await enter("Facilities", "PA\nDrums");
    await press("Save profile");
    expect(backend.saveOwnProfile).toHaveBeenLastCalledWith(expect.objectContaining({
      accountType: "venue", capacity: 150, address: "1 Road", facilities: ["PA", "Drums"],
    }));
  });

  it("shows shared validation and invalid link errors without saving", async () => {
    backend.getOwnProfile.mockResolvedValue(createBasicProfile(account("band")));
    await renderProfile("band");
    await press("Edit profile");
    await enter("Profile name", "");
    await enter("Social links", "Unsafe | javascript:alert(1)");
    await press("Save profile");
    const content = JSON.stringify(renderer.toJSON());
    expect(content).toContain("Add a profile name.");
    expect(content).toContain("Enter each social link as a label");
    expect(backend.saveOwnProfile).not.toHaveBeenCalled();
  });

  it("surfaces loading failures and retries", async () => {
    backend.getOwnProfile.mockRejectedValueOnce(new Error("Backend unavailable."))
      .mockResolvedValueOnce(createBasicProfile(account("band")));
    await renderProfile("band");
    expect(JSON.stringify(renderer.toJSON())).toContain("Backend unavailable.");
    await press("Retry profile loading");
    expect(renderer.root.findByProps({ title: "Edit profile" })).toBeDefined();
  });

  it("shows loading until the backend returns the profile", async () => {
    let finish: (profile: Profile) => void = () => {};
    backend.getOwnProfile.mockImplementationOnce(() => new Promise<Profile>((resolve) => { finish = resolve; }));
    await renderProfile("band");
    expect(renderer.root.findByProps({ accessibilityLabel: "Loading profile" })).toBeDefined();
    await act(async () => { finish(createBasicProfile(account("band"))); });
    expect(renderer.root.findByProps({ title: "Edit profile" })).toBeDefined();
  });

  it("preserves entered details and shows save failures", async () => {
    backend.getOwnProfile.mockResolvedValue(createBasicProfile(account("band")));
    backend.saveOwnProfile.mockRejectedValueOnce(new Error("Save failed."));
    await renderProfile("band");
    await press("Edit profile");
    await fillRequired();
    await enter("Profile name", "Updated artist");
    await press("Save profile");
    expect(JSON.stringify(renderer.toJSON())).toContain("Save failed.");
    expect(renderer.root.findByProps({ accessibilityLabel: "Profile name" }).props.value).toBe("Updated artist");
  });

  it("rejects a profile that does not match the signed-in account", async () => {
    backend.getOwnProfile.mockResolvedValue({ ...createBasicProfile(account("band")), id: "other-user" });
    await renderProfile("band");
    expect(JSON.stringify(renderer.toJSON())).toContain("The profile does not match your account.");
    expect(renderer.root.findAllByProps({ title: "Edit profile" })).toHaveLength(0);
  });
});
