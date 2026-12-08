# Native data layer

Clerk persists sessions through its existing SecureStore token cache.
`createNativeBackend` in `backend.ts` uses the signed-in user ID and a fresh
Clerk `hasura` token for each request. It reuses the shared Hasura client and
account/profile store. Account loading still goes through `loadAccount`; profile
writes are limited to the signed-in user's ID. Callers must surface rejected
requests and session errors. Use the existing test Hasura endpoint for development.

The Dashboard's Profiles destination loads and edits the signed-in user's
remote profile. Profile images are supplied as URLs; image uploads are not
implemented. Website, social and media links are available for bands only,
as those fields do not exist on promoter or venue profiles.

`useLocalStores` in `storageContext.ts` provides the existing local event,
application, venue-booking, review and ticket-order stores to signed-in screens.
Its callback must be synchronous, and the returned promise must be awaited:

```ts
const withLocalStores = useLocalStores();
const events = await withLocalStores(({ events }) => events.getAll());
await withLocalStores(({ events }) => events.save(event));
```

Each Clerk user has a separate AsyncStorage snapshot. Each operation reads that
snapshot, runs the existing synchronous store logic, and saves changes before
resolving. Sign-out revokes the previous session's access. Operations are
serialized within the app process. Do not retain stores outside the callback.
Storage or validation errors reject the operation.

The previous unscoped `harmonise-native-local-data` snapshot remains untouched:
its owner cannot be identified safely, so it is not automatically migrated.
Local data is unencrypted and is not synchronized between devices; account
namespacing is not encryption or protection against device-level access. Never
store credentials, tokens or other secrets in it. Account and profile data
remain remote, and Clerk's SecureStore session cache is unchanged.

The native entry point initializes `crypto.randomUUID` with Expo Crypto when
the runtime does not already provide it. Existing shared store logic continues
to use the same UUID API without changes.
