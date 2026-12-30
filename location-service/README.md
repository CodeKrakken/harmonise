# UK location lookup service

This standalone, read-only Cloudflare Worker is not yet integrated with Harmonise.
It uses [Postcodes.io](https://postcodes.io/) and supplements Northern Ireland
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
Every result uses GBP (£). Postcodes.io and the downloaded GeoNames snapshot may
be incomplete or stale. A fresh snapshot is downloaded at each build; a failed
download fails the build.

## API

All routes are GET, responses are JSON, and invalid input returns 400.
Upstream failures return 502, not an empty success.

- `/health` — process health only; does not check Postcodes.io.
- `/cities?q=Belfast` — matching places, each with name, outcode, country,
  source, match basis, currencyCode and currencySymbol.
- `/cities?postcode=BT1%205GS` — suggestions for a **full** postcode;
  results specify `built-up-area`, `administrative-district` or `outcode`.
- `/postcodes?q=BT1` — postcode suggestions with country and currency.
  Some spaced partial-postcode searches fall back to a sample near the outcode
  centre and return `partial: true`.
- `/postcodes?city=Belfast` — partial postcode suggestions based on matching
  city outcodes, explicitly marked `match: "outcode"`.

The service does not provide venue search, enforce venue/city/postcode
relationships, or persist data. Those require separate application/backend work.
It has no secrets or database access.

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
   environment variables or bindings are needed in the repository.
5. Check `/health`, `/cities?q=Belfast`, `/cities?postcode=BT1%205GS`,
   `/postcodes?q=BT1%205GS` and `/postcodes?city=Belfast` on the HTTPS URL
   before integrating it.

Do not enable Git-based automatic deployment before authorisation: connecting
a repository to Workers Builds can trigger deployments.

### Dashboard deployment

After authorisation, the GitHub dashboard route is an alternative to Wrangler
login and CLI deployment:

1. In Cloudflare, select **Workers & Pages > Create application > GitHub**.
   Install and authorise the Cloudflare Workers & Pages GitHub app, granting
   access to `CodeKrakken/harmonise`.
2. Select that repository and set the production branch to `backend-changes`.
   Set the Worker name to `harmonise-location` and the root directory to
   `location-service`.
3. Leave the optional build command empty and set the deploy command to
   `npx wrangler deploy`. Wrangler runs the configured data build during
   deployment. Cloudflare's build image must have Node.js 22.19 or later,
   `curl` and `unzip`; set the build variable `NODE_VERSION` to `24` if needed.
   No runtime variables, secrets or bindings are required.
4. Review the Free plan and select **Save and Deploy**. This deploys immediately
   and enables subsequent deployments from the connected branch. Inspect the
   build logs if it fails.
5. Once deployed, obtain the `workers.dev` URL and check the endpoints above.
