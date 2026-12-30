import { Button, colors, dashboardButtonHeight, themeStyles } from "./theme";
import { ClerkProvider, useAuth, useSignIn, useSignUp, useUser } from "@clerk/expo";
import { tokenCache } from "@clerk/expo/token-cache";
import { DarkTheme, NavigationContainer, StackActions, useNavigation } from "@react-navigation/native";
import type { NavigationContainerRef } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";

import type { AccountType, LocalAccount, Profile } from "../shared.types";
import { createNativeBackend } from "./backend";
import { checkResult, register, sendCode, signInWithPassword, verifyCode } from "./authFlow";
import { createLocalStoreAccess } from "./storage";
import { LocalStoresContext } from "./storageContext";
import { ProfileContext, ProfileScreen } from "./ProfileScreen";
import { EventsScreen } from "./EventsScreen";
import { ManageEventsScreen } from "./ManageEventsScreen";
import { ApplyScreen } from "./ApplyScreen";
import { ApplicationsScreen } from "./ApplicationsScreen";
import { BookingsScreen } from "./BookingsScreen";
import { BookingHistoryScreen } from "./BookingHistoryScreen";
import { VenueBookingsScreen } from "./VenueBookingsScreen";
import { DashboardScreen } from "./DashboardScreen";
import { BandGigsScreen } from "./BandGigsScreen";
import { PromoterGigsScreen } from "./PromoterGigsScreen";
import { TicketingScreen } from "./TicketingScreen";
import { ReviewsScreen } from "./ReviewsScreen";
import type { MainRoutes } from "./routes";
import { safeUrl } from "./safeUrl";
import androidLogo from "./assets/android-adaptive-icon.png";

const publishableKey = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;
const endpoint = process.env.EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT;
const testOnlySession = process.env.EXPO_PUBLIC_HARMONISE_TEST_SESSION_MODE;

type AuthRoutes = {
  SignIn: undefined;
  Register: undefined;
};

const AuthStack = createNativeStackNavigator<AuthRoutes>();
const MainStack = createNativeStackNavigator<MainRoutes>();

const navigationTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: colors.text,
    background: colors.background,
    card: colors.secondaryBackground,
    text: colors.text,
    border: colors.border,
    notification: colors.primary,
  },
};

const screenOptions = {
  headerStyle: { backgroundColor: colors.secondaryBackground },
  headerTintColor: colors.text,
  contentStyle: { backgroundColor: colors.background },
  statusBarStyle: "light" as const,
  navigationBarColor: colors.background,
  ...(Platform.OS === "android" ? { statusBarHidden: true, navigationBarHidden: true } : {}),
};

function errorMessage(error: unknown): string {
  if (typeof error === "object" && error !== null && "longMessage" in error &&
      typeof error.longMessage === "string" && error.longMessage) {
    return error.longMessage;
  }
  return error instanceof Error ? error.message : "The request could not be completed.";
}

