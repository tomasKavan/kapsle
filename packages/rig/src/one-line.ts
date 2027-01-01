/** Puts a text of several lines on one, for a report. */
export function oneLine(text: string): string {
  return text.trim().replaceAll(/\s+/g, ' ');
}
