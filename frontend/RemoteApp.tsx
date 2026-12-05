import { useEffect, useMemo, useState } from "react";
import {
  ClerkProvider,
  useAuth,
  useUser,
} from "@clerk/react";
import {
  BrowserRouter,
  Link,
  Route,
  Routes,
  useNavigate,
  useParams,
} from "react-router-dom";
import { View } from "react-native-web";

import { createAccountProfileStore } from "../backend/hasura/accountProfileStore";
import { createHasuraClient } from "../backend/hasura/hasuraClient";
import type { HasuraClient } from "../backend/hasura/hasuraClient";
import { sampleProfiles } from "../shared.data";
import type {
  AccountType,
  LocalAccount,
  Profile,
} from "../shared.types";
import { Dashboard } from "./components/Dashboard/Dashboard";
import { EventsPage } from "./components/EventsPage/EventsPage";
import { ProfileView } from "./components/ProfileView/ProfileView";
import { RemoteAuthPage } from "./components/RemoteAuthPage/RemoteAuthPage";
import { SharedEventsPage } from "./components/SharedEventsPage/SharedEventsPage";

function isRecord(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function accountTypeFromMetadata(
  metadata: unknown,
): AccountType | undefined {
  if (!isRecord(metadata)) {
    return undefined;
  }

  const accountType = metadata.accountType;
  return accountType === "band" ||
    accountType === "promoter" ||
    accountType === "venue"
    ? accountType
    : undefined;
}

function getUserEmail(
  user: NonNullable<ReturnType<typeof useUser>["user"]>,
): string | undefined {
  return user.primaryEmailAddress?.emailAddress ??
    user.emailAddresses[0]?.emailAddress;
}

function profilesWithPreviews(
  profiles: Profile[],
): Profile[] {
  const actualProfileIds = new Set(
    profiles.map((profile) => profile.id),
  );
  const missingPreviews = Math.max(
    0,
    sampleProfiles.length - profiles.length,
  );
  const placeholders = sampleProfiles
    .filter((profile) => !actualProfileIds.has(profile.id))
    .slice(0, missingPreviews);

  return [...profiles, ...placeholders];
}

type HomePageProps = {
  profiles: Profile[];
  loading: boolean;
};

function HomePage({
  profiles,
  loading,
}: HomePageProps) {
  if (loading) {
    return <p role="status">Loading profiles…</p>;
  }

  return (
    <section>
      <p className="eyebrow"></p>
      <h1></h1>
      <p className="lead"></p>

      <h2></h2>
      <div className="profile-list">
        {profilesWithPreviews(profiles).map((profile) => (
          <Link
            className="profile-link"
            key={profile.id}
            to={`/profiles/${profile.id}`}
          >
            <span className="eyebrow">
              {profile.accountType}
            </span>
            <strong>{profile.name}</strong>
            <span>{profile.location}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

type ProfilePageProps = {
  client: HasuraClient;
};

function ProfilePage({ client }: ProfilePageProps) {
  const { profileId } = useParams();
  const navigate = useNavigate();
  const [profile, setProfile] = useState<Profile>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;

    if (!profileId) {
      setLoading(false);
      setError("Profile not found.");
      return () => {
        active = false;
      };
    }

    setLoading(true);
    setError("");

    void createAccountProfileStore(client)
      .getProfileById(profileId)
      .then((result) => {
        if (active) {
          const sample = sampleProfiles.find(
            (item) => item.id === profileId,
          );
          const profileResult = result ?? sample;
          setProfile(profileResult);
          if (!profileResult) {
            setError("Profile not found.");
          }
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Could not load this profile.",
          );
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [client, profileId]);

  if (loading) {
    return <p role="status">Loading profile…</p>;
  }

  if (!profile) {
    return <h1>{error}</h1>;
  }

  return (
    <section
      className="profile-details-pane"
      aria-label="Profile details"
      onClick={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest("a, button")
        ) {
          return;
        }

        navigate("/");
      }}
    >
      <ProfileView profile={profile} />
    </section>
  );
}

type RemoteApplicationProps = {
  client: HasuraClient;
  bookingClient: HasuraClient;
};

function RemoteApplication({
  client,
  bookingClient,
}: RemoteApplicationProps) {
  const {
    isLoaded,
    isSignedIn,
    userId,
    signOut,
  } = useAuth();
  const { isLoaded: userLoaded, user } = useUser();
  const store = useMemo(
    () => createAccountProfileStore(client),
    [client],
  );
  const [currentAccount, setCurrentAccount] =
    useState<LocalAccount>();
  const [accountLoading, setAccountLoading] = useState(true);
  const [accountError, setAccountError] = useState("");
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [profilesLoading, setProfilesLoading] = useState(true);
  const [profilesError, setProfilesError] = useState("");
  const [signOutError, setSignOutError] = useState("");
  const sharedPreview =
    import.meta.env.VITE_SHARED_BOOKINGS_PREVIEW === "true";

  useEffect(() => {
    let active = true;
    setProfilesLoading(true);
    setProfilesError("");

    void store.getAllProfiles()
      .then((result) => {
        if (active) {
          setProfiles(result);
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setProfilesError(
            cause instanceof Error
              ? cause.message
              : "Could not load profiles.",
          );
        }
      })
      .finally(() => {
        if (active) {
          setProfilesLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [store]);

  useEffect(() => {
    if (!isLoaded || !userLoaded) {
      return;
    }

    if (!isSignedIn || typeof userId !== "string") {
      setCurrentAccount(undefined);
      setAccountError("");
      setAccountLoading(false);
      return;
    }

    const authenticatedUserId = userId;
    let active = true;
    setAccountLoading(true);
    setAccountError("");

    async function loadAccount(): Promise<void> {
      try {
        let account = await store.getAccountById(
          authenticatedUserId,
        );

        if (!account && user) {
          const accountType = accountTypeFromMetadata(
            user.unsafeMetadata,
          );
          const username = (
            isRecord(user.unsafeMetadata) &&
            typeof user.unsafeMetadata.username === "string"
          )
            ? user.unsafeMetadata.username
            : user.firstName ??
            (isRecord(user.unsafeMetadata) &&
            typeof user.unsafeMetadata.name === "string"
              ? user.unsafeMetadata.name
              : undefined);
          const email = getUserEmail(user);

          if (accountType && username && email) {
            account = await store.provisionAccount({
              id: authenticatedUserId,
              username,
              email,
              accountType,
            });
          }
        }

        if (!account) {
          throw new Error(
            "This Clerk user has no Harmonise account. Register to create a profile.",
          );
        }

        if (active) {
          setCurrentAccount(account);
        }
      } catch (cause) {
        if (active) {
          setAccountError(
            cause instanceof Error
              ? cause.message
              : "Could not load your account.",
          );
        }
      } finally {
        if (active) {
          setAccountLoading(false);
        }
      }
    }

    void loadAccount();
    return () => {
      active = false;
    };
  }, [isLoaded, isSignedIn, userId, userLoaded, user, store]);

  function handleAuthenticated(
    account?: LocalAccount,
  ): void {
    if (account) {
      setCurrentAccount(account);
      setAccountLoading(false);
    }

    setProfilesLoading(true);
    setProfilesError("");
    void store.getAllProfiles()
      .then(setProfiles)
      .catch((cause: unknown) => {
        setProfilesError(
          cause instanceof Error
            ? cause.message
            : "Could not load profiles.",
        );
      })
      .finally(() => setProfilesLoading(false));
  }

  async function handleSignOut(): Promise<void> {
    setSignOutError("");

    try {
      await signOut();
      setCurrentAccount(undefined);
    } catch (cause) {
      setSignOutError(
        cause instanceof Error
          ? cause.message
          : "Could not sign out.",
      );
    }
  }

  return (
    <View className="app-shell">
      <header className="site-header">
        <Link className="brand" to="/">
          Harmonise
        </Link>
        <nav aria-label="Main navigation">
          <Link to="/events">Events</Link>
          {isLoaded && isSignedIn ? (
            <>
              <Link to="/dashboard">Dashboard</Link>
              {currentAccount && (
                <span>{currentAccount.username}</span>
              )}
              <button
                type="button"
                onClick={() => {
                  void handleSignOut();
                }}
              >
                Sign out
              </button>
            </>
          ) : (
            <>
              <Link to="/register">Join</Link>
              <Link to="/login">Sign in</Link>
            </>
          )}
        </nav>
      </header>

      <main>
        {(accountError || profilesError || signOutError) && (
          <p role="alert">
            {accountError || profilesError || signOutError}
          </p>
        )}
        {isLoaded && isSignedIn && accountLoading && (
          <p role="status">Loading your account…</p>
        )}
        <Routes>
          <Route
            path="/"
            element={
              <HomePage
                profiles={profiles}
                loading={profilesLoading}
              />
            }
          />
          <Route
            path="/dashboard"
            element={
              sharedPreview ? (
                <section>
                  <h1>Dashboard</h1>
                  <p>
                    Shared booking dashboards are not available
                    in the read-only preview.
                  </p>
                </section>
              ) : (
                <Dashboard
                  currentAccount={currentAccount}
                  profiles={profiles}
                />
              )
            }
          />
          <Route
            path="/events"
            element={
              sharedPreview ? (
                !isLoaded ? (
                  <p role="status">Loading authentication…</p>
                ) : isSignedIn && !userId ? (
                  <p role="alert">
                    Could not identify your signed-in account.
                  </p>
                ) : (
                  <SharedEventsPage
                    key={isSignedIn ? userId : "anonymous"}
                    client={bookingClient}
                    profiles={profiles}
                  />
                )
              ) : (
                <EventsPage
                  currentAccount={currentAccount}
                  profiles={profiles}
                />
              )
            }
          />
          <Route
            path="/register"
            element={
              <RemoteAuthPage
                mode="register"
                client={client}
                onAuthenticated={handleAuthenticated}
              />
            }
          />
          <Route
            path="/login"
            element={
              <RemoteAuthPage
                mode="login"
                client={client}
                onAuthenticated={handleAuthenticated}
              />
            }
          />
          <Route
            path="/profiles/:profileId?"
            element={<ProfilePage client={client} />}
          />
          <Route
            path="*"
            element={<h1>Page not found</h1>}
          />
        </Routes>
      </main>
    </View>
  );
}

function RemoteApp() {
  const endpoint = import.meta.env.VITE_HASURA_GRAPHQL_ENDPOINT;
  const publishableKey =
    import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;

  if (!endpoint || !publishableKey) {
    return (
      <main className="app-shell">
        <section aria-labelledby="configuration-title">
          <h1 id="configuration-title">
            Backend configuration required
          </h1>
          <p role="alert">
            Set VITE_CLERK_PUBLISHABLE_KEY and
            VITE_HASURA_GRAPHQL_ENDPOINT in frontend/.env.local.
          </p>
        </section>
      </main>
    );
  }

  return (
    <ClerkProvider publishableKey={publishableKey}>
      <BrowserRouter>
        <AuthenticatedRemoteApp endpoint={endpoint} />
      </BrowserRouter>
    </ClerkProvider>
  );
}

function AuthenticatedRemoteApp({
  endpoint,
}: {
  endpoint: string;
}) {
  const { getToken, isLoaded, isSignedIn } = useAuth();
  const client = useMemo(
    () =>
      createHasuraClient({
        endpoint,
        getAccessToken: () =>
          getToken({ template: "hasura" }),
        allowAnonymous: true,
      }),
    [endpoint, getToken],
  );
  const bookingClient = useMemo(
    () =>
      createHasuraClient({
        endpoint,
        getAccessToken: () =>
          getToken({ template: "hasura" }),
        allowAnonymous: isLoaded && isSignedIn === false,
      }),
    [endpoint, getToken, isLoaded, isSignedIn],
  );

  return (
    <RemoteApplication
      client={client}
      bookingClient={bookingClient}
    />
  );
}

export { RemoteApp };