function AuthScreen({ route, navigation }: NativeStackScreenProps<AuthRoutes>) {
  const { signIn } = useSignIn();
  const { signUp } = useSignUp();
  const [mode, setMode] = useState<"signin" | "register" | "email" | "device">(
    route.name === "Register" ? "register" : "signin",
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");
  const [type, setType] = useState<AccountType>();
  const [code, setCode] = useState("");
  const [message, setMessage] = useState("");
  const [messageIsError, setMessageIsError] = useState(false);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);

  async function run(action: () => Promise<void>): Promise<void> {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setMessage("");
    setMessageIsError(false);
    try {
      await action();
    } catch (error) {
      setMessageIsError(true);
      setMessage(errorMessage(error));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  async function submit(): Promise<void> {
    await run(async () => {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        throw new Error("Enter a valid email address.");
      }
      if (password.length < 8) {
        throw new Error("Password must be at least 8 characters.");
      }
      if (mode === "register") {
        if (!username.trim() || !type) {
          throw new Error("Add a username and choose an account type.");
        }
        const next = await register(signUp, {
          email: email.trim(), password, username: username.trim(), accountType: type,
        });
        if (next === "email") {
          setMode("email");
          setPassword("");
          await sendCode(signUp, signIn, "email");
          setMessage("Check your email for a verification code.");
        }
      } else {
        const next = await signInWithPassword(signIn, email.trim(), password);
        if (next === "device") {
          setMode("device");
          setPassword("");
          await sendCode(signUp, signIn, "device");
          setMessage("Check your email for a device verification code.");
        }
      }
    });
  }

  async function verify(): Promise<void> {
    await run(async () => {
      if (mode !== "email" && mode !== "device") return;
      if (!code.trim()) throw new Error("Enter the verification code.");
      await verifyCode(signUp, signIn, mode, code.trim());
    });
  }

  async function resend(): Promise<void> {
    await run(async () => {
      if (mode !== "email" && mode !== "device") return;
      await sendCode(signUp, signIn, mode);
      setMessage("A new verification code was sent.");
    });
  }

  async function startOver(): Promise<void> {
    await run(async () => {
      if (mode === "email") checkResult(await signUp.reset());
      if (mode === "device") checkResult(await signIn.reset());
      setCode("");
      setPassword("");
      setMode("signin");
      if (route.name === "Register") navigation.replace("SignIn");
    });
  }

  const verifying = mode === "email" || mode === "device";
  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={[styles.container, styles.authContainer]} keyboardShouldPersistTaps="handled">
      <View style={styles.logoContainer}>
        <Image source={androidLogo} accessibilityLabel="Harmonise logo" resizeMode="contain" style={styles.logo} />
      </View>
      {mode !== "signin" && (
        <Text style={[themeStyles.text, styles.title, mode === "register" && styles.joinTitle]}>
          {mode === "register" ? "Join Harmonise" : mode === "email" ? "Verify your email" : "Verify this device"}
        </Text>
      )}
      {verifying ? (
        <>
          <Text style={themeStyles.text}>Enter the code sent to your email address.</Text>
          <TextInput underlineColorAndroid="transparent" placeholderTextColor={colors.secondaryText} selectionColor={colors.primary}
            accessibilityLabel="Verification code"
            autoComplete="one-time-code"
            keyboardType="number-pad"
            onChangeText={setCode}
            style={[themeStyles.input, styles.input]}
            value={code}
          />
          <Button color={colors.primary} title="Verify" disabled={busy} onPress={() => void verify()} />
          <Button color={colors.card} title="Resend code" disabled={busy} onPress={() => void resend()} />
          <Button color={colors.card} title="Start over" disabled={busy} onPress={() => void startOver()} />
        </>
      ) : (
        <>
          {mode === "register" && (
            <>
              <Text style={themeStyles.text}>Username</Text>
              <TextInput underlineColorAndroid="transparent" placeholderTextColor={colors.secondaryText} selectionColor={colors.primary} accessibilityLabel="Username" onChangeText={setUsername} style={[themeStyles.input, styles.input]} value={username} />
              <View style={styles.roles}>
                {(["band", "promoter", "venue"] as const).map((role) => (
                  <Button color={colors.card} key={role} title={role} disabled={busy}
                    accessibilityState={{ selected: role === type }} onPress={() => setType(role)} />
                ))}
              </View>
            </>
          )}
          <Text style={themeStyles.text}>Email</Text>
          <TextInput underlineColorAndroid="transparent" placeholderTextColor={colors.secondaryText} selectionColor={colors.primary}
            accessibilityLabel="Email"
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            onChangeText={setEmail}
            style={[themeStyles.input, styles.input]}
            value={email}
          />
          <Text style={themeStyles.text}>Password</Text>
          <TextInput underlineColorAndroid="transparent" placeholderTextColor={colors.secondaryText} selectionColor={colors.primary}
            accessibilityLabel="Password"
            autoCapitalize="none"
            autoComplete={mode === "register" ? "new-password" : "current-password"}
            onChangeText={setPassword}
            secureTextEntry
            style={[themeStyles.input, styles.input]}
            value={password}
          />
          <Button color={colors.primary} title={mode === "register" ? "Join" : "Sign in"} disabled={busy} onPress={() => void submit()} />
          <Button color={colors.card}
            title={mode === "register" ? "Already registered? Log in" : "Join"}
            disabled={busy}
            onPress={() => {
              setMessage("");
              setPassword("");
              if (mode === "register") {
                navigation.replace("SignIn");
              } else {
                navigation.replace("Register");
              }
            }}
          />
        </>
      )}
      {busy && <ActivityIndicator color={colors.primary} accessibilityLabel="Loading" />}
      {!!message && <Text style={messageIsError ? themeStyles.error : themeStyles.success}
        accessibilityLiveRegion="polite">{message}</Text>}
    </ScrollView>
  );
}

