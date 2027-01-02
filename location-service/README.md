# UK location lookup service

This read-only Cloudflare Worker uses [Postcodes.io](https://postcodes.io/) and supplements Northern Ireland
place names with [GeoNames UK postcode data](https://www.geonames.org/export/).
GeoNames data is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/);
attribution: **GeoNames, https://www.geonames.org/**. Postcodes.io supplies
ONS and Ordnance Survey open data; see its terms and attribution.

## Coverage and limitations

All responses are suggestions, not proof that a city and postcode describe the
same venue. Postcodes.io place records and the GeoNames supplement associate
places with postcode **outcodes**, not exact addresses or necessarily every
postcode in the outcode. A postcode's built-up area or administrative district
is also not necessarily its postal town. `match` identifies the basis. Confirm
or enter the venue address separately; do not enforce exact city/postcode
consistency based on these suggestions.

Searches are capped; `truncated` indicates when results were cut to the service
limit. City-to-postcode search samples up to eight outcodes within 2 km of their
centres, so it always returns `partial: true` and is not an exhaustive list.
The upstream service may also limit results. Only England, Scotland, Wales and
Northern Ireland are supported; Channel Islands and Isle of Man are excluded.
Currency is derived from the associated country. The supported locations are currently
England, Scotland, Wales and Northern Ireland, which all use GBP (£). Venue currency
is resolved from its postcode rather than assumed from the venue name. Postcodes.io and the downloaded GeoNames snapshot may
be incomplete or stale. A fresh snapshot is downloaded at each build; a failed
download fails the build.

## API

All routes are GET, responses are JSON, and invalid input returns 400.
Upstream failures return 502, not an empty success.

- `/health` — process health only; does not check Postcodes.io.
- `/cities?q=Belfast` — matching places, each with name, outcode, country,
  source, match basis, currencyCode and currencySymbol.
- `/cities?postcode=BT1%205GS` — suggestions for a **full** postcode;
  results specify `region`, `built-up-area`, `administrative-district` or `outcode`.
  London is suggested from the postcode region ahead of local districts.
- `/postcodes?q=BT1` — postcode suggestions with country and currency.
  Some spaced partial-postcode searches fall back to a sample near the outcode
  centre and return `partial: true`.
- `/postcodes?city=Belfast` — partial postcode suggestions based on matching
  city outcodes, explicitly marked `match: "outcode"`.
- `/venues?q=Belfast` — matching public Harmonise venue profiles with a
  city and postcode. Profiles missing either field are excluded. Results
  reflect venue-provided details, not verified addresses.

Venue search uses the configured public Hasura GraphQL endpoint without an
admin secret. The venue location migration and Hasura metadata must be applied
before deploying this route. The service does not verify address consistency.

## Local operation

Requires Node.js 22.19+, npm, `curl`, `unzip`, and network access.
From this directory:

```sh
npm ci
npm run build
npm test
npm start
```

`npm start` starts the local Node HTTP adapter on port 10000 (or `PORT`).
Set `HASURA_GRAPHQL_ENDPOINT` to the public test GraphQL URL for local venue
search; without it, `/venues` returns 503.
For the local Cloudflare Workers runtime, run `npm run dev`. Wrangler runs the
configured data build first. `npm run check:worker` builds and bundles with
Wrangler in dry-run mode without deploying. The generated `data/` directory is
ignored by Git and bundled into the Worker at build time.

## Cloudflare Workers deployment

The [Workers Free plan](https://developers.cloudflare.com/workers/platform/pricing/)
does not require a paid subscription or payment details for this Worker.
It uses no paid services, storage bindings, custom domains or secrets.
The free allowance is shared across the account: currently 100,000 requests
per day, 10 ms CPU per request and 50 subrequests per request. A city-to-postcode
lookup makes at most 17 fetches (excluding upstream redirects), with at most
four active at once. Exceeding free limits causes requests to fail; availability
and limits of Postcodes.io are independent.

Do not deploy until the account is connected and deployment is explicitly
authorised:

1. Create a Cloudflare account and select the **Workers Free** plan. Register a
   free `workers.dev` subdomain if prompted; no domain purchase is required.
2. From this directory, run `npm ci`, then `npx wrangler login` and complete the
   Cloudflare authorisation in your browser. Do not share tokens or passwords.
3. Run `npm test` and `npm run check:worker`. The latter downloads the GeoNames
   data and checks the bundle but does not deploy.
4. Only after explicit authorisation, run `npx wrangler deploy`. Wrangler runs
   the configured data build and deploys to `workers.dev`; no account ID,
   secrets or bindings are needed; the public Hasura endpoint is configured
   in `wrangler.jsonc`.
5. Check `/health`, `/cities?q=Belfast`, `/cities?postcode=BT1%205GS`,
   `/postcodes?q=BT1%205GS` and `/postcodes?city=Belfast` on the HTTPS URL
   before integrating it.

Do not enable Git-based automatic deployment before authorisation: connecting
a repository to Workers Builds can trigger deployments.

### Git-connected dashboard builds

The dashboard's repository-import form may not provide a branch selector.
It initially uses the repository's default branch, which may not contain the
Worker. Do not select **Deploy** on that form expecting it to use
`backend-changes`. Use the CLI procedure above to deploy this branch instead.

To connect an existing Worker to Git later, use **Workers & Pages > select the
Worker > Settings > Builds**. Configure the repository, root directory
`location-service`, and production branch `backend-changes` under branch
control before enabling builds. The Worker name must be `harmonise-location`.
Leave the optional build command empty and use `npx wrangler deploy` for the
deploy command. Wrangler runs the configured data build during deployment.
The build image needs Node.js 22.19 or later, `curl` and `unzip`; set the build
variable `NODE_VERSION` to `24` if needed. No runtime secrets or bindings are
required. Git builds can deploy automatically; review their settings first.

### Manual gig location validation

The `GET /validate-location?city=...&postcode=...` endpoint checks a complete UK city/postcode pair against Postcodes.io place/outcode associations or its postcode's suggested region or district. These associations are approximate, not address verification. It returns HTTP 422 when no association is found. The native app calls this endpoint before publishing or editing a manually located gig; the database separately enforces paired, trimmed city/postcode values and postcode format.
