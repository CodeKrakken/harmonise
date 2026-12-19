const TEST_ENDPOINT = "https://harmonise-test.hasura.app/v1/graphql";
const TEST_USERS = new Set([
  "user_3NCFaE9CfjuK2zfTFxlk1DM4yWd",
  "user_3NCHELukSMVhUMljqjxzWVcOUck",
  "user_3NCHYu2ESwFuPGbXeAV9OX45xGl",
]);

function assertControlledTestMode(enabled: boolean, endpoint: string, userId: string): void {
  if (enabled && (endpoint.trim() !== TEST_ENDPOINT || !TEST_USERS.has(userId))) {
    throw new Error("Controlled test mode requires the approved test endpoint and account.");
  }
}

export { assertControlledTestMode };
