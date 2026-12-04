import type {
  AccountType,
  LocalAccount,
} from "../../../shared.types";

const STORAGE_KEY = "live-music-accounts";
const CURRENT_ACCOUNT_KEY = "live-music-current-account";

type Registration = {
  username: string;
  email: string;
  password: string;
  accountType: AccountType;
};

type StoredAccount = LocalAccount & {
  passwordHash: string;
};

type LegacyStoredAccount = Omit<StoredAccount, "username"> & {
  name: string;
};

type AccountStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
};

type AccountStore = {
  getAll: () => LocalAccount[];
  getByEmail: (email: string) => LocalAccount | undefined;
  getCurrentAccount: () => LocalAccount | undefined;
  setCurrentAccount: (id: string) => void;
  clearCurrentAccount: () => void;
  register: (
    registration: Registration,
  ) => Promise<LocalAccount>;
  login: (
    email: string,
    password: string,
  ) => Promise<LocalAccount | undefined>;
};

function isObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStoredAccount(
  value: unknown,
): value is StoredAccount | LegacyStoredAccount {
  if (!isObject(value)) {
    return false;
  }

  return (
    typeof value.id === "string" &&
    (
      typeof value.username === "string" ||
      typeof value.name === "string"
    ) &&
    typeof value.email === "string" &&
    typeof value.passwordHash === "string" &&
    (
      value.accountType === "band" ||
      value.accountType === "promoter" ||
      value.accountType === "venue"
    )
  );
}

function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

async function hashPassword(
  password: string,
): Promise<string> {
  const data = new TextEncoder().encode(password);
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    data,
  );

  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function toPublicAccount(
  account: StoredAccount,
): LocalAccount {
  return {
    id: account.id,
    username: account.username,
    email: account.email,
    accountType: account.accountType,
  };
}

function readAccounts(
  storage: AccountStorage,
): StoredAccount[] {
  const stored = storage.getItem(STORAGE_KEY);

  if (stored === null) {
    return [];
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(stored);
  } catch (error) {
    throw new Error(
      "Stored accounts are invalid.",
      { cause: error },
    );
  }

  if (
    !Array.isArray(parsed) ||
    parsed.some((account) => !isStoredAccount(account))
  ) {
    throw new Error("Stored accounts are invalid.");
  }

  return parsed.map((account) => {
    if ("username" in account) {
      return account;
    }

    return {
      id: account.id,
      username: account.name,
      email: account.email,
      accountType: account.accountType,
      passwordHash: account.passwordHash,
    };
  });
}

function createAccountStore(
  storage: AccountStorage,
): AccountStore {
  function getAll(): LocalAccount[] {
    return readAccounts(storage).map(toPublicAccount);
  }

  function getByEmail(
    email: string,
  ): LocalAccount | undefined {
    const normalised = normaliseEmail(email);
    const account = readAccounts(storage).find(
      (item) => normaliseEmail(item.email) === normalised,
    );

    return account ? toPublicAccount(account) : undefined;
  }

  function getCurrentAccount():
    LocalAccount | undefined {
    const id = storage.getItem(CURRENT_ACCOUNT_KEY);

    if (id === null) {
      return undefined;
    }

    const account = readAccounts(storage).find(
      (item) => item.id === id,
    );

    if (!account) {
      throw new Error("Current account is invalid.");
    }

    return toPublicAccount(account);
  }

  function setCurrentAccount(id: string): void {
    const account = readAccounts(storage).find(
      (item) => item.id === id,
    );

    if (!account) {
      throw new Error("Account does not exist.");
    }

    storage.setItem(CURRENT_ACCOUNT_KEY, account.id);
  }

  function clearCurrentAccount(): void {
    storage.removeItem(CURRENT_ACCOUNT_KEY);
  }

  async function register(
    registration: Registration,
  ): Promise<LocalAccount> {
    if (registration.password.length < 8) {
      throw new Error(
        "Password must be at least 8 characters.",
      );
    }

    const email = normaliseEmail(registration.email);
    const accounts = readAccounts(storage);

    if (
      accounts.some(
        (account) =>
          normaliseEmail(account.email) === email,
      )
    ) {
      throw new Error(
        "An account already uses that email.",
      );
    }

    const account: StoredAccount = {
      id: globalThis.crypto.randomUUID(),
      username: registration.username.trim(),
      email,
      accountType: registration.accountType,
      passwordHash: await hashPassword(
        registration.password,
      ),
    };

    storage.setItem(
      STORAGE_KEY,
      JSON.stringify([...accounts, account]),
    );

    return toPublicAccount(account);
  }

  async function login(
    email: string,
    password: string,
  ): Promise<LocalAccount | undefined> {
    const normalised = normaliseEmail(email);
    const account = readAccounts(storage).find(
      (item) => normaliseEmail(item.email) === normalised,
    );

    if (!account) {
      return undefined;
    }

    const passwordHash = await hashPassword(password);

    return passwordHash === account.passwordHash
      ? toPublicAccount(account)
      : undefined;
  }

  return {
    getAll,
    getByEmail,
    getCurrentAccount,
    setCurrentAccount,
    clearCurrentAccount,
    register,
    login,
  };
}

export { createAccountStore };
