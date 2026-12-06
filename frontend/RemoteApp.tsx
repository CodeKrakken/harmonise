import { useEffect, useMemo, useRef, useState } from "react";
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
import { ProfileView } from "./components/ProfileView/ProfileView";
import { ProfileEditor } from "./components/ProfileEditor/ProfileEditor";
import { RemoteAuthPage } from "./components/RemoteAuthPage/RemoteAuthPage";
import { SharedEventsPage } from "./components/SharedEventsPage/SharedEventsPage";
import { SharedDashboard } from "./components/SharedDashboard/SharedDashboard";
import { SharedReputation } from "./components/SharedReputation/SharedReputation";
import { SharedEventHistory } from "./components/SharedEventHistory/SharedEventHistory";
import { SharedVenueAvailability } from "./components/SharedVenueAvailability/SharedVenueAvailability";
import { useLocalReservationRetention } from "./components/useLocalReservationRetention";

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
      <h1>Discover profiles</h1>
      <p className="lead">Bands, promoters and venues.</p>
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
            {!profiles.some((actual) => actual.id === profile.id) && <span>Sample profile</span>}
          </Link>
        ))}
      </div>
    </section>
  );
}

type ProfilePageProps = {
  client: HasuraClient;
  reviewClient: HasuraClient;
  reviewsEnabled: boolean;
  reviewsReady: boolean;
  historyEnabled: boolean;
  availabilityEnabled: boolean;
  profiles: Profile[];
};

function ProfilePage({ client, reviewClient, reviewsEnabled, reviewsReady, historyEnabled, availabilityEnabled, profiles }: ProfilePageProps) {
  const { profileId } = useParams();
  const navigate = useNavigate();
  const [profile, setProfile] = useState<Profile>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [sampleProfile, setSampleProfile] = useState(false);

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
          setSampleProfile(!result && Boolean(sample));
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
      <Link to="/">Back to profiles</Link>
      {sampleProfile && <p>Sample profile — for preview only.</p>}
      <ProfileView profile={profile} showReputation={!reviewsEnabled} showEventHistory={!historyEnabled} />
      {availabilityEnabled && profile.accountType === "venue" && (sampleProfile
        ? <p>Shared availability is unavailable for sample profiles.</p>
        : !reviewsReady ? <p role="status">Loading authentication…</p>
          : <SharedVenueAvailability client={reviewClient} venueId={profile.id} />)}
      {reviewsEnabled && (sampleProfile
        ? <p>Shared reputation is unavailable for sample profiles.</p>
        : !reviewsReady ? <p role="status">Loading authentication…</p>
          : <SharedReputation client={reviewClient} profileId={profile.id} profiles={profiles} />)}
      {historyEnabled && (sampleProfile
        ? <p>Shared event history is unavailable for sample profiles.</p>
        : !reviewsReady ? <p role="status">Loading authentication…</p>
          : <SharedEventHistory client={reviewClient} profileId={profile.id} />)}
    </section>
  );
}

type RemoteApplicationProps = {
  client: HasuraClient;
  bookingClient: HasuraClient;
  profileEditClient: HasuraClient;
};

