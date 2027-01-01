# kapsle user documentation

Minimal on purpose: the basics and what is not obvious. The Inspector UI explains itself, so it has no manual.

## Who reads what

| Reader | Start with |
|---|---|
| Administrator, integrator | [01](01-Introduction.md), [02](02-Getting-started.md), [04](04-Configuration.md), [05](05-Plugins.md), [08](08-Access-and-security.md) |
| Plugin developer | [03](03-Core-concepts.md), [06](06-Plugin-development.md), [10](10-Driver-development.md), [11](11-Api-development.md) |
| Inspector user | nothing; [07](07-User-interfaces.md) only says how to open it |

## Documents

| Doc | Holds |
|---|---|
| [01 Introduction](01-Introduction.md) | what, why, where it runs |
| [02 Getting started](02-Getting-started.md) | common setup; Linux, macOS, Unipi |
| [03 Core concepts](03-Core-concepts.md) | main, drivers, APIs, messaging |
| [04 Configuration](04-Configuration.md) | static, dynamic, reload |
| [05 Plugins](05-Plugins.md) | install, update, configure |
| [06 Plugin development](06-Plugin-development.md) | write, test, ship, debug, new kinds, Inspector plugins |
| [07 User interfaces](07-User-interfaces.md) | Inspector UI, Shell app |
| [08 Access and security](08-Access-and-security.md) | pluggable auth, the built-in auth |
| [09 Built-in drivers](09-Built-in-drivers.md) | Modbus I/O, 1-Wire, System, Unipi onboard, Modbus line |
| [10 Driver development](10-Driver-development.md) | the kit, write your own driver, services |
| [11 API development](11-Api-development.md) | write your own API module |
| [12 Tools and reference](12-Tools-and-reference.md) | CLI, config keys, ports, issue codes |

## Rules

1. **Less is more.** A page fits in about two screens. If you can delete a sentence and lose nothing, delete it.
2. **Example or diagram first**, then only what it does not show.
3. **Task first.** Title a page by what the reader wants to do. Plain English: readers are not native speakers.
4. **Current state only.** No history, no "now also".
5. **Docs ship in the PR that implements them.** Run every command you document. A page keeps its `> Not implemented yet.` banner until a PR implements what it says.
6. **A stub** has the banner, `Will cover:` (one line) and `Source:` (the design docs it is written from).

## Numbering

`NN-Name.md`; sub-pages in a folder of the same name, `NN-MM-Name.md`. Sections inside are numbered. Numbers are never reused; the order of reading is in the tables above, not in the numbers. README files have no number.

## Diagrams

SVG, written by hand, stored in `img/` as `<NN>-<name>.svg`, embedded with alt text:

```md
![Every call passes auth, then acl](img/08-access-flow.svg)
```

- One idea per diagram; about 100 lines of SVG at most.
- `viewBox` only, no fixed size. Text is `<text>`, never outlines. No scripts.
- White background rectangle: the diagram must read in a dark theme too.
- Palette: box `#f2f4f7` with stroke `#475467`, text `#101828`; accent `#1d4ed8` (fill `#eff4ff`) for the one thing the diagram is about; dashed line for a private or optional link.
- Check it: `rsvg-convert -w 1000 x.svg -o x.png`, then look at it. [`img/08-access-flow.svg`](img/08-access-flow.svg) is the model.
- No ASCII art and no Mermaid.
