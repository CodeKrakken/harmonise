const { isIP } = require("node:net");

module.exports = ({ config }) => {
  if (process.env.EXPO_PUBLIC_HARMONISE_TEST_SESSION_MODE === "true") {
    const key = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;
    const encoded = key?.match(/^pk_test_([A-Za-z0-9+/_-]+={0,2})$/)?.[1];
    const decoded = encoded ? Buffer.from(encoded, "base64").toString("utf8") : "";
    const canonical = encoded?.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
    if (process.env.EAS_BUILD_PROFILE === "production" ||
        process.env.EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT !== "https://harmonise-test.hasura.app/v1/graphql" ||
        decoded !== "mighty-sparrow-6930.clerk.accounts.dev$" ||
        canonical !== Buffer.from(decoded).toString("base64").replace(/=+$/, "")) {
      throw new Error("Controlled test builds require the approved isolated Hasura and Clerk Development configuration.");
    }
  }
  if (process.env.EAS_BUILD_PROFILE !== "production") return config;

  const key = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;
  const encoded = key?.match(/^pk_live_([A-Za-z0-9+/_-]+={0,2})$/)?.[1];
  const decoded = encoded ? Buffer.from(encoded, "base64").toString("utf8") : "";
  const canonical = encoded?.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  const domain = decoded.endsWith("$") ? decoded.slice(0, -1) : "";
  if (!encoded || canonical !== Buffer.from(decoded).toString("base64").replace(/=+$/, "") ||
      !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(domain) ||
      domain.endsWith(".clerk.accounts.dev") || isIP(domain)) {
    throw new Error("The production build requires a Clerk live publishable key.");
  }

  let endpoint;
  try {
    endpoint = new URL(process.env.EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT);
  } catch {
    throw new Error("The production build requires a valid HTTPS Hasura GraphQL endpoint.");
  }
  if (endpoint.protocol !== "https:" || endpoint.hostname === "harmonise-test.hasura.app" ||
      endpoint.hostname === "localhost" || /\.(?:localhost|local|test)$/.test(endpoint.hostname) ||
      isIP(endpoint.hostname.replace(/^\[|\]$/g, "")) ||
      endpoint.username || endpoint.password ||
      endpoint.pathname !== "/v1/graphql" || endpoint.search || endpoint.hash) {
    throw new Error("The production build requires a non-test HTTPS Hasura GraphQL endpoint without credentials.");
  }
  const testMode = process.env.EXPO_PUBLIC_HARMONISE_TEST_SESSION_MODE;
  if (testMode && testMode !== "false") {
    throw new Error("Controlled test session mode must be disabled for production builds.");
  }
  return config;
};
