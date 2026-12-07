import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { BandProfile, PromoterProfile, VenueProfile } from "../../../shared.types";
import { ProfileEditor } from "./ProfileEditor";

const band: BandProfile = {
  id: "band", accountType: "band", name: "Band", location: "London", description: "Live",
  genre: "Soul", profileImage: "", contactEmail: "band@example.test",
  reputation: { average: 4, reviewCount: 2 }, completedEvents: [{ id: "event", name: "Past", date: "2020-01-01" }],
  additionalInfo: "", website: "", socialLinks: [], mediaLinks: [], technicalDetails: "", isBasic: false,
};
const venue: VenueProfile = { ...band, accountType: "venue", capacity: 100, address: "1 Road", facilities: [] };
const promoter: PromoterProfile = { ...band, accountType: "promoter", typicalEventSizes: "100", eventHistory: [] };

describe("ProfileEditor", () => {
  it("saves common and band-specific fields while preserving calculated data", async () => {
    const user = userEvent.setup();
    const save = vi.fn(async () => {});
    render(<ProfileEditor profile={band} onSave={save} />);
    await user.clear(screen.getByLabelText("Profile name"));
    await user.type(screen.getByLabelText("Profile name"), "New Band");
    await user.type(screen.getByLabelText("Website"), "https://example.test");
    await user.type(screen.getByLabelText("Social links"), "Instagram | https://example.test/social");
    await user.type(screen.getByLabelText("Music and video links"), "Live | https://example.test/video");
    await user.type(screen.getByLabelText("Technical details"), "Two microphones");
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(save).toHaveBeenCalledWith(expect.objectContaining({
      id: "band", name: "New Band", website: "https://example.test",
      socialLinks: [{ label: "Instagram", url: "https://example.test/social" }],
      mediaLinks: [{ label: "Live", url: "https://example.test/video" }],
      technicalDetails: "Two microphones", reputation: band.reputation,
      completedEvents: band.completedEvents,
    }));
  });

  it("loads existing band links for editing and preserves them when saving", async () => {
    const user = userEvent.setup();
    const save = vi.fn(async () => {});
    const profile: BandProfile = {
      ...band,
      socialLinks: [
        { label: "Website", url: "https://example.test/social" },
        { label: "Updates", url: "https://example.test/updates" },
      ],
      mediaLinks: [{ label: "Live", url: "https://example.test/live" }],
    };
    render(<ProfileEditor profile={profile} onSave={save} />);
    expect(screen.getByLabelText("Social links"))
      .toHaveValue("Website | https://example.test/social\nUpdates | https://example.test/updates");
    expect(screen.getByLabelText("Music and video links")).toHaveValue("Live | https://example.test/live");
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(save).toHaveBeenCalledWith(expect.objectContaining({
      socialLinks: profile.socialLinks, mediaLinks: profile.mediaLinks,
    }));
  });

  it("edits venue and promoter details without changing account type", async () => {
    const user = userEvent.setup();
    const save = vi.fn(async () => {});
    const page = render(<ProfileEditor profile={venue} onSave={save} />);
    await user.clear(screen.getByLabelText("Capacity"));
    await user.type(screen.getByLabelText("Capacity"), "150");
    await user.type(screen.getByLabelText("Facilities"), "PA\nDrums");
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(save).toHaveBeenCalledWith(expect.objectContaining({
      accountType: "venue", capacity: 150, facilities: ["PA", "Drums"],
    }));
    page.rerender(<ProfileEditor key="promoter" profile={promoter} onSave={save} />);
    await user.clear(screen.getByLabelText("Typical event sizes"));
    await user.type(screen.getByLabelText("Typical event sizes"), "50–200");
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({
      accountType: "promoter", typicalEventSizes: "50–200",
    }));
  });

  it("reports invalid profile data and unsafe links without saving", async () => {
    const save = vi.fn(async () => {});
    render(<ProfileEditor profile={{ ...band, name: "", website: "javascript:alert(1)" }} onSave={save} />);
    fireEvent.submit(screen.getByRole("form", { name: "Edit profile" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Add a profile name.");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a valid website URL.");
    expect(save).not.toHaveBeenCalled();
  });

  it("rejects a submission whose profile name control is missing from form data", () => {
    const save = vi.fn(async () => {});
    render(<ProfileEditor profile={band} onSave={save} />);
    screen.getByLabelText("Profile name").setAttribute("disabled", "");
    fireEvent.submit(screen.getByRole("form", { name: "Edit profile" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Add a profile name.");
    expect(save).not.toHaveBeenCalled();
  });

  it("rejects malformed or unsafe labelled links", async () => {
    const user = userEvent.setup();
    const save = vi.fn(async () => {});
    render(<ProfileEditor profile={band} onSave={save} />);
    await user.type(screen.getByLabelText("Social links"), "Bad | javascript:alert(1)");
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter each social link as a label and an http or https URL.");
    expect(save).not.toHaveBeenCalled();
  });

  it("rejects malformed media links without saving", async () => {
    const user = userEvent.setup();
    const save = vi.fn(async () => {});
    render(<ProfileEditor profile={band} onSave={save} />);
    await user.type(screen.getByLabelText("Music and video links"), "Live | javascript:alert(1)");
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter each music and video link");
    expect(save).not.toHaveBeenCalled();
  });

  it("does not submit again while a save is pending or explicitly disabled", async () => {
    const user = userEvent.setup();
    let finish: () => void = () => {};
    const save = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const page = render(<ProfileEditor profile={band} onSave={save} />);
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    fireEvent.submit(screen.getByRole("form", { name: "Edit profile" }));
    expect(save).toHaveBeenCalledTimes(1);
    finish();
    await screen.findByRole("button", { name: "Save profile" });
    page.rerender(<ProfileEditor profile={band} onSave={save} saveDisabled />);
    fireEvent.submit(screen.getByRole("form", { name: "Edit profile" }));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("rejects fractional venue capacity and invalid image URLs", async () => {
    const user = userEvent.setup();
    const save = vi.fn(async () => {});
    render(<ProfileEditor profile={venue} onSave={save} />);
    await user.clear(screen.getByLabelText("Capacity"));
    await user.type(screen.getByLabelText("Capacity"), "10.5");
    await user.type(screen.getByLabelText("Profile image URL"), "file:///private.jpg");
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Venue capacity must be a whole number.");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a valid profile image URL.");
    expect(save).not.toHaveBeenCalled();
  });

  it("shows a blank capacity for a new venue and requires it before saving", async () => {
    const user = userEvent.setup();
    const save = vi.fn(async () => {});
    render(<ProfileEditor profile={{ ...venue, capacity: 0 }} onSave={save} />);
    expect(screen.getByLabelText("Capacity")).toHaveValue(null);
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
  });

  it("surfaces save errors and keeps the entered details", async () => {
    const user = userEvent.setup();
    render(<ProfileEditor profile={band} onSave={async () => { throw new Error("Backend unavailable."); }} />);
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Backend unavailable.");
    expect(within(screen.getByRole("form", { name: "Edit profile" })).getByLabelText("Profile name"))
      .toHaveValue("Band");
  });

  it("reports an unexpected non-Error save failure", async () => {
    const user = userEvent.setup();
    render(<ProfileEditor profile={band} onSave={async () => { throw "offline"; }} />);
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not save your profile.");
    expect(screen.getByRole("button", { name: "Save profile" })).toBeEnabled();
  });
});
