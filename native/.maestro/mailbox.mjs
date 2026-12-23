import { existsSync, lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { OAuth2Client } from "google-auth-library";
import { PublicClientApplication } from "@azure/msal-node";

const directory = dirname(fileURLToPath(import.meta.url));
const root = resolve(directory, "..");
const roles = ["band", "promoter", "venue"];
export const googleScopes = ["https://www.googleapis.com/auth/gmail.readonly"];
export const microsoftScopes = ["offline_access", "User.Read", "Mail.Read"];
export class MailboxTimeoutError extends Error {}
const googleClients = new WeakMap();

function assertPrivate(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & 0o077) !== 0 ||
      (typeof process.getuid === "function" && stat.uid !== process.getuid())) {
    throw new Error("Mailbox configuration must be an owner-only regular file.");
  }
}

export function readPrivateEnv(path, required = true) {
  if (!existsSync(path)) {
    if (required) throw new Error("A required private configuration file is missing.");
    return {};
  }
  assertPrivate(path);
  return parseEnv(readFileSync(path, "utf8"));
}

export function fixtureEmail(role) {
  if (!roles.includes(role)) throw new Error("Choose band, promoter or venue.");
  const fixture = readPrivateEnv(resolve(root, "../frontend/.env.test.local"));
  const email = fixture[`HARMONISE_TEST_${role.toUpperCase()}_EMAIL`];
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error(`Missing ${role} fixture email.`);
  return email.toLowerCase();
}

export function providerFor(email) {
  const domain = email.split("@")[1]?.toLowerCase();
  if (["gmail.com", "googlemail.com"].includes(domain)) return "google";
  if (["hotmail.com", "outlook.com", "live.com"].includes(domain)) return "microsoft";
  throw new Error("The fixture email is not a supported Gmail or Microsoft personal account.");
}

function tokenPath(role) {
  if (!roles.includes(role)) throw new Error("Invalid mailbox role.");
  return resolve(root, `.env.maestro-oauth-${role}.local`);
}

export function saveMailbox(role, data) {
  const path = tokenPath(role);
  if (existsSync(path)) assertPrivate(path);
  const temporary = `${path}.${randomBytes(12).toString("hex")}.tmp`;
  let created = false;
  try {
    writeFileSync(temporary, JSON.stringify(data), { mode: 0o600, flag: "wx" });
    created = true;
    renameSync(temporary, path);
  } finally {
    if (created && existsSync(temporary)) unlinkSync(temporary);
  }
}

export function loadMailbox(role, email) {
  const path = tokenPath(role);
  if (!existsSync(path)) throw new Error(`Mailbox authorization is missing for ${role}; see native/README.md.`);
  assertPrivate(path);
  let data;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error(`Mailbox authorization is invalid for ${role}; reauthorize it.`);
  }
  if (!data || typeof data !== "object" || data.email !== email || data.provider !== providerFor(email) || !data.clientId ||
      (data.provider === "google" && (!data.clientSecret || !data.refreshToken)) ||
      (data.provider === "microsoft" && (!data.cache || !data.accountId))) {
    throw new Error(`Mailbox authorization does not match the ${role} fixture.`);
  }
  return data;
}

export async function api(url, token, options = {}) {
  let response;
  try {
    response = await fetch(url, {
      headers: { authorization: `Bearer ${token}`, ...options.headers },
      redirect: "error", signal: AbortSignal.timeout(15000),
    });
  } catch {
    const error = new Error("Mailbox API request failed due to a network or timeout error.");
    error.retryable = true;
    throw error;
  }
  if (!response.ok) {
    const error = new Error(`Mailbox API request failed (HTTP ${response.status}).`);
    error.retryable = response.status === 429 || response.status >= 500;
    throw error;
  }
  try {
    return await response.json();
  } catch {
    throw new Error("Mailbox API returned an invalid response.");
  }
}

export async function accessToken(role, data) {
  try {
    if (data.provider === "google") {
      let client = googleClients.get(data);
      if (!client) {
        client = new OAuth2Client(data.clientId, data.clientSecret);
        client.setCredentials({ refresh_token: data.refreshToken });
        client.on("tokens", (tokens) => {
          if (tokens.refresh_token && tokens.refresh_token !== data.refreshToken) {
            data.refreshToken = tokens.refresh_token;
            saveMailbox(role, data);
          }
        });
        googleClients.set(data, client);
      }
      const result = await client.getAccessToken();
      if (!result.token) throw new Error("Google mailbox authorization needs renewal.");
      return result.token;
    }
    const app = new PublicClientApplication({
      auth: { clientId: data.clientId, authority: "https://login.microsoftonline.com/consumers" },
    });
    const cache = app.getTokenCache();
    cache.deserialize(data.cache);
    const account = await cache.getAccountByHomeId(data.accountId);
    if (!account) throw new Error("Microsoft mailbox authorization needs renewal.");
    const result = await app.acquireTokenSilent({ account, scopes: microsoftScopes });
    if (!result?.accessToken) throw new Error("Microsoft mailbox authorization needs renewal.");
    const next = cache.serialize();
    if (next !== data.cache) {
      data.cache = next;
      saveMailbox(role, data);
    }
    return result.accessToken;
  } catch (cause) {
    const error = new Error(`Mailbox authorization failed for ${role}; reauthorize it if necessary.`);
    error.retryable = ["ETIMEDOUT", "ECONNRESET", "ENOTFOUND", "EAI_AGAIN"].includes(cause?.code) ||
      cause?.response?.status === 429 || cause?.response?.status >= 500;
    throw error;
  }
}

