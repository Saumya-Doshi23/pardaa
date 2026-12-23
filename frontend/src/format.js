// Show times are always in the cinema's timezone, wherever the visitor's phone thinks it is.
let zone = "Asia/Kolkata";
export const setZone = (z) => (zone = z || zone);

export function rupees(paise) {
  const value = paise / 100;
  return "₹" + value.toLocaleString("en-IN", { maximumFractionDigits: Number.isInteger(value) ? 0 : 2 });
}

const part = (date, options) => new Intl.DateTimeFormat("en-IN", { timeZone: zone, ...options }).format(new Date(date));

export const clock = (d) => part(d, { hour: "numeric", minute: "2-digit", hour12: true }).replace(" ", " ").toLowerCase();
export const dayKey = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date(d));
export const weekday = (d) => part(d, { weekday: "short" });
export const dayMonth = (d) => part(d, { day: "numeric", month: "short" });
export const longDate = (d) => part(d, { weekday: "long", day: "numeric", month: "long" });

export function dayLabel(d) {
  const today = dayKey(new Date());
  const tomorrow = dayKey(Date.now() + 86400000);
  const key = dayKey(d);
  return key === today ? "Today" : key === tomorrow ? "Tomorrow" : weekday(d);
}

export function until(d) {
  const mins = Math.round((new Date(d) - Date.now()) / 60000);
  if (mins < 1) return "now";
  if (mins < 60) return `in ${mins} min`;
  if (mins < 48 * 60) return `in ${Math.round(mins / 60)} h`;
  return `in ${Math.round(mins / 1440)} days`;
}

export const seatList = (seats) => seats.map((s) => s.seat ?? s).join(", ");

// The time typed in a datetime-local box means the cinema's clock, not the phone's.
export function cinemaTimeToIso(local) {
  const guess = Date.parse(`${local}:00Z`);
  const shown = new Date(new Date(guess).toLocaleString("en-US", { timeZone: zone }));
  const offset = shown.getTime() - new Date(new Date(guess).toLocaleString("en-US", { timeZone: "UTC" })).getTime();
  return new Date(guess - offset).toISOString();
}
