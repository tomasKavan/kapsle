/** The types of the DOM say it is always there, but a page over http has none. */
const clipboardOf = (browser: { readonly clipboard?: Clipboard }): Clipboard | undefined =>
  browser.clipboard;

/**
 * Copies `text`. Call it in the handler of a click.
 *
 * @param shown the element that shows the text
 * @returns whether the browser took it
 */
export async function copyText(text: string, shown: Element): Promise<boolean> {
  const clipboard = clipboardOf(navigator);
  if (clipboard === undefined) return copySelected(text, shown);
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    // the browser or the user refused it
    return copySelected(text, shown);
  }
}

/** The way without `navigator.clipboard`, which only https and localhost have. */
function copySelected(text: string, shown: Element): boolean {
  const selection = getSelection();
  if (selection === null) return false;
  const give = (event: ClipboardEvent): void => {
    event.clipboardData?.setData('text/plain', text);
    event.preventDefault();
  };
  // Safari copies only when something is selected
  selection.selectAllChildren(shown);
  document.addEventListener('copy', give, { once: true });
  try {
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- nothing else copies over http
    return document.execCommand('copy');
  } finally {
    document.removeEventListener('copy', give);
    selection.removeAllRanges();
  }
}
