/**
 * What a browser makes of a stylesheet of Tailwind, for the tests of the theme: the value of a
 * property on an element with some classes. It knows only what such a file has: rules of one class,
 * layers, `@media` on the width, `var()`, `calc()` and `color-mix()`. What it does not know it
 * leaves out or refuses, it never guesses.
 */
import { fromOklab, mix, oklab, srgb, type Triple } from './color-fixtures.js';

/** How the page is shown. */
export interface View {
  readonly theme: 'light' | 'dark';
  /** The width of the window in px. */
  readonly width: number;
}

/** A colour with its opacity, 0–1. */
export interface Paint {
  readonly color: Triple;
  readonly alpha: number;
}

interface Rule {
  readonly selectors: readonly string[];
  readonly media: readonly string[];
  /** `undefined` outside every layer, which wins over all of them. */
  readonly layer: string | undefined;
  readonly name: string;
  readonly value: string;
}

/** Splits at `separator` where no bracket or quote is open. */
function split(text: string, separator: RegExp): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let part = '';
  for (let at = 0; at < text.length; at += 1) {
    const char = text.charAt(at);
    if (char === '\\') {
      part += char + text.charAt(at + 1);
      at += 1;
      continue;
    }
    if (quote !== '') {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '(' || char === '[') depth += 1;
    else if (char === ')' || char === ']') depth -= 1;
    else if (depth === 0 && separator.test(char)) {
      parts.push(part.trim());
      part = '';
      continue;
    }
    part += char;
  }
  parts.push(part.trim());
  return parts.filter((found) => found !== '');
}

/** The content of a block as its statements: a declaration, or a head with its own block. */
function statements(text: string): { readonly head: string; readonly block?: string }[] {
  const found: { head: string; block?: string }[] = [];
  let start = 0;
  let round = 0;
  let quote = '';
  for (let at = 0; at < text.length; at += 1) {
    const char = text.charAt(at);
    if (char === '\\') at += 1;
    else if (quote !== '') {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '(') round += 1;
    else if (char === ')') round -= 1;
    else if (round === 0 && char === ';') {
      found.push({ head: text.slice(start, at).trim() });
      start = at + 1;
    } else if (round === 0 && char === '{') {
      const head = text.slice(start, at).trim();
      const end = closing(text, at);
      found.push({ head, block: text.slice(at + 1, end) });
      start = end + 1;
      at = end;
    }
  }
  found.push({ head: text.slice(start).trim() });
  return found.filter(({ head, block }) => head !== '' || block !== undefined);
}

/** Where the block that opens at `open` ends. */
function closing(text: string, open: number): number {
  let depth = 0;
  let quote = '';
  for (let at = open; at < text.length; at += 1) {
    const char = text.charAt(at);
    if (char === '\\') at += 1;
    else if (quote !== '') {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return at;
    }
  }
  throw new Error('a block of the stylesheet has no end');
}

const declaration = (text: string): readonly [string, string] => {
  const colon = text.indexOf(':');
  return [text.slice(0, colon).trim(), text.slice(colon + 1).trim()];
};

/** A condition on the theme at the end of a selector: `:where(.dark, .dark *)`. */
const THEME = /:(?:where|is)\(\s*\.(light|dark)\s*,\s*\.\1 \*\s*\)$/;

/** `(width >= 48rem)` and `(min-width: 48rem)`, which mean the same. */
const WIDTH = /^\((?:(min|max)-width\s*:|width\s*(>=|<=|<|>))\s*([\d.]+)(rem|px)\s*\)$/;

function mediaApplies(query: string, width: number): boolean {
  const match = WIDTH.exec(query.trim());
  if (match === null) return false;
  const [, bound, operator, size = '', unit] = match;
  const limit = Number(size) * (unit === 'rem' ? 16 : 1);
  if (bound === 'min' || operator === '>=') return width >= limit;
  if (bound === 'max' || operator === '<=') return width <= limit;
  return operator === '<' ? width < limit : width > limit;
}

/** A stylesheet, read once. */
export class Stylesheet {
  readonly #rules: Rule[] = [];
  readonly #layers: string[] = [];
  /** The `initial-value` of each `@property`. */
  readonly #initial = new Map<string, string>();

  constructor(css: string) {
    this.#read(css.replace(/\/\*[\s\S]*?\*\//g, ''), [], [], undefined);
  }

