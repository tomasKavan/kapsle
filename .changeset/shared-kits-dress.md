---
'@kapsle/ui-sdk': patch
'@kapsle/ui': patch
---

Add the kit components to `@kapsle/ui-sdk`: `StatusBadge`, `LiveDot`, `GatingMarker`, `ActionButton`, `ValueCell`, `KeyValue`, `ItemList`, `CodeBlock`, and the blocks `PageBlock`, `ListDetail` and `SlideoverStack`. A plugin imports them, and the Inspector has their styles. `ActionButton` is disabled only with a reason, which it shows. `SlideoverStack` has at most two levels; `openPanel` and `closePanel` change them. `statusTone` gives the tone of a status word, and `isEqualValue` compares two values.

The Inspector no longer puts a padding around the view of an app: wrap the view in `PageBlock`.

Add `mountModule` to `@kapsle/ui-sdk/testing`. It mounts a view of an app or driver module with a fake host, for tests in a browser. A page that mounts modules itself calls `provideNuxtUi` first.
