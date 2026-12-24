// Every key under `drivers:` and `apis:` (02 §7, `ID`).
const INSTANCE_ID = /^[A-Za-z0-9_-]+$/;

/** Whether `value` may be the key of an instance under `drivers:` or `apis:` (02 §7). */
export function isInstanceId(value: string): boolean {
  return INSTANCE_ID.test(value);
}