  /** An element with `classes`, as in an attribute `class`. */
  element(classes: string, view: View): Style {
    const own = new Set(classes.split(/\s+/));
    return this.#style(
      view,
      (selector) => selector.startsWith('.') && own.has(unescaped(selector.slice(1))),
    );
  }

  /** The `body` of the page. */
  body(view: View): Style {
    return this.#style(view, (selector) => selector === 'body');
  }

  #read(
    text: string,
    selectors: readonly string[],
    media: readonly string[],
    layer: string | undefined,
  ): void {
    for (const { head, block } of statements(text)) {
      if (block === undefined) {
        if (head.startsWith('@layer')) {
          for (const name of split(head.slice('@layer'.length), /,/)) this.#addLayer(name);
        } else if (selectors.length > 0 && !head.startsWith('@')) {
          const [name, value] = declaration(head);
          this.#rules.push({ selectors, media, layer, name, value });
        }
      } else if (head.startsWith('@layer')) {
        const name = head.slice('@layer'.length).trim();
        this.#addLayer(name);
        this.#read(block, selectors, media, name);
      } else if (head.startsWith('@media')) {
        this.#read(block, selectors, [...media, head.slice('@media'.length).trim()], layer);
      } else if (head.startsWith('@supports')) {
        // a browser of today supports what Tailwind asks for
        this.#read(block, selectors, media, layer);
      } else if (head.startsWith('@property')) {
        for (const statement of statements(block)) {
          const [name, value] = declaration(statement.head);
          if (name === 'initial-value')
            this.#initial.set(head.slice('@property'.length).trim(), value);
        }
      } else if (!head.startsWith('@')) {
        const inner = split(head, /,/);
        const nested =
          selectors.length === 0
            ? inner
            : selectors.flatMap((outer) =>
                inner.map((one) =>
                  one.includes('&') ? one.replaceAll('&', outer) : `${outer} ${one}`,
                ),
              );
        this.#read(block, nested, media, layer);
      }
    }
  }

  #addLayer(name: string): void {
    if (!this.#layers.includes(name)) this.#layers.push(name);
  }

  #style(view: View, matches: (selector: string) => boolean): Style {
    const root = this.#cascade(
      view,
      (selector) => /^(:root|html|:host)$/.test(selector) || selector === `.${view.theme}`,
    );
    return new Style(this.#cascade(view, matches), (name) => {
      return root.findLast((rule) => rule.name === name)?.value ?? this.#initial.get(name);
    });
  }

  /** The declarations that apply, the winner last. */
  #cascade(view: View, matches: (selector: string) => boolean): Rule[] {
    const applies = (selector: string): boolean => {
      const theme = THEME.exec(selector);
      if (theme === null) return matches(selector);
      return theme[1] === view.theme && matches(selector.slice(0, theme.index));
    };
    const rank = ({ layer }: Rule): number =>
      layer === undefined ? this.#layers.length : this.#layers.indexOf(layer);
    return this.#rules
      .filter(
        ({ selectors, media }) =>
          selectors.some(applies) && media.every((query) => mediaApplies(query, view.width)),
      )
      .sort((a, b) => rank(a) - rank(b));
  }
}

const unescaped = (selector: string): string => selector.replace(/\\(.)/g, '$1');

/** The style of one element. */
export class Style {
  readonly #rules: readonly Rule[];
  readonly #inherited: (name: string) => string | undefined;

  constructor(rules: readonly Rule[], inherited: (name: string) => string | undefined) {
    this.#rules = rules;
    this.#inherited = inherited;
  }

  /**
   * The value of a property, its variables filled in; `undefined` when nothing sets it.
   *
   * @param names the property and the shorthands that set it too: the last declaration wins
   */
  value(...names: readonly string[]): string | undefined {
    const found = this.#rules.findLast(({ name }) => names.includes(name));
    return found === undefined ? undefined : this.resolve(found.value);
  }

  /** A length in px; a number without a unit is a multiple of `em`. */
  px(names: readonly string[], em: number = Number.NaN): number | undefined {
    const value = this.value(...names);
    return value === undefined ? undefined : length(value, em);
  }

  /** A colour; `undefined` when nothing sets it. */
  paint(...names: readonly string[]): Paint | undefined {
    const value = this.value(...names);
    return value === undefined ? undefined : paint(value);
  }

