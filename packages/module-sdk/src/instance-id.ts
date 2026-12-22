// Every key under `drivers:` and `apis:` (02 §7, `ID`).
const INSTANCE_ID = /^[A-Za-z0-9_-]+$/;

export function isInstanceId(value: string): boolean {
  return INSTANCE_ID.test(value);
}
