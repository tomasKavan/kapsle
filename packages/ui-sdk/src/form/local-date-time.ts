const padded = (part: number, length = 2): string => String(part).padStart(length, '0');

/** Epoch seconds as date and time in the time zone of the browser; `undefined` out of range. */
export function toLocalDateTime(seconds: number): string | undefined {
  const date = new Date(seconds * 1000);
  if (Number.isNaN(date.getTime())) return undefined;
  const day = `${padded(date.getFullYear(), 4)}-${padded(date.getMonth() + 1)}-${padded(date.getDate())}`;
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map((it) => padded(it));
  return `${day}T${time.join(':')}`;
}

/** The epoch seconds of `2027-01-02T15:04:05`; `undefined` when there is no such moment. */
export function fromLocalDateTime(text: string): number | undefined {
  // a browser leaves out seconds that are 0
  const full = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(text) ? `${text}:00` : text;
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(full)) return undefined;
  const seconds = new Date(full).getTime() / 1000;
  // `Date` takes the 31st of February for a day in March
  return toLocalDateTime(seconds) === full ? seconds : undefined;
}
