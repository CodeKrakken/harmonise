# Disposable account/profile fixtures: creation

Implementation only. Nothing here authorizes service calls or fixture creation.
Obtain separate approval before performing any external operation. Do not run
the application, live suites or existing browser teardown with these fixtures.
Use [the cleanup runbook](cleanup.md) independently.

## Preflight and abort conditions

- Confirm Hasura `harmonise-test`, source `default`; Neon project
  `snowy-frog-04228173`, branch `br-shy-flower-bjkkupp1`, database `neondb`.
  Independently confirm the test owner connection and Hasura Cloud recovery
  access. Do not switch the source connection or apply grants/migrations.
- Confirm Clerk **Development** instance `mighty-sparrow-6930.clerk.accounts.dev`
  and that the administrative key belongs to that instance. A `sk_test_`
  prefix alone is insufficient. Verify email/password settings and the `hasura`
  JWT template. Never use a production key.
- Inspect Clerk user/session lifecycle webhooks and external provisioning
  integrations. Establish that they cannot provision or recreate these database
  rows. Pause fixture clients and automation through an approved procedure.
  Revocation alone may leave issued JWTs valid until expiration.
- Before creating any user, paginate the Development user list and capture every
  existing ID and **all** its email addresses. Also capture existing database
  account IDs/emails. Merge these into the protected-user baseline; include the
  three existing configured identities. Do not treat them as fixtures.
- Copy [ledger.example.json](ledger.example.json) to a private, non-repository
  directory (directory mode `0700`, file mode `0600`, `umask 077`). Never commit
  a populated ledger. Record the baseline capture time in UTC, approval reference,
  and truthful review flags. The `run_id` scopes every fixture in the ledger.
  Generate a fresh 32-character lowercase hexadecimal run ID locally; for example:

  ```sh
  node --input-type=module -e 'import { randomBytes } from "node:crypto"; console.log(randomBytes(16).toString("hex"))'
  ```

- This implementation checked the repository schema/metadata, not deployed
  services. Before executing, read-only inspect deployed metadata and `user`-role
  GraphQL introspection: verify the four operations, input fields, ID presets,
  primary-key conflict constraints and update permissions listed below. Confirm
  no Hasura event triggers on the six scoped tables. Inspect live defaults,
  foreign keys and triggers; stop on drift rather than adjusting grants.

Abort on identity uncertainty, an incomplete baseline, existing-user matches,
unexpected webhooks, schema drift, active fixture writers or missing approval.
The SQL validates baseline shape/disjointness, not its completeness or provenance.
An authorized operator must attest those facts.

## 1. Create exactly six fresh Clerk users

Use the verified Development dashboard, or the Clerk Backend API
`POST https://api.clerk.com/v1/users` with that instance's administrative key.
Keep credentials in a private API client/secret store, never command arguments,
terminal output, shell tracing, ledger, source files or request logs. Follow
current instance-required fields; do not skip verification/password checks
without separate approval.

Create one user for each `(account_type, state)` pair:

| Account type | State |
|---|---|
| band | fully_provisioned |
| band | account_only |
| promoter | fully_provisioned |
| promoter | account_only |
| venue | fully_provisioned |
| venue | account_only |

Use these exact email and display-name conventions:

```text
hm+clerk_test_<run_id>_<b|p|v>_<full|account>@example.com
Harmonise fixture <run_id> <band|promoter|venue> <fully_provisioned|account_only>
```

For example, `b`/`full` corresponds to band/fully_provisioned. Set Clerk
`unsafe_metadata.accountType` and `unsafe_metadata.username` to the corresponding
account type and display name if the instance's JWT/application setup needs them.
The SQL expects the exact display name in the database account.

Record each returned **exact Clerk ID** immediately in the private ledger.
Do not store passwords or JWTs there. Use six distinct strong passwords if
passwords are required.

**Ambiguous request:** a timeout or non-success response is not proof of failure.
Inspect Clerk by exact intended email, compare the pre-run baseline and creation
evidence, and reconcile the ledger before any retry. Zero, one and multiple
matches require different actions; never adopt an existing baseline user or
automatically create a replacement. Preserve the ledger if interrupted.

