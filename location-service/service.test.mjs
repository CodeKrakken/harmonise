import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createService } from './service.mjs';

const northernIreland = [
  { name: 'Belfast', outcode: 'BT1' },
  { name: 'Belfast', outcode: 'BT2' },
  { name: 'Other place', outcode: 'BT1' },
  { name: 'Lisburn', outcode: 'BT28' },
];
let failUpstream = false;
let failJson = false;

const fetchImpl = async url => {
  if (failUpstream) throw new Error('offline');
  if (failJson) return { ok: true, json: async () => { throw new Error('bad JSON'); } };
  let result = null;
  if (url.pathname === '/places') {
    result = url.searchParams.get('q').toLowerCase().includes('bristol')
      ? [{ name_1: 'Bristol', outcode: 'BS1', country: 'England' }] : [];
  } else if (url.pathname === '/postcodes/BT15GS') {
    result = { postcode: 'BT1 5GS', outcode: 'BT1', country: 'Northern Ireland', bua: null, admin_district: 'Belfast' };
  } else if (url.pathname === '/postcodes/SW1A1AA') {
    result = { postcode: 'SW1A 1AA', outcode: 'SW1A', country: 'England', bua: 'City of Westminster', region: 'London' };
  } else if (url.pathname.startsWith('/outcodes/')) {
    result = { latitude: 54.59, longitude: url.pathname.endsWith('BT2') ? -5.94 : -5.93 };
  } else if (url.pathname === '/postcodes' && url.searchParams.has('lon')) {
    result = [
      { postcode: 'BT1 5GS', country: 'Northern Ireland' },
      { postcode: 'BT10 0AA', country: 'Northern Ireland' },
    ];
  } else if (url.pathname === '/postcodes') {
    result = url.searchParams.get('q') === 'BT1 5'
      ? [{ postcode: 'BT15 1AA', country: 'Northern Ireland' }]
      : [
        { postcode: 'BT1 5GS', country: 'Northern Ireland' },
        { postcode: 'JE1 1AA', country: 'Jersey' },
      ];
  }
  return { ok: true, status: 200, json: async () => ({ result }) };
};

const handle = createService({ northernIreland, fetchImpl });

async function get(path) {
  const response = await handle(new Request('https://location.example' + path));
  return { status: response.status, body: await response.json() };
}

test('health and input validation', async () => {
  assert.deepEqual(await get('/health'), { status: 200, body: { status: 'ok' } });
  assert.equal((await get('/cities?q=x')).status, 400);
  assert.equal((await get('/postcodes')).status, 400);
  assert.equal((await get('/unknown')).status, 404);
  assert.equal((await handle(new Request('https://location.example/health', { method: 'POST' }))).status, 405);
});

test('city search combines Postcodes.io and Northern Ireland data', async () => {
  const bristol = (await get('/cities?q=Bristol')).body.results[0];
  assert.equal(bristol.name, 'Bristol');
  assert.equal(bristol.outcode, 'BS1');
  assert.equal(bristol.currencyCode, 'GBP');
  assert.equal(bristol.currencySymbol, '£');
  const belfast = (await get('/cities?q=Belfast')).body.results;
  assert.deepEqual(belfast.map(place => place.outcode), ['BT1', 'BT2']);
  assert.ok(belfast.every(place => place.source === 'geonames' && place.match === 'place-outcode'));
  const lisburn = (await get('/cities?q=Lisburn')).body.results;
  assert.deepEqual(lisburn.map(place => place.outcode), ['BT28']);
  assert.equal(lisburn[0].country, 'Northern Ireland');
  assert.equal(lisburn[0].currencyCode, 'GBP');
  assert.equal(lisburn[0].currencySymbol, '£');
});

test('postcode search excludes non-UK dependencies and supplies currency', async () => {
  const results = (await get('/postcodes?q=BT1')).body.results;
  assert.deepEqual(results, [{ postcode: 'BT1 5GS', country: 'Northern Ireland', currencyCode: 'GBP', currencySymbol: '£' }]);
  const exact = (await get('/postcodes?q=BT1%205GS')).body.results;
  assert.equal(exact[0].postcode, 'BT1 5GS');
});

test('spaced postcode prefixes do not return a different outcode', async () => {
  const response = (await get('/postcodes?q=BT1%205')).body;
  assert.deepEqual(response.results.map(item => item.postcode), ['BT1 5GS']);
  assert.equal(response.partial, true);
});

test('postcode to city returns provenance and does not claim an exact outcode match', async () => {
  const ni = (await get('/cities?postcode=BT1%205GS')).body;
  assert.equal(ni.postcode, 'BT1 5GS');
  assert.deepEqual(ni.results.map(item => [item.name, item.match]), [['Belfast', 'administrative-district'], ['Other place', 'outcode']]);
  const gb = (await get('/cities?postcode=SW1A1AA')).body;
  assert.equal(gb.results[0].match, 'region');
  assert.equal(gb.results[0].name, 'London');
  assert.equal(gb.results.length, 1);
  assert.equal((await get('/cities?postcode=ZZ99')).status, 400);
  assert.deepEqual((await get('/cities?postcode=ZZ99%209ZZ')).body.results, []);
});

