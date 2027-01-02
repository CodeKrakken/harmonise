const API = 'https://api.postcodes.io';
const UK_COUNTRIES = new Set(['England', 'Scotland', 'Wales', 'Northern Ireland']);
const COUNTRY_CURRENCIES = new Map([
  ['England', { currencyCode: 'GBP', currencySymbol: '£' }],
  ['Scotland', { currencyCode: 'GBP', currencySymbol: '£' }],
  ['Wales', { currencyCode: 'GBP', currencySymbol: '£' }],
  ['Northern Ireland', { currencyCode: 'GBP', currencySymbol: '£' }],
]);
function currencyForCountry(country) {
  const currency = COUNTRY_CURRENCIES.get(country);
  if (!currency) throw new HttpError(502, 'Currency is unavailable for this location');
  return currency;
}
const MAX_RESULTS = 20;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function term(value, name) {
  const result = value?.trim() ?? '';
  if (result.length < 2 || result.length > 100) {
    throw new HttpError(400, `${name} must contain between 2 and 100 characters`);
  }
  return result;
}

function outcodeOf(postcode) {
  return postcode.trim().toUpperCase().split(/\s+/)[0];
}

function isFullPostcode(value) {
  return /^(?:[A-Z]{1,2}\d[A-Z\d]?|GIR)\s*\d[A-Z]{2}$/i.test(value);
}

