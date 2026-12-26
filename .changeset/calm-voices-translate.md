---
'@kapsle/api-ws': patch
---

Add the `l10n` WS extension (plugin `l10n`, `l10nPlugin`, `L10nConfig`, `L10nState`): listed in the `extensions` of a `ws` api, it sends each session every `LocalizedText` in its language. Config: `defaultLang` (`en`) and `cacheEntries` (64).
