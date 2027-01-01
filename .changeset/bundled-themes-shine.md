---
'@kapsle/ui-sdk': patch
'@kapsle/ui': patch
---

Add the build of the Inspector SPA. `npm run build` writes it to `dist/spa/` of `@kapsle/ui`: a first page with Nuxt UI in light, dark and auto, and the shared libraries `vue`, `vue-router`, `@nuxt/ui`, `@kapsle/ui-sdk` and `@kapsle/client`, each a file of its own named in the import map. The hash of the import map for the content security policy is in `dist/spa-build.json`. Icons and styles are bundled; nothing is fetched from the internet.

Add `@kapsle/ui-sdk/vite`. `inspectorPreset()` builds `src/inspector/` of a plugin into `dist/inspector/`: an ES module, hashed chunks and assets, and one `entry.css` with the theme of the host. `vue-router` and `@nuxt/ui` are peer dependencies. `UChart` and the `UEditor` components of Nuxt UI are not shared with plugins.