After all six IDs are recorded, run the SQL **preflight** phase described in
[cleanup.md](cleanup.md#manual-psql-invocation). It rejects protected-user
collisions, database identity/email collisions and unexpected dependencies.
If provisioning is interrupted partway, do not edit the ledger to disguise its
state or rerun the six-user creation step. Inspect and obtain an approved
recovery plan; cleanup intentionally rejects partial/mismatched footprints.

## 2. Obtain each user's Hasura JWT

The existing server-side mechanism is
[`clerkTokens.ts`](../../backend/hasura/clerkTokens.ts):

1. `GET /v1/users?email_address=<URL-encoded exact ledger email>` on
   `https://api.clerk.com`; require exactly one user with the exact ledger ID.
2. `POST /v1/sessions` with `{"user_id":"<ledger Clerk ID>"}`.
3. `POST /v1/sessions/<returned session ID>/tokens/hasura` with `{}`.
4. Revoke the created session with `POST /v1/sessions/<session ID>/revoke`,
   including on failure. Track ambiguous session-creation responses before retry.

These are administrative API calls, not commands to execute now. Verify this
mechanism is enabled for the Development instance. Tokens remain in process
memory only. Inspect the JWT claims without printing the token: expected subject
and `x-hasura-user-id`, default role `user`, allowed roles exactly `["user"]`.
Claim decoding alone is not signature verification; Hasura must validate the JWT.
Obtain a fresh token if it expires; do not reuse another fixture's token.

## 3. Provision using authenticated GraphQL

POST only to `https://harmonise-test.hasura.app/v1/graphql`, with
`Authorization: Bearer <individual fixture JWT>` and `x-hasura-role: user`.
**Never include a Hasura admin secret in these provisioning requests.**

[provision.graphql](provision.graphql) contains four named operations. Select
exactly one using the GraphQL request's `operationName`; do not execute all
operations. They match
[`accountProfileStore.ts`](../../backend/hasura/accountProfileStore.ts).
No mutation supplies `id`, `profile_id`, role-detail `account_type` or nested
relationship inputs: Hasura presets IDs, and role-detail types use SQL defaults.

For a fully provisioned fixture, select `ProvisionBandFixture`,
`ProvisionPromoterFixture` or `ProvisionVenueFixture` and provide:

```json
{
  "account": {
    "account_type": "<ledger account_type>",
    "name": "<exact display name above>",
    "email": "<ledger email>"
  },
  "profile": {
    "account_type": "<same account_type>",
    "name": "<same display name>",
    "contact_email": "<same email>"
  },
  "details": {}
}
```

Replace `details` using this table:

| Type | Details | Conflict constraint / update columns |
|---|---|---|
| band | `{"website":"","social_links":[],"media_links":[],"technical_details":""}` | `band_profiles_pkey`: website, social_links, media_links, technical_details |
| promoter | `{"event_history":[],"typical_event_sizes":""}` | `promoter_profiles_pkey`: typical_event_sizes |
| venue | `{"capacity":0,"address":"","facilities":[]}` | `venue_profiles_pkey`: capacity, address, facilities |

For account-only fixtures use `CreateAccountOnlyFixture` with **only** the
`account` variable. All values above are placeholders; reject unfilled values.

All three fields of each full-provisioning operation use the same PostgreSQL
source and must execute as one transaction. Require no GraphQL errors and
returned IDs equal to that fixture's Clerk ID. Check persisted state using the
owner connection after each request. On an ambiguous response, inspect the exact
footprint before deciding whether a retry is safe; never blindly repeat inserts.

## Expected footprint per fixture

| Fixture | user_accounts | profiles | band_profiles | promoter_profiles | venue_profiles | venue_availability |
|---|---:|---:|---:|---:|---:|---:|
| Full band | 1 | 1 | 1 | 0 | 0 | 0 |
| Account-only band | 1 | 0 | 0 | 0 | 0 | 0 |
| Full promoter | 1 | 1 | 0 | 1 | 0 | 0 |
| Account-only promoter | 1 | 0 | 0 | 0 | 0 | 0 |
| Full venue | 1 | 1 | 0 | 0 | 1 | 0 |
| Account-only venue | 1 | 0 | 0 | 0 | 0 | 0 |

Totals: six accounts, three profiles, one row in each detail table, no
availability. No other application table should be written. Repository defaults
are constants/`now()` and introduce no sequence writes; live confirmation remains
a preflight requirement.

[`native/account.ts`](../../native/account.ts) and
[`RemoteApp.tsx`](../../frontend/RemoteApp.tsx) provision profiles when an account
is absent. Existing accounts are not automatically backfilled. Explicit
`SaveProfile` can create profiles/details; do not call it on these account-only
fixtures during this lifecycle. No custom database/Hasura event trigger is
expected on the scoped tables; stop if deployed inspection finds one.

Keep fixture clients quiesced before cleanup. This procedure does not authorize
marketplace workflows, changes to fixture identity/email/state, or use of the
existing live suites. Those changes require a separately reviewed lifecycle.
