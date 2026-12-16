const VERIFIED_TEST_HOST = "harmonise-test.hasura.app";

function refuseUnpreparedLiveTests(): void {
  try {
    isolatedEndpoint(
      process.env.HARMONISE_LIVE_CONFIRMATION ?? "",
      process.env.VITE_HASURA_GRAPHQL_ENDPOINT,
    );
  } catch {
    throw new Error("Live tests are disabled: explicit isolated-test confirmation is required.");
  }
}

function isLoopback(hostname: string): boolean {
  return hostname === "127.0.0.1" || hostname === "[::1]";
}

function isolatedEndpoint(confirmation: string | undefined, endpoint: string | undefined): string {
  if (confirmation !== "YES_ISOLATED_ONLY" || !endpoint) {
    throw new Error("Explicit isolated-test confirmation and endpoint are required.");
  }
  const url = new URL(endpoint);
  const verifiedRemote = url.protocol === "https:" && url.hostname === VERIFIED_TEST_HOST &&
    url.port === "";
  if (!(verifiedRemote || ((url.protocol === "http:" || url.protocol === "https:") &&
    isLoopback(url.hostname))) ||
    url.username || url.password || url.pathname !== "/v1/graphql" || url.search || url.hash) {
    throw new Error(
      "Isolated tests require a loopback or the verified test project GraphQL endpoint without credentials.",
    );
  }
  return url.href;
}

export { VERIFIED_TEST_HOST, isolatedEndpoint, refuseUnpreparedLiveTests };