export function createService({ northernIreland, hasuraEndpoint, fetchImpl = fetch }) {
  async function lookup(path, parameters = {}) {
    const url = new URL(path, API);
    for (const [key, value] of Object.entries(parameters)) url.searchParams.set(key, value);
    let response;
    try {
      response = await fetchImpl(url, { signal: AbortSignal.timeout(8000) });
    } catch {
      throw new HttpError(502, 'Postcodes.io is unavailable');
    }
    if (response.status === 404) return null;
    if (!response.ok) throw new HttpError(502, 'Postcodes.io lookup failed');
    let data;
    try {
      data = await response.json();
    } catch {
      throw new HttpError(502, 'Postcodes.io returned invalid JSON');
    }
    if (!data || typeof data !== 'object' || !('result' in data)) {
      throw new HttpError(502, 'Postcodes.io returned an invalid response');
    }
    return data.result;
  }

  async function places(query) {
    const remote = await lookup('/places', { q: query, limit: '100' });
    if (remote !== null && !Array.isArray(remote)) throw new HttpError(502, 'Invalid place results');
    const gb = (remote ?? [])
      .filter(place => UK_COUNTRIES.has(place.country) && place.name_1 && place.outcode)
      .map(place => ({
        name: place.name_1, outcode: place.outcode.toUpperCase(), country: place.country,
        source: 'postcodes.io', match: 'place-outcode',
      }));
    const ni = northernIreland
      .filter(place => place.name.toLowerCase().includes(query.toLowerCase()))
      .map(place => ({ ...place, country: 'Northern Ireland', source: 'geonames', match: 'place-outcode' }));
    const unique = new Map([...gb, ...ni].map(place =>
      [`${place.name.toLowerCase()}|${place.country}|${place.outcode}`, place]));
    return [...unique.values()];
  }

  async function postcodeSearch(query) {
    const remote = await lookup('/postcodes', { q: query, limit: '100' });
    if (remote !== null && !Array.isArray(remote)) throw new HttpError(502, 'Invalid postcode results');
    return (remote ?? []).filter(postcode => postcode.postcode && UK_COUNTRIES.has(postcode.country))
      .map(postcode => ({ postcode: postcode.postcode, country: postcode.country, ...currencyForCountry(postcode.country) }));
  }

  async function venues(query) {
    if (!hasuraEndpoint) throw new HttpError(503, 'Venue search is not configured');
    let response;
    try {
      response = await fetchImpl(hasuraEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: `query VenueSearch($name: String!) {
            profiles(where: {account_type: {_eq: "venue"}, name: {_ilike: $name},
              venue_profile: {city: {_neq: ""}, postcode: {_neq: ""}}},
              order_by: {name: asc}, limit: 21) {
              id name venue_profile { city postcode }
            }
          }`,
          variables: { name: `%${query.replace(/[\\%_]/g, '\\$&')}%` },
        }),
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      throw new HttpError(502, 'Venue search is unavailable');
    }
    if (!response.ok) throw new HttpError(502, 'Venue search failed');
    let data;
    try {
      data = await response.json();
    } catch {
      throw new HttpError(502, 'Venue search returned invalid JSON');
    }
    if (!data || data.errors || !Array.isArray(data.data?.profiles)) {
      throw new HttpError(502, 'Venue search returned an invalid response');
    }
    async function venueResult(profile) {
      const location = Array.isArray(profile.venue_profile) && profile.venue_profile.length === 1
        ? profile.venue_profile[0] : null;
      if (typeof profile.id !== 'string' || !profile.id.trim() ||
          typeof profile.name !== 'string' || !profile.name.trim() ||
          typeof location?.city !== 'string' || !location.city.trim() ||
          typeof location.postcode !== 'string' || !location.postcode.trim()) {
        throw new HttpError(502, 'Venue search returned invalid venue data');
      }
      const postcode = await lookup(`/postcodes/${encodeURIComponent(location.postcode.replace(/\s+/g, ''))}`);
      if (!postcode || !UK_COUNTRIES.has(postcode.country)) {
        throw new HttpError(502, 'Venue postcode has no supported currency');
      }
      return { id: profile.id, name: profile.name, city: location.city, postcode: location.postcode,
        ...currencyForCountry(postcode.country) };
    }
    const results = [];
    for (let i = 0; i < data.data.profiles.length; i += 4) {
      results.push(...await Promise.all(data.data.profiles.slice(i, i + 4).map(venueResult)));
    }
    return { results: results.slice(0, MAX_RESULTS), truncated: results.length > MAX_RESULTS };
  }

  async function postcodesForOutcode(outcode) {
    const area = await lookup(`/outcodes/${encodeURIComponent(outcode)}`);
    if (!area) return [];
    if (!Number.isFinite(area.latitude) || !Number.isFinite(area.longitude)) {
      throw new HttpError(502, 'Invalid outcode location');
    }
    const nearby = await lookup('/postcodes', {
      lon: String(area.longitude), lat: String(area.latitude), radius: '2000', limit: '100',
    });
    if (nearby !== null && !Array.isArray(nearby)) throw new HttpError(502, 'Invalid postcode results');
    return (nearby ?? [])
      .filter(item => item.postcode && outcodeOf(item.postcode) === outcode && UK_COUNTRIES.has(item.country))
      .map(item => ({ postcode: item.postcode, country: item.country, ...currencyForCountry(item.country), match: 'outcode' }));
  }

  async function validateLocation(cityValue, postcodeValue) {
    const cityName = term(cityValue, 'city');
    const postcode = term(postcodeValue, 'postcode');
    if (!isFullPostcode(postcode)) throw new HttpError(400, 'postcode must be a full UK postcode');
    const found = await lookup(`/postcodes/${encodeURIComponent(postcode.replace(/\s+/g, ''))}`);
    if (!found || !UK_COUNTRIES.has(found.country)) {
      throw new HttpError(422, 'This UK postcode was not found');
    }
    const candidates = await places(cityName);
    const match = candidates.find(place =>
      place.name.toLocaleLowerCase() === cityName.toLocaleLowerCase() &&
      place.outcode.toUpperCase() === found.outcode.toUpperCase());
    const suggested = cityCandidates(found).find(place => place.name.toLocaleLowerCase() === cityName.toLocaleLowerCase());
    if (!match && !suggested) throw new HttpError(422, 'The city and postcode do not match');
    return {
      valid: true, city: (match ?? suggested).name, postcode: found.postcode,
      currencyCode: 'GBP', currencySymbol: '£',
    };
  }

  function cityCandidates(found) {
    const results = [];
    const add = (name, source, match) => {
      if (name && !results.some(item => item.name.toLowerCase() === name.toLowerCase())) {
        results.push({ name, country: found.country, source, match, ...currencyForCountry(found.country) });
      }
    };
    if (found.country === 'England' && found.region === 'London') {
      add('London', 'postcodes.io', 'region');
      return results;
    }
    if (found.admin_district) add(found.admin_district, 'postcodes.io', 'administrative-district');
    if (found.country === 'Northern Ireland') {
      for (const place of northernIreland.filter(item => item.outcode === found.outcode)) {
        add(place.name, 'geonames', 'outcode');
      }
    }
    if (results.length === 0) add(found.bua, 'postcodes.io', 'built-up-area');
    return results;
  }

  async function route(url) {
    if (url.pathname === '/health') return { status: 'ok' };
    if (url.pathname === '/venues') return venues(term(url.searchParams.get('q'), 'q'));
    if (url.pathname === '/validate-location') {
      return validateLocation(url.searchParams.get('city'), url.searchParams.get('postcode'));
    }
    if (url.pathname === '/cities') {
      const postcode = url.searchParams.get('postcode');
      if (postcode !== null) {
        const query = term(postcode, 'postcode');
        if (!isFullPostcode(query)) throw new HttpError(400, 'postcode must be a full UK postcode');
        const found = await lookup(`/postcodes/${encodeURIComponent(query.replace(/\s+/g, ''))}`);
        if (!found || !UK_COUNTRIES.has(found.country)) return { results: [] };
        const results = cityCandidates(found);
        return { postcode: found.postcode, results: results.slice(0, MAX_RESULTS), truncated: results.length > MAX_RESULTS };
      }
      const query = term(url.searchParams.get('q'), 'q');
      const matches = await places(query);
      return { results: matches.slice(0, MAX_RESULTS).map(place => ({ ...place, ...currencyForCountry(place.country) })), truncated: matches.length > MAX_RESULTS };
    }
    if (url.pathname === '/postcodes') {
      const city = url.searchParams.get('city');
      if (city !== null) {
        const name = term(city, 'city');
        const options = (await places(name)).filter(place => place.name.toLowerCase() === name.toLowerCase());
        const outcodes = [...new Set(options.map(place => place.outcode))];
        const selected = outcodes.slice(0, 8);
        const lists = [];
        for (let i = 0; i < selected.length; i += 4) {
          lists.push(...await Promise.all(selected.slice(i, i + 4).map(postcodesForOutcode)));
        }
        const matches = lists.flat();
        return {
          results: matches.slice(0, MAX_RESULTS),
          truncated: outcodes.length > selected.length || matches.length > MAX_RESULTS,
          partial: true,
        };
      }
      const query = term(url.searchParams.get('q'), 'q');
      if (isFullPostcode(query)) {
        const found = await lookup(`/postcodes/${encodeURIComponent(query.replace(/\s+/g, ''))}`);
        const results = found && UK_COUNTRIES.has(found.country)
          ? [{ postcode: found.postcode, country: found.country, ...currencyForCountry(found.country) }] : [];
        return { results, truncated: false };
      }
      const prefix = query.toUpperCase().replace(/\s+/g, ' ');
      const spacedPrefix = /^([A-Z]{1,2}\d[A-Z\d]?) \d[A-Z]?$/.exec(prefix);
      let results = await postcodeSearch(query);
      if (spacedPrefix) {
        results = results.filter(item => item.postcode.startsWith(prefix));
        if (results.length === 0) {
          results = (await postcodesForOutcode(spacedPrefix[1]))
            .filter(item => item.postcode.startsWith(prefix))
            .map(({ match, ...item }) => item);
          return { results: results.slice(0, MAX_RESULTS), truncated: results.length > MAX_RESULTS, partial: true };
        }
      }
      return { results: results.slice(0, MAX_RESULTS), truncated: results.length > MAX_RESULTS };
    }
    throw new HttpError(404, 'Not found');
  }

  return async function handle(request) {
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
    try {
      if (request.method !== 'GET') throw new HttpError(405, 'Method not allowed');
      const result = await route(new URL(request.url));
      return new Response(JSON.stringify(result), { status: 200, headers });
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500) console.error('Unexpected location service error:', error);
      return new Response(JSON.stringify({ error: status === 500 ? 'Internal server error' : error.message }), { status, headers });
    }
  };
}
