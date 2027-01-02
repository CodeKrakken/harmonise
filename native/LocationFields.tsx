import { useEffect, useState } from "react";
import type { ComponentRef } from "react";
import { ActivityIndicator, StyleSheet, Text, TextInput, View } from "react-native";
import type { EventLocation } from "../shared.types";
import { locationService, type CitySuggestion, type PostcodeSuggestion, type VenueSuggestion } from "./locationService";
import { Button, colors, themeStyles } from "./theme";

type LookupMode = "search" | "linked" | "none";

export function LocationFields({ value, onChange, busy, inline = false, requiredPostcode = true,
  invalidCity = false, invalidPostcode = false, cityAnchor, postcodeAnchor }: {
  value: EventLocation; onChange: (value: EventLocation) => void; busy: boolean; inline?: boolean;
  requiredPostcode?: boolean; invalidCity?: boolean; invalidPostcode?: boolean;
  cityAnchor?: (node: ComponentRef<typeof View> | null) => void;
  postcodeAnchor?: (node: ComponentRef<typeof View> | null) => void;
}) {
  const [venueQuery, setVenueQuery] = useState(value.venueName ?? "");
  const [venues, setVenues] = useState<VenueSuggestion[]>([]);
  const [cities, setCities] = useState<CitySuggestion[]>([]);
  const [postcodes, setPostcodes] = useState<PostcodeSuggestion[]>([]);
  const [cityMode, setCityMode] = useState<LookupMode>("none");
  const [postcodeMode, setPostcodeMode] = useState<LookupMode>("none");
  const [venueError, setVenueError] = useState("");
  const [venueSearched, setVenueSearched] = useState(false);
  const [cityError, setCityError] = useState("");
  const [postcodeError, setPostcodeError] = useState("");
  const [loading, setLoading] = useState({ venue: false, city: false, postcode: false });

  useEffect(() => {
    if (value.venueId || venueQuery.trim().length < 2) {
      setVenues([]); setVenueError(""); setVenueSearched(false); setLoading((old) => ({ ...old, venue: false })); return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading((old) => ({ ...old, venue: true }));
      setVenueError("");
      void locationService.venues(venueQuery.trim(), controller.signal).then((results) => {
        if (!controller.signal.aborted) { setVenues(results); setVenueSearched(true); }
      }).catch((error: unknown) => {
        if (!controller.signal.aborted) { setVenues([]); setVenueError(error instanceof Error ? error.message : "Venue search failed."); }
      }).finally(() => { if (!controller.signal.aborted) setLoading((old) => ({ ...old, venue: false })); });
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [venueQuery, value.venueId]);

  useEffect(() => {
    const query = cityMode === "linked" ? value.postcode.trim() : value.city.trim();
    if (value.venueId || cityMode === "none" || query.length < 2) {
      setCities([]); setCityError(""); setLoading((old) => ({ ...old, city: false })); return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading((old) => ({ ...old, city: true })); setCityError("");
      const request = cityMode === "linked" ? locationService.citiesForPostcode(query, controller.signal)
        : locationService.cities(query, controller.signal);
      void request.then((results) => {
        if (!controller.signal.aborted) {
          setCities(results);
          if (cityMode === "search") {
            const exact = results.find((city) => city.name.toLowerCase() === query.toLowerCase());
            if (exact) onChange({ ...value, currencyCode: exact.currencyCode, currencySymbol: exact.currencySymbol });
          }
        }
      }).catch((error: unknown) => {
        if (!controller.signal.aborted) { setCities([]); setCityError(error instanceof Error ? error.message : "City search failed."); }
      }).finally(() => { if (!controller.signal.aborted) setLoading((old) => ({ ...old, city: false })); });
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [cityMode, value.city, value.postcode, value.venueId]);

  useEffect(() => {
    const query = postcodeMode === "linked" ? value.city.trim() : value.postcode.trim();
    if (value.venueId || postcodeMode === "none" || query.length < 2) {
      setPostcodes([]); setPostcodeError(""); setLoading((old) => ({ ...old, postcode: false })); return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading((old) => ({ ...old, postcode: true })); setPostcodeError("");
      const request = postcodeMode === "linked" ? locationService.postcodesForCity(query, controller.signal)
        : locationService.postcodes(query, controller.signal);
      void request.then((results) => {
        if (!controller.signal.aborted) setPostcodes(results);
      }).catch((error: unknown) => {
        if (!controller.signal.aborted) { setPostcodes([]); setPostcodeError(error instanceof Error ? error.message : "Postcode search failed."); }
      }).finally(() => { if (!controller.signal.aborted) setLoading((old) => ({ ...old, postcode: false })); });
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [postcodeMode, value.city, value.postcode, value.venueId]);

  function field(label: string, text: string, change: (text: string) => void, disabled = false) {
    const key = label === "City" ? "city" : label === "Postcode" ? "postcode" : undefined;
    const required = key === "city" || (key === "postcode" && requiredPostcode);
    const invalid = key === "city" ? invalidCity : invalidPostcode;
    return <View ref={key === "city" ? cityAnchor : key === "postcode" ? postcodeAnchor : undefined}
      testID={key ? `field-${key}` : undefined} style={styles.field}>
      <Text accessible={false} style={inline ? styles.fieldLabel : themeStyles.text}>{label}
        {required && <Text testID={`required-${key}`} style={invalid ? { color: colors.error } : undefined}> *</Text>}
      </Text>
      <TextInput accessibilityLabel={label} value={text} onChangeText={change} editable={!busy && !disabled}
        accessibilityHint={required ? "Required" : undefined} placeholder={inline ? "..." : undefined}
        underlineColorAndroid="transparent" placeholderTextColor={colors.secondaryText}
        selectionColor={colors.primary} style={[themeStyles.input, styles.input, disabled && styles.locked]} />
    </View>;
  }

  const styles = StyleSheet.create({
    field: { gap: 4 },
    row: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
    column: { flex: 1, minWidth: 0, gap: 4 },
    fieldLabel: { color: colors.secondaryText, fontSize: 11 },
    input: { borderWidth: 1, borderColor: colors.secondaryText, padding: 8, borderRadius: 4 },
    locked: { color: colors.secondaryText, backgroundColor: colors.card, borderColor: colors.border },
  });
  return <View style={styles.row}>
    <View style={styles.column}>
    {field("Venue", venueQuery, (text) => {
      setVenueQuery(text); setVenues([]); setVenueSearched(false); setVenueError("");
      if (value.venueId) onChange({ city: "", postcode: "" });
    })}
    {loading.venue && <ActivityIndicator color={colors.primary} accessibilityLabel="Searching venues" />}
    {!!venueError && <Text style={themeStyles.error}>{venueError}</Text>}
    {venueSearched && !loading.venue && !venueError && venues.length === 0 && <Text style={themeStyles.secondaryText}>No matching venues</Text>}
    {venues.map((venue) => <Button key={venue.id} color={colors.card}
      title={`${venue.name} — ${venue.city}, ${venue.postcode}`} onPress={() => {
        onChange({ venueId: venue.id, venueName: venue.name, city: venue.city, postcode: venue.postcode,
          currencyCode: venue.currencyCode, currencySymbol: venue.currencySymbol });
        setVenueQuery(venue.name); setCityMode("none"); setPostcodeMode("none");
      }} />)}
    </View>
    <View style={styles.column}>
    {field("City", value.city, (city) => {
      onChange({ ...value, city, postcode: city === value.city ? value.postcode : "",
        currencyCode: undefined, currencySymbol: undefined });
      setCities([]); setPostcodes([]);
      setCityMode("search"); setPostcodeMode("none");
    }, !!value.venueId)}
    {loading.city && <ActivityIndicator color={colors.primary} accessibilityLabel="Searching cities" />}
    {!!cityError && <Text style={themeStyles.error}>{cityError}</Text>}
    {cities.map((city, index) => <Button key={`${city.name}-${index}`} color={colors.card}
      title={city.name} onPress={() => {
        onChange({ ...value, city: city.name, postcode: cityMode === "linked" ? value.postcode : "",
          currencyCode: city.currencyCode, currencySymbol: city.currencySymbol });
        setCityMode("none"); setPostcodeMode("linked");
      }} />)}
    </View>
    <View style={styles.column}>
    {field("Postcode", value.postcode, (postcode) => {
      onChange({ ...value, postcode });
      setCities([]); setPostcodes([]);
      setPostcodeMode("search");
      setCityMode(/^(?:[A-Z]{1,2}\d[A-Z\d]?|GIR)\s*\d[A-Z]{2}$/i.test(postcode.trim()) ? "linked" : "none");
    }, !!value.venueId)}
    {loading.postcode && <ActivityIndicator color={colors.primary} accessibilityLabel="Searching postcodes" />}
    {!!postcodeError && <Text style={themeStyles.error}>{postcodeError}</Text>}
    {postcodes.map((postcode) => <Button key={postcode.postcode} color={colors.card}
      title={postcode.postcode} onPress={() => {
        onChange({ ...value, postcode: postcode.postcode,
          currencyCode: postcode.currencyCode, currencySymbol: postcode.currencySymbol });
        setPostcodeMode("none"); setCityMode("linked");
      }} />)}
    </View>
  </View>;
}
