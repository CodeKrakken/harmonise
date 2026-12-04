import { useState } from "react";
import {
  BrowserRouter,
  Link,
  Route,
  Routes,
  useNavigate,
  useParams,
} from "react-router-dom";
import { View } from "react-native-web";

import { createAccountStore } from "../backend/components/accountStore/accountStore";
import {
  createBasicProfile,
  createProfileStore,
} from "../backend/components/profileStore/profileStore";
import { createReviewStore } from "../backend/components/reviewStore/reviewStore";
import { sampleProfiles } from "../shared.data";
import type { LocalAccount, Profile } from "../shared.types";
import { Dashboard } from "./components/Dashboard/Dashboard";
import { AuthForm } from "./components/AuthForm/AuthForm";
import type { AuthSubmission } from "./components/AuthForm/AuthForm";
import { EventsPage } from "./components/EventsPage/EventsPage";
import { ProfileView } from "./components/ProfileView/ProfileView";
import { RemoteApp } from "./RemoteApp";
import "./styles.css";

const accountStore = createAccountStore(
  window.localStorage,
);
const profileStore = createProfileStore(
  window.localStorage,
);
const reviewStore = createReviewStore(
  window.localStorage,
);

function getProfiles(): Profile[] {
  const profiles = profileStore.getAll();
  const sampleProfileIds = new Set(
    sampleProfiles.map((profile) => profile.id),
  );
  const containsStoredSamples = profiles.some(
    (profile) => sampleProfileIds.has(profile.id),
  );

  if (containsStoredSamples) {
    sampleProfileIds.forEach((id) => profileStore.remove(id));
  }

  const userProfiles = containsStoredSamples
    ? profileStore.getAll()
    : profiles;
  const placeholderCount = Math.max(
    0,
    sampleProfiles.length - userProfiles.length,
  );
  const placeholders = sampleProfiles
    .filter(
      (sample) =>
        !userProfiles.some(
          (profile) => profile.id === sample.id,
        ),
    )
    .slice(0, placeholderCount);

  return [...userProfiles, ...placeholders];
}

function ensureProfile(account: LocalAccount): void {
  if (!profileStore.getById(account.id)) {
    profileStore.save(createBasicProfile(account));
  }
}

function HomePage() {
  const profiles = getProfiles();

  return (
    <section>
      <p className="eyebrow"></p>
      <h1></h1>
      <p className="lead"></p>

      <h2></h2>
      <div className="profile-list">
        {profiles.map((profile) => (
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

type AuthPageProps = {
  mode: "login" | "register";
  onAuthenticated: (account: LocalAccount) => void;
};

function AuthPage({
  mode,
  onAuthenticated,
}: AuthPageProps) {
  const [notice, setNotice] = useState("");

  async function handleSubmit(data: AuthSubmission) {
    try {
      if (
        mode === "register" &&
        "accountType" in data &&
        "username" in data &&
        data.accountType !== undefined &&
        data.username !== undefined
      ) {
        const account = await accountStore.register({
          accountType: data.accountType,
          username: data.username,
          email: data.email,
          password: data.password,
        });
        ensureProfile(account);

        setNotice(
          `Account created for ${account.username}.`,
        );
        return;
      }

      const account = await accountStore.login(
        data.email,
        data.password,
      );

      if (account) {
        ensureProfile(account);
        accountStore.setCurrentAccount(account.id);
        onAuthenticated(account);
      }

      setNotice(
        account
          ? `Signed in as ${account.username}.`
          : "Email or password is incorrect.",
      );
    } catch (error) {
      setNotice(
        String(error).replace(/^Error: /, ""),
      );
    }
  }

  return (
    <section className="auth-page">
      <AuthForm
        mode={mode}
        onSubmit={handleSubmit}
      />
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}

function ProfilePage() {
  const { profileId } = useParams();
  const navigate = useNavigate();
  const profile = getProfiles().find(
    (item) => item.id === profileId,
  );

  if (!profile) {
    return <h1>Profile not found</h1>;
  }

  const reviews = reviewStore.getForProfile(profile.id);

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
      <ProfileView
        profile={{
          ...profile,
          reputation: reviewStore.getReputationFor(profile.id),
        }}
        reviews={reviews}
      />
    </section>
  );
}

function DemoApp() {
  const [currentAccount, setCurrentAccount] =
    useState(() => accountStore.getCurrentAccount());

  function signOut() {
    accountStore.clearCurrentAccount();
    setCurrentAccount(undefined);
  }

  return (
    <BrowserRouter>
      <View className="app-shell">
        <header
          className="site-header"
          style={{ display: "flex", gap: "1rem", flexDirection: "column" }}
        >
          <Link className="brand" to="/">
            Harmonise
          </Link>
          <nav
            aria-label="Main navigation"
            style={{ display: "flex", gap: "1rem", flexDirection: "row" }}
          >
            <Link to="/events">Events</Link>
            {currentAccount ? (
              <>
                <Link to="/dashboard">Dashboard</Link>
                <span>
                  {currentAccount.username}
                </span>
                <button
                  type="button"
                  onClick={signOut}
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
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route
              path="/dashboard"
              element={
                <Dashboard currentAccount={currentAccount} />
              }
            />
            <Route
              path="/events"
              element={
                <EventsPage
                  currentAccount={currentAccount}
                />
              }
            />
            <Route
              path="/register"
              element={
                <AuthPage
                  mode="register"
                  onAuthenticated={setCurrentAccount}
                />
              }
            />
            <Route
              path="/login"
              element={
                <AuthPage
                  mode="login"
                  onAuthenticated={setCurrentAccount}
                />
              }
            />
            <Route
              path="/profiles/:profileId"
              element={<ProfilePage />}
            />
            <Route
              path="*"
              element={<h1>Page not found</h1>}
            />
          </Routes>
        </main>
      </View>
    </BrowserRouter>
  );
}

function App() {
  if (
    import.meta.env.MODE === "test" ||
    import.meta.env.VITE_DEMO_MODE === "true"
  ) {
    return <DemoApp />;
  }

  return <RemoteApp />;
}

export { App };
