import { useState } from "react";
import {
  BrowserRouter,
  Link,
  Route,
  Routes,
  useParams,
} from "react-router-dom";
import { View } from "react-native-web";

import { sampleProfiles } from "../shared.data";
import { AuthForm } from "./components/AuthForm/AuthForm";
import { ProfileView } from "./components/ProfileView/ProfileView";
import "./styles.css";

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

  return (
    <section className="auth-page">
      <AuthForm
        mode={mode}
        onSubmit={() =>
          setNotice(
            "Account authentication is not connected yet.",
          )
        }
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
