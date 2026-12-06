function isolatedEndpoint(confirmation: string | undefined, endpoint: string | undefined): string {
  if (confirmation !== "YES_ISOLATED_ONLY" || !endpoint) {
    throw new Error("Explicit isolated-test confirmation and endpoint are required.");
  }
  const url = new URL(endpoint);
  if ((url.protocol !== "http:" && url.protocol !== "https:") ||
    (url.hostname !== "127.0.0.1" && url.hostname !== "[::1]") ||
    url.username || url.password || url.pathname !== "/v1/graphql" || url.search || url.hash) {
    throw new Error("Isolated tests require a loopback-only GraphQL endpoint without credentials.");
  }
  return url.href;
}

export { isolatedEndpoint };
