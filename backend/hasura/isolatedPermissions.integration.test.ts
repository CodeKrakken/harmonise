// @vitest-environment node
import { it } from "vitest";
import { checkIsolatedPermissions } from "./isolatedProbe";

it.runIf(Boolean(process.env.HARMONISE_ISOLATED_CONFIRMATION))(
  "checks read-only anonymous and test-user reservation access on the isolated endpoint",
  async () => {
    await checkIsolatedPermissions(
      process.env.HARMONISE_ISOLATED_CONFIRMATION,
      process.env.HARMONISE_ISOLATED_ENDPOINT,
      process.env.HARMONISE_ISOLATED_USER_JWT,
    );
  },
  25_000,
);
