# UK location lookup service

This standalone, read-only Node.js service is not yet integrated with Harmonise.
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

Requires Node.js 22+, `curl`, `unzip`, and network access. From this directory:

```sh
npm run build
npm test
npm start
```

`PORT` is optional and defaults to `10000`; the service listens on `0.0.0.0`.
The generated `data/` directory is ignored by Git.

## Render deployment

Commit and push these files to the branch that Render will deploy. In Render,
connect the repository and create a Blueprint from the root `render.yaml`,
or create a Docker web service with root directory `location-service` and
health check path `/health`. The Dockerfile runs `npm run build` at image build
time and `npm start` at runtime. Render sets `PORT`; no other environment
variables or credentials are required. Check `/health` and exercise the lookup
routes on the deployed HTTPS URL before integrating it with the application.
Render and Postcodes.io availability, limits and pricing apply independently.
