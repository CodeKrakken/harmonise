// @vitest-environment node
import { it } from "vitest";
import { checkIsolatedPermissions, checkIsolatedReservationIsolation } from "./isolatedProbe";
import { refuseUnpreparedLiveTests } from "./isolatedTestGuard";

if (process.env.HARMONISE_ISOLATED_CONFIRMATION || process.env.HARMONISE_ISOLATED_ROW_CONFIRMATION) {
  refuseUnpreparedLiveTests();
}

it.runIf(Boolean(process.env.HARMONISE_ISOLATED_CONFIRMATION))(
  "checks read-only anonymous and test-user reservation access on the isolated endpoint",
  async () => {
    refuseUnpreparedLiveTests();
    await checkIsolatedPermissions(
      process.env.HARMONISE_ISOLATED_CONFIRMATION,
      process.env.HARMONISE_ISOLATED_ENDPOINT,
      process.env.HARMONISE_ISOLATED_USER_JWT,
    );

  },
  25_000,
);

it.runIf(Boolean(process.env.HARMONISE_ISOLATED_ROW_CONFIRMATION))(
  "checks read-only reservation row isolation using disposable fixtures and three test users",
  async () => {
    refuseUnpreparedLiveTests();
    if (process.env.HARMONISE_ISOLATED_ROW_CONFIRMATION !== "YES_DISPOSABLE_FIXTURES_ONLY") {
      throw new Error("Explicit disposable fixture confirmation is required.");
    }
    await checkIsolatedReservationIsolation(
      process.env.HARMONISE_ISOLATED_CONFIRMATION,
      process.env.HARMONISE_ISOLATED_ENDPOINT,
      {
        firstId: process.env.HARMONISE_ISOLATED_FIRST_RESERVATION_ID,
        secondId: process.env.HARMONISE_ISOLATED_SECOND_RESERVATION_ID,
        firstToken: process.env.HARMONISE_ISOLATED_FIRST_OWNER_JWT,
        secondToken: process.env.HARMONISE_ISOLATED_SECOND_OWNER_JWT,
        unrelatedToken: process.env.HARMONISE_ISOLATED_UNRELATED_USER_JWT,
      },
    );
  },
  35_000,
);
