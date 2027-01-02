---
'@kapsle/ui': patch
---

Add the WS extension `inspector`, without config. It serves the Inspector at `/ui/`, redirects `/` there, lists the browser plugins in `/ui/plugins.json` and serves their files. Each connection gets the control message `inspector` with the `build` of that list.

When several plugins have one target, the one of a built-in package is used; without one, none is, and the log names them all. Two of built-in packages stop the start of the API.

`module` and `styles` of an `inspector-*` plugin must not be directly in the package root: `./entry.js` is refused, `./dist/entry.js` is not.