test('manual location validation checks the city against the postcode outcode', async () => {
  const valid = await get('/validate-location?city=Belfast&postcode=BT1%205GS');
  assert.equal(valid.status, 200);
  assert.deepEqual(valid.body, {
    valid: true, city: 'Belfast', postcode: 'BT1 5GS', currencyCode: 'GBP', currencySymbol: '£',
  });
  const mismatch = await get('/validate-location?city=Lisburn&postcode=BT1%205GS');
  assert.equal(mismatch.status, 422);
  assert.match(mismatch.body.error, /city and postcode do not match/);
  assert.equal((await get('/validate-location?city=Belfast&postcode=invalid')).status, 400);
  assert.equal((await get('/validate-location?city=London&postcode=SW1A%201AA')).status, 200);
});

test('city to postcode filters neighbouring districts and labels results as approximate', async () => {
  const response = (await get('/postcodes?city=Belfast')).body;
  assert.deepEqual(response.results.map(item => item.postcode), ['BT1 5GS']);
  assert.equal(response.results[0].match, 'outcode');
  assert.equal(response.partial, true);
  assert.deepEqual((await get('/postcodes?city=Nonexistent')).body.results, []);
});

test('city lookup limits concurrent upstream calls on Workers', async () => {
  const places = Array.from({ length: 8 }, (_, i) => ({ name: 'Belfast', outcode: `BT${i + 1}` }));
  let active = 0;
  let maxActive = 0;
  let calls = 0;
  const limitedFetch = async url => {
    calls++;
    active++;
    maxActive = Math.max(maxActive, active);
    await new Promise(resolve => setTimeout(resolve, 2));
    active--;
    const result = url.pathname === '/places' ? []
      : url.pathname.startsWith('/outcodes/') ? { latitude: 54, longitude: -5 }
        : [];
    return { ok: true, status: 200, json: async () => ({ result }) };
  };
  const worker = createService({ northernIreland: places, fetchImpl: limitedFetch });
  const response = await worker(new Request('https://location.example/postcodes?city=Belfast'));
  assert.equal(response.status, 200);
  assert.equal(calls, 17);
  assert.ok(maxActive <= 4);
});

test('upstream failures are surfaced', async () => {
  failUpstream = true;
  assert.equal((await get('/postcodes?q=BT')).status, 502);
  failUpstream = false;
  failJson = true;
  assert.equal((await get('/cities?q=Belfast')).status, 502);
  failJson = false;
});

test('venue search requests matching complete venue profiles without credentials', async () => {
  let request;
  const service = createService({
    northernIreland,
    hasuraEndpoint: 'https://hasura.example/v1/graphql',
    fetchImpl: async (url, options) => {
      if (new URL(url).hostname === 'hasura.example') {
        request = { url, options };
        return { ok: true, json: async () => ({ data: { profiles: [{
          id: 'venue-1', name: 'Belfast Stage', venue_profile: [{ city: 'Belfast', postcode: 'BT1 5GS' }],
        }] } }) };
      }
      return { ok: true, status: 200, json: async () => ({ result: {
        postcode: 'BT1 5GS', country: 'Northern Ireland',
      } }) };
    },
  });
  const response = await service(new Request('https://location.example/venues?q=Belfast'));
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).results, [{
    id: 'venue-1', name: 'Belfast Stage', city: 'Belfast', postcode: 'BT1 5GS', currencyCode: 'GBP', currencySymbol: '£',
  }]);
  assert.equal(request.options.headers['Content-Type'], 'application/json');
  assert.equal(JSON.parse(request.options.body).variables.name, '%Belfast%');
  assert.equal((await handle(new Request('https://location.example/venues?q=ab'))).status, 503);
});

test('venue search reports GraphQL errors instead of returning empty results', async () => {
  const service = createService({
    northernIreland,
    hasuraEndpoint: 'https://hasura.example/v1/graphql',
    fetchImpl: async () => ({ ok: true, json: async () => ({ errors: [{ message: 'unavailable' }] }) }),
  });
  assert.equal((await service(new Request('https://location.example/venues?q=ab'))).status, 502);
});

test('venue search limits simultaneous postcode lookups', async () => {
    let active = 0;
    let maximum = 0;
    const service = createService({
      northernIreland, hasuraEndpoint: 'https://hasura.example/v1/graphql',
      fetchImpl: async url => {
        if (new URL(url).hostname === 'hasura.example') {
          return { ok: true, json: async () => ({ data: { profiles: Array.from({ length: 10 }, (_, index) => ({
            id: String(index), name: `Venue ${index}`, venue_profile: [{ city: 'Belfast', postcode: 'BT1 5GS' }],
          })) } }) };
        }
        active++;
        maximum = Math.max(active, maximum);
        await new Promise(resolve => setTimeout(resolve, 2));
        active--;
        return { ok: true, status: 200, json: async () => ({ result: { country: 'Northern Ireland' } }) };
      },
    });
    const response = await service(new Request('https://location.example/venues?q=venue'));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).results.length, 10);
    assert.ok(maximum <= 4);
});