export async function verifyMailbox(role, email, data, dependencies = {}) {
  const token = await (dependencies.getToken ?? accessToken)(role, data);
  const request = dependencies.request ?? api;
  if (data.provider === "google") {
    const profile = await request("https://gmail.googleapis.com/gmail/v1/users/me/profile", token);
    if (profile.emailAddress?.toLowerCase() !== email) throw new Error(`The ${role} Gmail account does not match its fixture.`);
    await request("https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=1", token);
  } else {
    const profile = await request("https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName", token);
    if (![profile.mail, profile.userPrincipalName].some((value) => value?.toLowerCase() === email)) {
      throw new Error(`The ${role} Microsoft account does not match its fixture.`);
    }
    await request("https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?$top=1&$select=id", token);
  }
}

function header(headers, name) {
  return (headers ?? []).filter((item) => item.name?.toLowerCase() === name).map((item) => item.value).join(", ");
}

function hasAddress(value, email) {
  return value.split(",").some((part) => {
    const address = part.match(/<([^<>]+)>/)?.[1] ?? part.trim();
    return address.toLowerCase() === email;
  });
}

function gmailBody(part) {
  const body = ["text/plain", "text/html"].includes(part?.mimeType) && part.body?.data
    ? Buffer.from(part.body.data, "base64url").toString("utf8") : "";
  return `${body} ${(part?.parts ?? []).map(gmailBody).join(" ")}`;
}

export function extractCode(subject, body) {
  if (!/verif|sign.?in|device/i.test(`${subject} ${body}`)) return undefined;
  const text = body.replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ").replace(/&nbsp;|&#160;/gi, " ");
  const codes = [...new Set(text.match(/(?<!\d)\d{6}(?!\d)/g) ?? [])];
  return codes.length === 1 ? codes[0] : undefined;
}

export function gmailCandidate(message, email, sender, after) {
  const headers = message.payload?.headers;
  const sent = Date.parse(header(headers, "date"));
  if (!Number.isFinite(Number(message.internalDate)) || Number(message.internalDate) < after ||
      !Number.isFinite(sent) || sent < Math.floor(after / 1000) * 1000 ||
      !hasAddress(header(headers, "to"), email) || !hasAddress(header(headers, "from"), sender)) return undefined;
  return extractCode(header(headers, "subject"), gmailBody(message.payload));
}

export function microsoftCandidate(message, email, sender, after) {
  if (!Number.isFinite(Date.parse(message.receivedDateTime)) || Date.parse(message.receivedDateTime) < after ||
      !Number.isFinite(Date.parse(message.sentDateTime)) ||
      Date.parse(message.sentDateTime) < Math.floor(after / 1000) * 1000 ||
      message.from?.emailAddress?.address?.toLowerCase() !== sender ||
      !message.toRecipients?.some((item) => item.emailAddress?.address?.toLowerCase() === email)) return undefined;
  return extractCode(message.subject ?? "", message.body?.content ?? "");
}

export async function pollCode(role, email, data, sender, after, timeout = 120000, dependencies = {}) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sender)) throw new Error("Configure the exact Clerk verification sender address.");
  const deadline = Date.now() + timeout;
  const getToken = dependencies.getToken ?? accessToken;
  const request = dependencies.request ?? api;
  const wait = dependencies.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const excludedCodes = dependencies.excludedCodes ?? new Set();
  while (Date.now() < deadline) {
    try {
      const token = await getToken(role, data);
      const candidates = new Set();
      if (data.provider === "google") {
        const query = new URLSearchParams({ q: `from:${sender} to:${email} after:${Math.floor(after / 1000) - 1}`, maxResults: "50" });
        const list = await request(`https://gmail.googleapis.com/gmail/v1/users/me/messages?${query}`, token);
        if (list.nextPageToken) throw new Error("Too many recent mailbox messages to identify the verification email safely.");
        for (const item of list.messages ?? []) {
          const message = await request(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(item.id)}?format=full`, token);
          const code = gmailCandidate(message, email, sender, after);
          if (code && !excludedCodes.has(code)) candidates.add(code);
        }
      } else {
        const query = new URLSearchParams({
          "$select": "receivedDateTime,sentDateTime,from,toRecipients,subject,body",
          "$filter": `receivedDateTime ge ${new Date(after).toISOString()}`,
          "$orderby": "receivedDateTime desc", "$top": "50",
        });
        const list = await request(`https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?${query}`, token,
          { headers: { Prefer: 'outlook.body-content-type="text"' } });
        if (list["@odata.nextLink"]) throw new Error("Too many recent mailbox messages to identify the verification email safely.");
        for (const message of list.value ?? []) {
          const code = microsoftCandidate(message, email, sender, after);
          if (code && !excludedCodes.has(code)) candidates.add(code);
        }
      }
      if (candidates.size > 1) throw new Error("Ambiguous verification emails; stop competing sign-in attempts and retry.");
      if (candidates.size === 1) return candidates.values().next().value;
    } catch (error) {
      if (!error?.retryable) throw error;
    }
    await wait(Math.min(3000, Math.max(0, deadline - Date.now())));
  }
  throw new MailboxTimeoutError(`Timed out waiting for a new ${role} device-verification email.`);
}
