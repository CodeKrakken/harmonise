import {
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

import { createAccountStore } from "./accountStore";

describe("createAccountStore", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("registers and finds an account", async () => {
    const store = createAccountStore(localStorage);

    const account = await store.register({
      username: "The Night Owls",
      email: "band@example.com",
      password: "stagepass123",
      accountType: "band",
    });

    expect(store.getByEmail("band@example.com"))
      .toEqual(account);
    expect(JSON.parse(
      localStorage.getItem("live-music-accounts") ?? "[]",
    )).toMatchObject([{
      username: "The Night Owls",
    }]);
  });

  it("reads legacy local accounts while exposing the username field", () => {
    localStorage.setItem(
      "live-music-accounts",
      JSON.stringify([{
        id: "legacy-account",
        name: "Old Account Name",
        email: "legacy@example.com",
        accountType: "band",
        passwordHash: "hash",
      }]),
    );

    expect(createAccountStore(localStorage).getAll())
      .toEqual([{
        id: "legacy-account",
        username: "Old Account Name",
        email: "legacy@example.com",
        accountType: "band",
      }]);
  });

  it("does not store passwords as plain text", async () => {
    const store = createAccountStore(localStorage);

    await store.register({
      username: "The Night Owls",
      email: "band@example.com",
      password: "stagepass123",
      accountType: "band",
    });

    expect(localStorage.getItem("live-music-accounts"))
      .not.toContain("stagepass123");
  });

  it("rejects duplicate emails regardless of case", async () => {
    const store = createAccountStore(localStorage);

    await store.register({
      username: "The Night Owls",
      email: "Band@example.com",
      password: "stagepass123",
      accountType: "band",
    });

    await expect(store.register({
      username: "Another Band",
      email: "band@example.com",
      password: "anotherpass123",
      accountType: "band",
    })).rejects.toThrow("An account already uses that email.");
  });

  it("logs in only with the matching password", async () => {
    const store = createAccountStore(localStorage);

    await store.register({
      username: "North Star",
      email: "promoter@example.com",
      password: "stagepass123",
      accountType: "promoter",
    });

    await expect(store.login(
      "promoter@example.com",
      "stagepass123",
    )).resolves.toMatchObject({
      username: "North Star",
      accountType: "promoter",
    });
    await expect(store.login(
      "promoter@example.com",
      "wrongpassword",
    )).resolves.toBeUndefined();
  });

  it("rejects malformed stored accounts", () => {
    localStorage.setItem(
      "live-music-accounts",
      "{invalid",
    );

    expect(() => createAccountStore(localStorage).getAll())
      .toThrow("Stored accounts are invalid.");
  });

  it("rejects accounts with unknown account types", () => {
    localStorage.setItem(
      "live-music-accounts",
      JSON.stringify([{
        id: "account-1",
        username: "Unknown",
        email: "unknown@example.com",
        passwordHash: "hash",
        accountType: "artist",
      }]),
    );

    expect(() => createAccountStore(localStorage).getAll())
      .toThrow("Stored accounts are invalid.");
  });

  it("rejects non-object stored accounts", () => {
    localStorage.setItem(
      "live-music-accounts",
      JSON.stringify([null]),
    );

    expect(() => createAccountStore(localStorage).getAll())
      .toThrow("Stored accounts are invalid.");
  });

  it("returns no account for an unknown email", () => {
    const store = createAccountStore(localStorage);

    expect(store.getByEmail("missing@example.com"))
      .toBeUndefined();
  });

  it("returns no login for an unknown email", async () => {
    const store = createAccountStore(localStorage);

    await expect(store.login(
      "missing@example.com",
      "stagepass123",
    )).resolves.toBeUndefined();
  });

  it("rejects an invalid password without creating an account", async () => {
    const store = createAccountStore(localStorage);

    await expect(store.register({
      username: "The Night Owls",
      email: "band@example.com",
      password: "short",
      accountType: "band",
    })).rejects.toThrow(
      "Password must be at least 8 characters.",
    );

    expect(store.getByEmail("band@example.com"))
      .toBeUndefined();
  });

  it("persists the signed-in account between store instances", async () => {
    const store = createAccountStore(localStorage);
    const account = await store.register({
      username: "North Star",
      email: "promoter@example.com",
      password: "stagepass123",
      accountType: "promoter",
    });

    store.setCurrentAccount(account.id);

    expect(
      createAccountStore(localStorage)
        .getCurrentAccount(),
    ).toEqual(account);
  });

  it("clears the signed-in account", async () => {
    const store = createAccountStore(localStorage);
    const account = await store.register({
      username: "North Star",
      email: "promoter@example.com",
      password: "stagepass123",
      accountType: "promoter",
    });

    store.setCurrentAccount(account.id);
    store.clearCurrentAccount();

    expect(store.getCurrentAccount()).toBeUndefined();
  });

  it("rejects an unknown session account id", () => {
    const store = createAccountStore(localStorage);

    expect(() => store.setCurrentAccount("missing"))
      .toThrow("Account does not exist.");
  });

  it("surfaces stale session account data", () => {
    localStorage.setItem(
      "live-music-current-account",
      "missing",
    );

    expect(() =>
      createAccountStore(localStorage).getCurrentAccount(),
    ).toThrow("Current account is invalid.");
  });
});
