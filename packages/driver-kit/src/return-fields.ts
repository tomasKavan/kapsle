/** The fields a `GET` or `SET` asks to have answered with `'@'`; `'*'` is every GET-able one (09 §3.7). */
export type ReturnFields = readonly string[] | '*';