function SignedInAccount({ endpoint, userId }: { endpoint: string; userId: string }) {
  const { getToken, signOut } = useAuth();
  const { isLoaded, user } = useUser();
  const navigation = useNavigation<NavigationContainerRef<MainRoutes>>();
  const insets = useSafeAreaInsets();
  const [account, setAccount] = useState<LocalAccount>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [signingOut, setSigningOut] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [eventsVersion, setEventsVersion] = useState(0);
  const [eventError, setEventError] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [profileFocused, setProfileFocused] = useState(false);
  const [headerImage, setHeaderImage] = useState<{
    accountId: string; accountType: AccountType; url: string; failed: boolean;
  }>();
  const getTokenRef = useRef(getToken);
  const accountRef = useRef(account);
  const sessionActive = useRef(false);
  const profileVersion = useRef(0);
  const localStores = useMemo(
    () => createLocalStoreAccess(userId, () => sessionActive.current),
    [userId],
  );
  const backend = useMemo(() => createNativeBackend({
    endpoint,
    userId,
    getToken: (options) => getTokenRef.current(options),
    isSessionActive: () => sessionActive.current,
    testOnlySession: testOnlySession === "true",
    getApprovedSession: testOnlySession === "true"
      ? () => NativeModules.HarmoniseControlledSession.getApprovedSession()
      : undefined,
  }), [endpoint, userId]);
  getTokenRef.current = getToken;
  accountRef.current = account;
  const email = user?.primaryEmailAddress?.emailAddress ?? user?.emailAddresses[0]?.emailAddress;
  const firstName = user?.firstName ?? null;
  const metadataType = user?.unsafeMetadata?.accountType;
  const metadataUsername = user?.unsafeMetadata?.username;
  const metadataName = user?.unsafeMetadata?.name;
  const topBuffer = Math.max(insets.top, 32);

  useEffect(() => {
    if (!isLoaded) return;
    if (!user || user.id !== userId) {
      setLoading(false);
      setError("Could not load the signed-in Clerk user.");
      return;
    }
    let active = true;
    sessionActive.current = true;
    setLoading(true);
    setError("");
    void backend.loadAccount({
      id: userId,
      email,
      firstName,
      metadata: { accountType: metadataType, username: metadataUsername, name: metadataName },
    }).then((result) => {
      if (active) setAccount(result);
    }).catch((cause: unknown) => {
      if (active) setError(errorMessage(cause));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
      sessionActive.current = false;
    };
  }, [backend, userId, isLoaded, user?.id, email, firstName, metadataType, metadataUsername, metadataName, attempt]);

  const onProfileChanged = useCallback((profile: Profile) => {
    if (!sessionActive.current || profile.id !== accountRef.current?.id ||
      profile.accountType !== accountRef.current.accountType) return;
    profileVersion.current += 1;
    setHeaderImage({ accountId: profile.id, accountType: profile.accountType, url: profile.profileImage, failed: false });
  }, []);

  useEffect(() => {
    if (!account) return;
    const accountId = account.id;
    const accountType = account.accountType;
    const version = ++profileVersion.current;
    let active = true;
    setHeaderImage(undefined);
    void backend.getOwnProfile().then((profile) => {
      if (!active || version !== profileVersion.current) return;
      if (!profile) throw new Error("Your profile could not be found.");
      if (profile.id !== accountId || profile.accountType !== accountType) {
        throw new Error("The profile does not match your account.");
      }
      setHeaderImage({ accountId, accountType, url: profile.profileImage, failed: false });
    }).catch((cause: unknown) => {
      if (active && version === profileVersion.current) {
        console.warn("Could not load the profile image.", cause);
        setHeaderImage({ accountId, accountType, url: "", failed: true });
      }
    });
    return () => { active = false; };
  }, [account?.id, account?.accountType, backend]);

  async function logout(): Promise<void> {
    sessionActive.current = false;
    setSigningOut(true);
    setError("");
    try {
      await signOut();
    } catch (cause) {
      sessionActive.current = true;
      setError(errorMessage(cause));
    } finally {
      setSigningOut(false);
    }
  }

  const currentHeaderImage = headerImage && headerImage.accountId === account?.id && headerImage.accountType === account?.accountType
    ? headerImage : undefined;

  return (
    <LocalStoresContext.Provider value={localStores}>
      <ProfileContext.Provider value={{ backend, account, onProfileChanged }}>
        <View style={styles.app}>
          <View style={[styles.accountHeader, { paddingTop: topBuffer }]} accessibilityLabel="Account header">
            <View style={styles.accountRow}>
              <View style={styles.accountSide}>
                <Pressable accessibilityRole="button" accessibilityLabel="Account menu"
                  accessibilityState={{ expanded: menuOpen }} onPress={() => setMenuOpen((open) => !open)}
                  style={styles.accountIconButton}>
                  <Image source={androidLogo} style={styles.accountIcon} resizeMode="contain" />
                </Pressable>
              </View>
              <View style={styles.accountCentre}>
                {(!isLoaded || loading) && <ActivityIndicator color={colors.primary} accessibilityLabel="Loading account" />}
                {account && <Text style={[themeStyles.text, styles.accountName]} numberOfLines={1}>
                  {account.username}
                </Text>}
              </View>
              <View style={styles.accountSide}>
                <Pressable accessibilityRole="button" accessibilityLabel={profileFocused ? "Dashboard" : "Profile"}
                  accessibilityHint={profileFocused ? "Go to dashboard." :
                    currentHeaderImage?.failed || (currentHeaderImage?.url && !safeUrl(currentHeaderImage.url))
                      ? "Profile image unavailable. Open your profile." : "Open your profile."}
                  accessibilityState={{ disabled: !account }} disabled={!account} style={styles.headerButton} onPress={() => {
                    setMenuOpen(false);
                    if (profileFocused) {
                      navigation.dispatch(StackActions.popTo("Dashboard"));
                    } else {
                      navigation.navigate("Profiles");
                    }
                  }}>
                  {profileFocused ? <View style={styles.dashboardIcon} testID="dashboard-icon">
                    {[0, 1, 2, 3].map((cell) => <View key={cell} style={styles.dashboardIconCell} />)}
                  </View> : currentHeaderImage && !currentHeaderImage.failed && safeUrl(currentHeaderImage.url)
                    ? <Image source={{ uri: currentHeaderImage.url }} style={styles.headerImage} resizeMode="cover"
                      testID="header-profile-image" onError={() => {
                        console.warn("Could not load the profile image.");
                        setHeaderImage((current) => current?.accountId === currentHeaderImage.accountId &&
                          current.accountType === currentHeaderImage.accountType && current.url === currentHeaderImage.url
                          ? { ...current, failed: true } : current);
                      }} />
                    : <View style={styles.profilePlaceholder} testID="profile-placeholder">
                      <View style={styles.profilePlaceholderHead} />
                      <View style={styles.profilePlaceholderBody} />
                    </View>}
                </Pressable>
              </View>
            </View>
            {!!error && <Text style={themeStyles.error} accessibilityLiveRegion="polite">{error}</Text>}
            {!!error && !account && <Button color={colors.card} title="Retry account loading" style={themeStyles.dashboardButton}
              fitText onPress={() => setAttempt((value) => value + 1)} />}
            {!!eventError && <>
              <Text style={themeStyles.error} accessibilityLiveRegion="polite">{eventError}</Text>
              <Button color={colors.primary} title="Dismiss marketplace error" style={themeStyles.dashboardButton}
                fitText onPress={() => setEventError("")} />
            </>}
          </View>
          <MainStack.Navigator screenOptions={screenOptions}>
            <MainStack.Screen name="Dashboard" options={{ headerShown: false }}
              listeners={{ focus: () => setProfileFocused(false) }}>
              {(props) => <DashboardScreen
                account={account}
                backend={backend}
                refreshVersion={eventsVersion}
                onReviews={() => props.navigation.navigate("Reviews")}
                renderContent={(section, active) => {
                  const accountId = account?.id;
                  const accountType = account?.accountType;
                  const isCurrentAccount = () => sessionActive.current && !!accountId &&
                    accountRef.current?.id === accountId && accountRef.current.accountType === accountType;
                  const onMarketplaceChanged = () => {
                    if (isCurrentAccount()) setEventsVersion((value) => value + 1);
                  };
                  const onMutationError = (message: string) => {
                    if (isCurrentAccount()) setEventError(message);
                  };
                  if (section === "gigs") {
                    if (accountType === "band") return <BandGigsScreen key={`${accountId}:${accountType}`}
                      account={account} backend={backend} active={active} refreshVersion={eventsVersion}
                      onViewBookings={() => props.navigation.navigate("Bookings")}
                      onMarketplaceChanged={onMarketplaceChanged} onMutationError={onMutationError} />;
                    if (accountType === "promoter") return <PromoterGigsScreen key={`${accountId}:${accountType}`}
                      account={account} backend={backend} active={active} refreshVersion={eventsVersion}
                      onMarketplaceChanged={() => { if (isCurrentAccount()) { setEventError(""); onMarketplaceChanged(); } }}
                      onMutationError={onMutationError} />;
                    return <EventsScreen account={account} backend={backend}
                      refreshVersion={eventsVersion} active={active}
                      onManageEvents={() => props.navigation.navigate("ManageEvents")}
                      onApply={(eventId, slotId) => props.navigation.navigate("Apply", { eventId, slotId })} />;
                  }
                  if (account?.accountType === "venue") return <VenueBookingsScreen
                    key={`${account.id}:${account.accountType}`} account={account} backend={backend}
                    active={active} refreshVersion={eventsVersion}
                    onMarketplaceChanged={onMarketplaceChanged} onMutationError={onMutationError} />;
                  return <ApplicationsScreen key={`${account?.id}:${account?.accountType}`} account={account}
                    marketplace={backend.marketplace} active={active} view={section}
                    onMutationError={onMutationError} onMarketplaceChanged={onMarketplaceChanged}
                    onViewBookings={() => props.navigation.navigate("Bookings")} />;
                }}
              />}
            </MainStack.Screen>
            <MainStack.Screen name="Profiles" component={ProfileScreen} options={{ headerShown: false }}
              listeners={{ focus: () => setProfileFocused(true), blur: () => setProfileFocused(false) }} />
            <MainStack.Screen name="Events" options={{ title: "" }}>
              {({ navigation }) => <EventsScreen account={account} backend={backend} refreshVersion={eventsVersion}
                onManageEvents={() => navigation.navigate("ManageEvents")}
                onApply={(eventId, slotId) => navigation.navigate("Apply", { eventId, slotId })} />}
            </MainStack.Screen>
            <MainStack.Screen name="ManageEvents">
              {({ route, navigation }) => {
                const accountId = account?.id;
                const role = account?.accountType;
                const isCurrentAccount = () => sessionActive.current && !!accountId &&
                  accountRef.current?.id === accountId && accountRef.current.accountType === role;
                return <ManageEventsScreen key={`${accountId}:${role}:${route.params?.eventId ?? (route.params?.create ? "create" : "all")}`}
                  account={account} marketplace={backend.marketplace}
                  eventId={route.params?.eventId} startCreating={route.params?.create}
                  onSaveFailed={(message) => { if (isCurrentAccount()) setEventError(message); }}
                  onViewApplications={(eventId, view) => {
                    if (isCurrentAccount()) navigation.navigate("Applications", { eventId, view });
                  }}
                  onViewBookings={(eventId) => { if (isCurrentAccount()) navigation.navigate("Bookings", { eventId }); }}
                  onEventChanged={() => { if (isCurrentAccount()) { setEventError(""); setEventsVersion((value) => value + 1); } }} />;
              }}
            </MainStack.Screen>
            <MainStack.Screen name="Applications">
              {({ navigation, route }) => {
                const accountId = account?.id;
                const role = account?.accountType;
                const isCurrentAccount = () => sessionActive.current && !!accountId &&
                  accountRef.current?.id === accountId && accountRef.current.accountType === role;
                return <ApplicationsScreen key={`${accountId}:${role}`} account={account} marketplace={backend.marketplace}
                  view={route.params?.view} eventId={route.params?.eventId}
                  onMutationError={(message) => { if (isCurrentAccount()) setEventError(message); }}
                  onMarketplaceChanged={() => { if (isCurrentAccount()) setEventsVersion((value) => value + 1); }}
                  onViewBookings={() => navigation.navigate("Bookings", route.params?.eventId ? { eventId: route.params.eventId } : undefined)} />;
              }}
            </MainStack.Screen>
            <MainStack.Screen name="Apply" options={{ headerShown: false }}
              listeners={{ focus: () => setProfileFocused(false) }}>
              {({ route, navigation }) => <ApplyScreen key={`${account?.id}:${route.params.eventId}:${route.params.slotId}`}
                account={account} marketplace={backend.marketplace} eventId={route.params.eventId}
                slotId={route.params.slotId} onMutationError={setEventError}
                onMarketplaceChanged={() => setEventsVersion((value) => value + 1)} onCancel={() => navigation.goBack()} />}
            </MainStack.Screen>
            <MainStack.Screen name="Bookings">
              {({ route }) => <BookingsScreen key={account?.id} account={account} backend={backend}
                eventId={route.params?.eventId} refreshVersion={eventsVersion} />}
            </MainStack.Screen>
            <MainStack.Screen name="BookingHistory" options={{ title: "Booking history" }}>
              {() => <BookingHistoryScreen key={`${account?.id}:${account?.accountType}`} account={account}
                backend={backend} refreshVersion={eventsVersion} />}
            </MainStack.Screen>
            <MainStack.Screen name="VenueBookings" options={{ title: "Venue bookings" }}>
              {() => <VenueBookingsScreen key={`${account?.id}:${account?.accountType}`} account={account} backend={backend}
                refreshVersion={eventsVersion} onMarketplaceChanged={() => setEventsVersion((value) => value + 1)}
                onMutationError={setEventError} />}
            </MainStack.Screen>
            <MainStack.Screen name="Ticketing">
              {({ route }) => <TicketingScreen key={`${account?.id}:${account?.accountType}`}
                account={account} backend={backend} eventId={route.params?.eventId}
                refreshVersion={eventsVersion} />}
            </MainStack.Screen>
            <MainStack.Screen name="Reviews">
              {() => <ReviewsScreen key={`${account?.id}:${account?.accountType}`}
                account={account} backend={backend} refreshVersion={eventsVersion} />}
            </MainStack.Screen>
          </MainStack.Navigator>
          {menuOpen && <View style={styles.menuOverlay} pointerEvents="box-none">
            <Pressable style={styles.menuBackdrop} accessibilityRole="button" accessibilityLabel="Close account menu"
              onPress={() => setMenuOpen(false)} />
            <View style={[styles.accountMenu, { top: topBuffer + dashboardButtonHeight + 4 }]}>
              <Button color={colors.card} title="Sign out" disabled={signingOut} style={themeStyles.dashboardButton}
                fitText onPress={() => void logout()} />
            </View>
          </View>}
        </View>
      </ProfileContext.Provider>
    </LocalStoresContext.Provider>
  );
}

function AuthenticatedApp({ endpoint }: { endpoint: string }) {
  const { isLoaded, isSignedIn, userId, sessionId } = useAuth();
  useEffect(() => {
    if (testOnlySession !== "true") return;
    const bridge = NativeModules.HarmoniseControlledSession as
      { setSession: (user: string | null, session: string | null) => void } | undefined;
    if (!bridge) return;
    bridge.setSession(isLoaded && isSignedIn ? userId ?? null : null,
      isLoaded && isSignedIn ? sessionId ?? null : null);
    return () => bridge.setSession(null, null);
  }, [isLoaded, isSignedIn, userId, sessionId]);
  if (testOnlySession === "true" && !NativeModules.HarmoniseControlledSession) {
    return <View style={styles.container}><Text>Controlled test session support is unavailable.</Text></View>;
  }
  if (!isLoaded) {
    return <View style={styles.container}><ActivityIndicator color={colors.primary} accessibilityLabel="Loading authentication" /></View>;
  }
  if (isSignedIn && userId) {
    return (
      <NavigationContainer key={`${userId}:${sessionId}`} theme={navigationTheme}>
        <SafeAreaProvider><SignedInAccount endpoint={endpoint} userId={userId} /></SafeAreaProvider>
      </NavigationContainer>
    );
  }
  if (isSignedIn) {
    return <View style={styles.container}><Text style={themeStyles.error}>Could not identify your signed-in account.</Text></View>;
  }
  return (
    <NavigationContainer key="signed-out" theme={navigationTheme}>
      <AuthStack.Navigator screenOptions={{ ...screenOptions, headerShown: false }}>
        <AuthStack.Screen name="SignIn" component={AuthScreen} />
        <AuthStack.Screen name="Register" component={AuthScreen} />
      </AuthStack.Navigator>
    </NavigationContainer>
  );
}

export default function App() {
  if (!publishableKey || !endpoint) {
    return (
      <View style={styles.container}>
        <Text style={themeStyles.error}>Set EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY and EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT in native/.env.local.</Text>
      </View>
    );
  }
  if (testOnlySession && testOnlySession !== "true" && testOnlySession !== "false") {
    return <View style={styles.container}><Text style={themeStyles.error}>Invalid EXPO_PUBLIC_HARMONISE_TEST_SESSION_MODE.</Text></View>;
  }
  return (
    <ClerkProvider publishableKey={publishableKey} tokenCache={tokenCache}>
      <AuthenticatedApp endpoint={endpoint} />
    </ClerkProvider>
  );
}

const styles = StyleSheet.create({
  app: { flex: 1, backgroundColor: colors.background },
  accountHeader: { backgroundColor: colors.background, paddingHorizontal: 16 },
  accountRow: { flexDirection: "row", alignItems: "center", minHeight: dashboardButtonHeight },
  accountSide: { width: dashboardButtonHeight },
  accountCentre: { flex: 1, minWidth: 0, alignItems: "center" },
  accountIconButton: { width: dashboardButtonHeight, height: dashboardButtonHeight, alignItems: "center", justifyContent: "center" },
  headerButton: { width: dashboardButtonHeight, height: dashboardButtonHeight, backgroundColor: colors.card,
    borderRadius: 4, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  headerImage: { width: "100%", height: "100%" },
  profilePlaceholder: { alignItems: "center", justifyContent: "center", gap: 3 },
  profilePlaceholderHead: { width: 13, height: 13, borderRadius: 7, backgroundColor: colors.secondaryText },
  profilePlaceholderBody: { width: 24, height: 13, borderTopLeftRadius: 12, borderTopRightRadius: 12,
    backgroundColor: colors.secondaryText },
  dashboardIcon: { width: 23, height: 23, flexDirection: "row", flexWrap: "wrap", gap: 3 },
  dashboardIconCell: { width: 10, height: 10, backgroundColor: colors.text, borderRadius: 1 },
  accountIcon: { width: 40, height: 40 },
  accountName: { textAlign: "center" },
  menuOverlay: { position: "absolute", top: 0, bottom: 0, left: 0, right: 0, zIndex: 1 },
  menuBackdrop: { position: "absolute", top: 0, bottom: 0, left: 0, right: 0 },
  accountMenu: { position: "absolute", left: 16, width: 220, maxWidth: "90%", padding: 12, gap: 8,
    backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, borderRadius: 8, elevation: 8 },
  container: { flexGrow: 1, backgroundColor: colors.background, padding: 24, paddingTop: 64, gap: 12, justifyContent: "center" },
  authContainer: { justifyContent: "flex-start" },
  logoContainer: { width: 220, maxWidth: "100%", aspectRatio: 1, alignSelf: "center", marginBottom: 8 },
  logo: { width: "100%", height: "100%" },
  title: { fontSize: 24, fontWeight: "bold" },
  joinTitle: { textAlign: "center" },
  input: { borderWidth: 1, borderColor: colors.secondaryText, borderRadius: 4, padding: 10 },
  roles: { flexDirection: "row", justifyContent: "space-between" },
});