  /** `text` with the value of each `var()` in it. */
  resolve(text: string): string {
    const start = text.search(/\bvar\(/);
    if (start === -1) return text.replace(/\s+/g, ' ').trim();
    let end = start + 'var('.length;
    for (let depth = 1; depth > 0; end += 1) {
      if (end >= text.length) throw new Error(`no end of var(): ${text}`);
      if (text[end] === '(') depth += 1;
      if (text[end] === ')') depth -= 1;
    }
    const inner = text.slice(start + 'var('.length, end - 1);
    const comma = inner.indexOf(',');
    const name = (comma === -1 ? inner : inner.slice(0, comma)).trim();
    const own = this.#rules.findLast((rule) => rule.name === name)?.value;
    const set = own ?? this.#inherited(name);
    const value = set === undefined || set === 'initial' ? undefined : set;
    if (value === undefined && comma === -1) throw new Error(`nothing sets ${name}`);
    return this.resolve(
      text.slice(0, start) + (value ?? inner.slice(comma + 1)).trim() + text.slice(end),
    );
  }
}

/** The value of a length or a `calc()` in px. */
function length(text: string, em: number): number {
  const tokens = [...text.matchAll(/(-?\d*\.?\d+)([a-z%]*)|calc|[-+*/()]/gi)];
  if (tokens.map(([token]) => token).join('') !== text.replace(/\s+/g, '')) {
    throw new Error(`not a length: ${text}`);
  }
  let at = 0;

  const factor = (): number => {
    const token = tokens[at];
    at += 1;
    if (token?.[0] === 'calc') return factor();
    if (token?.[0] === '(') {
      const value = sum();
      at += 1;
      return value;
    }
    const number = Number(token?.[1]);
    switch (token?.[2]) {
      case '':
      case 'px':
        return number;
      case 'rem':
        return number * 16;
      case undefined:
      default:
        throw new Error(`not a length: ${text}`);
    }
  };
  const product = (): number => {
    let value = factor();
    for (;;) {
      const operator = tokens[at]?.[0];
      if (operator !== '*' && operator !== '/') return value;
      at += 1;
      value = operator === '*' ? value * factor() : value / factor();
    }
  };
  const sum = (): number => {
    let value = product();
    for (;;) {
      const operator = tokens[at]?.[0];
      if (operator !== '+' && operator !== '-') return value;
      at += 1;
      value = operator === '+' ? value + product() : value - product();
    }
  };

  const value = sum();
  return value === 0 || /\d(px|rem)\b/.test(text) ? value : value * em;
}

const NAMED: Readonly<Record<string, string>> = { white: '#ffffff', black: '#000000' };

function paint(text: string): Paint {
  const value = NAMED[text] ?? text.toLowerCase();
  if (value === 'transparent') return { color: [0, 0, 0], alpha: 0 };
  const hex = /^#([0-9a-f]{3,8})$/.exec(value)?.[1];
  if (hex !== undefined) {
    const long = hex.length < 6 ? hex.replace(/./g, '$&$&') : hex;
    const alpha = long.length === 8 ? parseInt(long.slice(6), 16) / 255 : 1;
    return { color: srgb(`#${long.slice(0, 6)}`), alpha };
  }
  const mixed = /^color-mix\(\s*in oklab\s*,(.*)\)$/.exec(value)?.[1];
  const [first, second, ...more] = mixed === undefined ? [] : split(mixed, /,/);
  if (first === undefined || second === undefined || more.length > 0) {
    throw new Error(`not a colour this test can read: ${text}`);
  }
  const [a, shareOfA] = weighted(first);
  const [b, shareOfB] = weighted(second);
  const share = shareOfA ?? 1 - (shareOfB ?? 0.5);
  // CSS Color 5: each colour counts by its opacity
  const alpha = a.alpha * share + b.alpha * (1 - share);
  if (alpha === 0) return { color: [0, 0, 0], alpha: 0 };
  const lab = mix(oklab(a.color), oklab(b.color), (a.alpha * share) / alpha);
  return { color: fromOklab(lab), alpha };
}

/** `#15803d 80%` → the colour and 0.8. */
function weighted(text: string): readonly [Paint, number | undefined] {
  const match = /^(.*?)\s+([\d.]+)%$/.exec(text);
  return match === null
    ? [paint(text), undefined]
    : [paint(match[1] ?? ''), Number(match[2]) / 100];
}
