// Registration and Clerk lifecycle live testing is unavailable for existing-account
// Marketplace integration until fixture and cleanup authorization is complete.
import { refuseUnpreparedLiveTests } from "../../backend/hasura/isolatedTestGuard";

refuseUnpreparedLiveTests();
