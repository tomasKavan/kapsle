/**
 * Whether an error that Vue caught ends the view (34-02-03 §11): one of a setup or a render does, one
 * of a callback does not (§5).
 *
 * @param info the third argument of `onErrorCaptured`: `render function` in a development build, a
 *   link that ends with the code of the error in a production build
 */
export function isViewFailure(info: string): boolean {
  // `ErrorCodes` of `@vue/runtime-core` 3.5: 0 is a setup, 1 a render
  return /^(setup|render) function$|#runtime-[01]$/.test(info);
}
