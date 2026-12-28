const timeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", weekday: "long", day: "numeric", month: "long", year: "numeric",
});

export function formatGigTime(value: string): string {
  const date = new Date(value);
  return `${timeFormatter.format(date)} ${dateFormatter.format(date).replace(",", "")}`;
}
