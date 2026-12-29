const timeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", weekday: "long", day: "2-digit", month: "2-digit", year: "2-digit",
});
const shortDateFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", day: "2-digit", month: "2-digit", year: "2-digit",
});

export function formatDate(value: string): string {
  const date = new Date(value);
  const parts = Object.fromEntries(dateFormatter.formatToParts(date).map(({ type, value: part }) => [type, part]));
  return `${parts.weekday} ${parts.day}/${parts.month}/${parts.year}`;
}

export function formatDateTime(value: string): string {
  return `${timeFormatter.format(new Date(value))}, ${formatDate(value)}`;
}

export function formatShortDateTime(value: string): string {
  const date = new Date(value);
  return `${timeFormatter.format(date)}, ${shortDateFormatter.format(date)}`;
}
