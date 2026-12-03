import { useState } from "react";
import {
  BrowserRouter,
  Link,
  Route,
  Routes,
  useParams,
} from "react-router-dom";
import { View } from "react-native-web";

import { createAccountStore } from "../backend/components/accountStore/accountStore";
import { sampleProfiles } from "../shared.data";
import { AuthForm } from "./components/AuthForm/AuthForm";
import type { AuthSubmission } from "./components/AuthForm/AuthForm";
import { ProfileView } from "./components/ProfileView/ProfileView";
import "./styles.css";

const accountStore = createAccountStore(
  window.localStorage,
);

function HomePage() {
  return (
    <section>
      <p className="eyebrow">Independent live music</p>
      <h1>Good gigs start with good people.</h1>
      <p className="lead">
        Find your next collaborator in London's
        independent music scene.
      </p>

      <h2>On the scene</h2>
      <div className="profile-list">
        {sampleProfiles.map((profile) => (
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

function AuthPage({ mode }: { mode: "login" | "register" }) {
  const [notice, setNotice] = useState("");

  async function handleSubmit(data: AuthSubmission) {
    try {
      if (
        mode === "register" &&
        "accountType" in data &&
        "name" in data &&
        data.accountType !== undefined &&
        data.name !== undefined
      ) {
        const account = await accountStore.register({
          accountType: data.accountType,
          name: data.name,
          email: data.email,
          password: data.password,
        });

        setNotice(
          `Account created for ${account.name}.`,
        );
        return;
      }

      const account = await accountStore.login(
        data.email,
        data.password,
      );

      setNotice(
        account
          ? `Signed in as ${account.name}.`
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
  const profile = sampleProfiles.find(
    (item) => item.id === profileId,
  );

  if (!profile) {
    return <h1>Profile not found</h1>;
  }

  return <ProfileView profile={profile} />;
}

function App() {
  return (
    <BrowserRouter>
      <View className="app-shell">
        <header className="site-header">
          <Link className="brand" to="/">
            Backline
          </Link>
          <nav aria-label="Main navigation">
            <Link to="/register">Join</Link>
            <Link to="/login">Sign in</Link>
          </nav>
        </header>

        <main>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route
              path="/register"
              element={<AuthPage mode="register" />}
            />
            <Route
              path="/login"
              element={<AuthPage mode="login" />}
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

export { App };
