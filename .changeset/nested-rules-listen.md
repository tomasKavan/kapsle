---
'@kapsle/module-sdk': patch
'@kapsle/main': patch
---

`rules` of a driver, an api or a nestable plugin gets a second argument, `nested`: the plugins its own config names, each a `NestedPlugin` with `path`, `use` and `plugin`. So a module can check what depends on the chosen plugin. A `rules` that takes only `config` still works; code that calls `rules` itself must pass the list.
