/** A JSON-safe value, the only thing that crosses the wire (05 §2). */
export type Value =
  string | number | boolean | null | readonly Value[] | { readonly [key: string]: Value };