function RemoteProfileEditPage({ client, account, onSaved }: {
  client: HasuraClient;
  account: LocalAccount;
  onSaved: () => void;
}) {
  const navigate = useNavigate();
  const store = useMemo(() => createAccountProfileStore(client), [client]);
  const active = useRef(false);
  const loadSequence = useRef(0);
  const saveSequence = useRef(0);
  const [profile, setProfile] = useState<Profile>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [version, setVersion] = useState(0);

  async function reload() {
    const sequence = ++loadSequence.current;
    setLoading(true);
    setLoadError("");
    try {
      const result = await store.getProfileById(account.id);
      if (!result || result.id !== account.id || result.accountType !== account.accountType) {
        throw new Error("Your profile could not be found.");
      }
      if (active.current && sequence === loadSequence.current) {
        setProfile(result);
        setVersion((previous) => previous + 1);
        setNeedsRefresh(false);
      }
    } catch (error) {
      if (active.current && sequence === loadSequence.current) setLoadError(error instanceof Error ? error.message : "Could not load your profile.");
    } finally {
      if (active.current && sequence === loadSequence.current) setLoading(false);
    }
  }

  useEffect(() => {
    active.current = true;
    void reload();
    return () => { active.current = false; loadSequence.current += 1; saveSequence.current += 1; };
    // The client and account are stable for this keyed editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, account.id, account.accountType]);

  return <section>
    <p>Experimental shared profile editing. Save results must be verified against an isolated backend.</p>
    {loading && <p role="status">Loading your profile…</p>}
    {loadError && <p role="alert">{loadError}</p>}
    {profile && <ProfileEditor key={version} profile={profile} saveDisabled={needsRefresh || loading} onSave={async (updated) => {
      const sequence = saveSequence.current;
      try {
        await store.saveProfile(updated);
      } catch (error) {
        if (active.current && sequence === saveSequence.current) setNeedsRefresh(true);
        const detail = error instanceof Error ? error.message : "Backend request failed.";
        throw new Error(`Save outcome is uncertain: ${detail} Copy your edits, then reload the saved profile before retrying.`);
      }
      if (active.current && sequence === saveSequence.current) {
        onSaved();
        navigate(`/profiles/${account.id}`);
      }
    }} />}
    {(needsRefresh || loadError) && <button type="button" disabled={loading} onClick={() => void reload()}>Reload saved profile</button>}
  </section>;
}

function RemoteApplication({
  client,
  bookingClient,
  profileEditClient,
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
  const retention = useLocalReservationRetention(!sharedPreview);
  const profileEditPreview =
    import.meta.env.VITE_SHARED_PROFILE_EDIT_PREVIEW === "true";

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
              {profileEditPreview && <Link to="/profile/edit">Edit profile</Link>}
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
        {retention.error && <p role="alert">{retention.error}</p>}
        {(accountError || profilesError || signOutError) && (
          <p role="alert">
            {accountError || profilesError || signOutError}
          </p>
        )}
        {isLoaded && isSignedIn && accountLoading && (
          <p role="status">Loading your account…</p>
        )}
        {retention.checked ? <Routes>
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
                !isLoaded ? (
                  <p role="status">Loading authentication…</p>
                ) : !isSignedIn ? (
                  <section>
                    <h1>Dashboard</h1>
                    <p>Sign in to view your shared dashboard.</p>
                    <Link to="/login">Sign in</Link>
                  </section>
                ) : !userId ? (
                  <p role="alert">Could not identify your signed-in account.</p>
                ) : accountError ? (
                  <p>Shared dashboard is unavailable.</p>
                ) : accountLoading || currentAccount?.id !== userId ? (
                  <p role="status">Loading dashboard account…</p>
                ) : (
                  <SharedDashboard key={userId} client={bookingClient} account={currentAccount}
                    profiles={profiles} profilesLoading={profilesLoading} profilesError={profilesError}
                    reviewsEnabled={import.meta.env.VITE_SHARED_REVIEWS_PREVIEW === "true"}
                    ticketsEnabled={import.meta.env.VITE_SHARED_BOOKINGS_WRITE_PREVIEW === "true" &&
                      import.meta.env.VITE_SHARED_TICKETS_PREVIEW === "true"} />
                )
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
                  eventWritesEnabled={
                    Boolean(isSignedIn && !accountLoading &&
                      !accountError && currentAccount?.id === userId)
                  }
                  applicationsEnabled={
                    Boolean(isSignedIn && !accountLoading &&
                      !accountError && currentAccount?.id === userId &&
                      (currentAccount.accountType === "band" ||
                        currentAccount.accountType === "promoter"))
                  }
                  venueBookingsEnabled={
                    Boolean(isSignedIn && !accountLoading &&
                      !accountError && currentAccount?.id === userId &&
                      (currentAccount.accountType === "promoter" ||
                        currentAccount.accountType === "venue"))
                  }
                  writesEnabled={
                    sharedPreview &&
                    import.meta.env.VITE_SHARED_BOOKINGS_WRITE_PREVIEW === "true"
                  }
                  reviewsEnabled={
                    sharedPreview &&
                    import.meta.env.VITE_SHARED_REVIEWS_PREVIEW === "true"
                  }
                  ticketsEnabled={
                    sharedPreview &&
                    import.meta.env.VITE_SHARED_TICKETS_PREVIEW === "true"
                  }
                  currentAccount={
                    isSignedIn && !accountLoading &&
                    !accountError && currentAccount?.id === userId
                      ? currentAccount
                      : undefined
                  }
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
            element={<ProfilePage client={client} reviewClient={bookingClient}
              reviewsEnabled={sharedPreview && import.meta.env.VITE_SHARED_REVIEWS_PREVIEW === "true"}
              historyEnabled={sharedPreview && import.meta.env.VITE_SHARED_HISTORY_PREVIEW === "true"}
              availabilityEnabled={true}
              reviewsReady={Boolean(isLoaded && (!isSignedIn || userId))}
              profiles={profiles} />}
          />
          <Route
            path="/profile/edit"
            element={!profileEditPreview ? <p>Shared profile editing is not enabled.</p>
              : !isLoaded ? <p role="status">Loading authentication…</p>
                : !isSignedIn ? <p>Sign in to edit your profile.</p>
                  : !userId ? <p role="alert">Could not identify your signed-in account.</p>
                    : accountError ? <p>Profile editing is unavailable.</p>
                      : accountLoading || currentAccount?.id !== userId ? <p role="status">Loading your account…</p>
                        : <RemoteProfileEditPage key={userId} client={profileEditClient} account={currentAccount}
                            onSaved={() => handleAuthenticated()} />}
          />
          <Route
            path="*"
            element={<h1>Page not found</h1>}
          />
        </Routes> : <p role="status">Checking local reservations…</p>}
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
  const { getToken, isLoaded, isSignedIn, userId } = useAuth();
  const identity = isLoaded && isSignedIn && userId ? userId : undefined;
  const identityRef = useRef({ identity, generation: 0 });
  if (identityRef.current.identity !== identity) {
    identityRef.current = { identity, generation: identityRef.current.generation + 1 };
  }
  const generation = identityRef.current.generation;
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
  const profileEditClient = useMemo(
    () => createHasuraClient({
      endpoint,
      getAccessToken: async () => {
        if (!identity || identityRef.current.generation !== generation) {
          throw new Error("Your session changed. Sign in again before saving.");
        }
        const token = await getToken({ template: "hasura" });
        if (identityRef.current.generation !== generation) {
          throw new Error("Your session changed. Sign in again before saving.");
        }
        return token;
      },
      allowAnonymous: false,
    }),
    [endpoint, getToken, identity, generation],
  );

  return (
    <RemoteApplication
      client={client}
      bookingClient={bookingClient}
      profileEditClient={profileEditClient}
    />
  );
}

export { RemoteApp };
