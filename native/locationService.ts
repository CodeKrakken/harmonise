import type { LocationValidation } from "../shared.types";

const ENDPOINT = "https://harmonise-location.donaldnewholmiii.workers.dev";

type Currency = { currencyCode: string; currencySymbol: string };
export type VenueSuggestion = Currency & { id: string; name: string; city: string; postcode: string };
export type CitySuggestion = Currency & { name: string };
export type PostcodeSuggestion = Currency & { postcode: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function currency(value: unknown): value is Currency {
  return isRecord(value) && typeof value.currencyCode === "string" && !!value.currencyCode &&
    typeof value.currencySymbol === "string" && !!value.currencySymbol;
}

function venue(value: unknown): value is VenueSuggestion {
  return isRecord(value) && typeof value.id === "string" && !!value.id &&
    typeof value.name === "string" && !!value.name && typeof value.city === "string" && !!value.city &&
    typeof value.postcode === "string" && !!value.postcode && currency(value);
}

function city(value: unknown): value is CitySuggestion {
  return isRecord(value) && typeof value.name === "string" && !!value.name && currency(value);
}

function postcode(value: unknown): value is PostcodeSuggestion {
  return isRecord(value) && typeof value.postcode === "string" && !!value.postcode && currency(value);
}

async function search<T>(
  path: string, key: string, value: string, valid: (item: unknown) => item is T, signal: AbortSignal,
): Promise<T[]> {
  const url = `${ENDPOINT}/${path}?${key}=${encodeURIComponent(value)}`;
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error("Location search is unavailable. Try again.");
  const body: unknown = await response.json();
  if (!isRecord(body) || !Array.isArray(body.results) || !body.results.every(valid)) {
    throw new Error("Location search returned an invalid response.");
  }
  return body.results;
}

export const locationService = {
  venues: (query: string, signal: AbortSignal) =>
    search("venues", "q", query, venue, signal),
  cities: (query: string, signal: AbortSignal) =>
    search("cities", "q", query, city, signal),
  citiesForPostcode: (postcode: string, signal: AbortSignal) =>
    search("cities", "postcode", postcode, city, signal),
  postcodes: (query: string, signal: AbortSignal) =>
    search("postcodes", "q", query, postcode, signal),
  postcodesForCity: (city: string, signal: AbortSignal) =>
    search("postcodes", "city", city, postcode, signal),
};

export async function checkManualLocation(
  cityName: string, postcodeValue: string, signal: AbortSignal,
): Promise<LocationValidation> {
  const city = cityName.trim();
  const postcode = postcodeValue.trim();
  if (!city || !postcode) throw new Error("Enter both a city and postcode.");
  const url = `${ENDPOINT}/validate-location?city=${encodeURIComponent(city)}&postcode=${encodeURIComponent(postcode)}`;
  const response = await fetch(url, { signal });
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error("Location validation returned an invalid response.");
  }
  if (!response.ok) {
    throw new Error(isRecord(body) && typeof body.error === "string"
      ? body.error : "The city and postcode could not be validated.");
  }
  if (!isRecord(body) || body.valid !== true || typeof body.city !== "string" ||
    typeof body.postcode !== "string" || typeof body.currencyCode !== "string" ||
    typeof body.currencySymbol !== "string") {
    throw new Error("Location validation returned an invalid response.");
  }
  return {
    city: body.city, postcode: body.postcode,
    currencyCode: body.currencyCode, currencySymbol: body.currencySymbol,
  };
}
