import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { OAuth2Client } from "google-auth-library";
import { PublicClientApplication } from "@azure/msal-node";
import { api, fixtureEmail, googleScopes, microsoftScopes, providerFor, readPrivateEnv, saveMailbox } from "./mailbox.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const role = process.argv[2];
const redirect = "http://localhost:53682/callback";

try {
  const email = fixtureEmail(role);
  const provider = providerFor(email);
  const local = { ...readPrivateEnv(resolve(root, ".env.maestro.local"), false), ...process.env };
  const clientId = provider === "google" ? local.HARMONISE_MAIL_GOOGLE_CLIENT_ID : local.HARMONISE_MAIL_MICROSOFT_CLIENT_ID;
  const clientSecret = local.HARMONISE_MAIL_GOOGLE_CLIENT_SECRET;
  if (!clientId || (provider === "google" && !clientSecret)) {
    throw new Error("OAuth client configuration is missing; see native/README.md.");
  }
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const google = provider === "google" ? new OAuth2Client(clientId, clientSecret, redirect) : undefined;
  const microsoft = provider === "microsoft" ? new PublicClientApplication({
    auth: { clientId, authority: "https://login.microsoftonline.com/consumers" },
  }) : undefined;
  const url = google ? google.generateAuthUrl({
    access_type: "offline", prompt: "consent", scope: googleScopes, state,
    code_challenge_method: "S256", code_challenge: challenge,
  }) : await microsoft.getAuthCodeUrl({
    scopes: microsoftScopes, redirectUri: redirect, state,
    codeChallenge: challenge, codeChallengeMethod: "S256",
  });
  let server;
  const code = await new Promise((resolveCode, rejectCode) => {
    server = createServer((request, response) => {
      const callback = new URL(request.url, redirect);
      if (callback.pathname !== "/callback" || callback.searchParams.get("state") !== state) {
        response.writeHead(400).end("Invalid authorization response.");
        return;
      }
      const code = callback.searchParams.get("code");
      if (!code || callback.searchParams.has("error")) {
        response.writeHead(400).end("Authorization failed; return to the terminal.");
        rejectCode(new Error("Mailbox authorization was declined or failed."));
        return;
      }
      response.writeHead(200, { "Content-Type": "text/plain", "Cache-Control": "no-store" })
        .end("Authorization received. You may close this window.");
      resolveCode(code);
    });
    server.on("error", () => rejectCode(new Error("Could not start the local OAuth callback listener.")));
    server.listen(53682, "127.0.0.1", () => {
      console.log(`Authorize the ${role} fixture inbox in your browser:\n${url}`);
    });
    server.setTimeout(300000);
    const timer = setTimeout(() => rejectCode(new Error("Mailbox authorization timed out.")), 300000);
    server.on("close", () => clearTimeout(timer));
  }).finally(() => server?.close());
  if (google) {
    const { tokens } = await google.getToken({ code, codeVerifier: verifier, redirect_uri: redirect });
    if (!tokens.access_token || !tokens.refresh_token) throw new Error("Google did not issue offline mailbox access.");
    const profile = await api("https://gmail.googleapis.com/gmail/v1/users/me/profile", tokens.access_token);
    if (profile.emailAddress?.toLowerCase() !== email) throw new Error("The authorized Gmail account does not match the fixture.");
    saveMailbox(role, { provider, email, clientId, clientSecret, refreshToken: tokens.refresh_token });
  } else {
    const result = await microsoft.acquireTokenByCode({ code, codeVerifier: verifier, redirectUri: redirect, scopes: microsoftScopes });
    if (!result?.accessToken || !result.account?.homeAccountId) throw new Error("Microsoft did not issue mailbox access.");
    const profile = await api("https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName", result.accessToken);
    if (![profile.mail, profile.userPrincipalName].some((value) => value?.toLowerCase() === email)) {
      throw new Error("The authorized Microsoft account does not match the fixture.");
    }
    saveMailbox(role, { provider, email, clientId, accountId: result.account.homeAccountId,
      cache: microsoft.getTokenCache().serialize() });
  }
  console.log(`${role} mailbox authorized.`);
} catch (error) {
  const safeMessages = [
    "Choose band, promoter or venue.",
    "OAuth client configuration is missing; see native/README.md.",
    "Could not start the local OAuth callback listener.",
    "Mailbox authorization timed out.",
    "Mailbox authorization was declined or failed.",
    "Google did not issue offline mailbox access.",
    "The authorized Gmail account does not match the fixture.",
    "Microsoft did not issue mailbox access.",
    "The authorized Microsoft account does not match the fixture.",
  ];
  console.error(error instanceof Error && safeMessages.includes(error.message)
    ? error.message
    : "Mailbox authorization failed. Check the client registration and local configuration; see native/README.md.");
  process.exitCode = 1;
}
