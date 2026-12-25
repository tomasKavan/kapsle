import { isDeepStrictEqual } from 'node:util';

import type { Value, ValueSchema } from '@kapsle/client';

import type { RefFailure } from './ref-failure.js';
import type { RefType } from './ref-type.js';

type Path = RefFailure['path'];
type Id = string | number;

/** A `ref` met in a value, with what its schema says about it. */
interface Found {
  readonly path: Path;
  readonly id: Id;
  readonly type: string;
  readonly filter: Value | undefined;
}

/** The ids one `list()` call answered. */
interface Listed {
  readonly type: string;
  readonly filter: Value | undefined;
  readonly ids: Promise<ReadonlySet<Id>>;
}

const isList = (value: Value): value is readonly Value[] => Array.isArray(value);

/** Whether `value` has members: a struct, record or union value. */
export const isMembers = (value: Value): value is Readonly<Record<string, Value>> =>
  typeof value === 'object' && value !== null && !isList(value);

/** Every `ref` in `value`; a value of the wrong shape is the codec's to report. */
function* refsIn(schema: ValueSchema, value: Value, path: Path): Generator<Found> {
  switch (schema.type) {
    case 'primitive':
      if (schema.ref !== undefined && (typeof value === 'string' || typeof value === 'number')) {
        yield { path, id: value, type: schema.ref.type, filter: schema.ref.filter };
      }
      return;
    case 'array':
      if (!isList(value)) return;
      for (const [index, item] of value.entries()) {
        yield* refsIn(schema.items, item, [...path, index]);
      }
      return;
    case 'record':
      if (!isMembers(value)) return;
      for (const [key, member] of Object.entries(value)) {
        yield* refsIn(schema.values, member, [...path, key]);
      }
      return;
    case 'struct':
      if (!isMembers(value)) return;
      for (const [name, field] of Object.entries(schema.fields)) {
        const member = Object.hasOwn(value, name) ? value[name] : undefined;
        if (member !== undefined) yield* refsIn(field, member, [...path, name]);
      }
      return;
    case 'union': {
      if (!isMembers(value)) return;
      const tag = value[schema.tag];
      const variant =
        typeof tag === 'string' && Object.hasOwn(schema.variants, tag)
          ? schema.variants[tag]
          : undefined;
      if (variant === undefined) return;
      // A variant's members sit at the union's own path; the tag is the union's (06 §5).
      const declaresTag = variant.type === 'struct' && Object.hasOwn(variant.fields, schema.tag);
      const members = declaresTag
        ? value
        : Object.fromEntries(Object.entries(value).filter(([name]) => name !== schema.tag));
      yield* refsIn(variant, members, path);
      return;
    }
    case 'void':
      return;
  }
}

/** Every ref type `schema` names, whether or not a value holds such a ref. */
function typesNamed(schema: ValueSchema): readonly string[] {
  switch (schema.type) {
    case 'primitive':
      return schema.ref === undefined ? [] : [schema.ref.type];
    case 'array':
      return typesNamed(schema.items);
    case 'record':
      return typesNamed(schema.values);
    case 'struct':
      return Object.values(schema.fields).flatMap(typesNamed);
    case 'union':
      return Object.values(schema.variants).flatMap(typesNamed);
    case 'void':
      return [];
  }
}

/** The ref types of one driver instance (09 §3.13). */
export class RefTypes {
  readonly #types = new Map<string, RefType>();

  /** Why `type` may not be registered. */
  problem(type: string): string | undefined {
    return this.#types.has(type) ? `ref type ${type}: already registered` : undefined;
  }

  register(type: string, ref: RefType): void {
    this.#types.set(type, ref);
  }

  get(type: string): RefType | undefined {
    return this.#types.get(type);
  }

  #registered(type: string): RefType {
    const ref = this.#types.get(type);
    if (ref === undefined) throw new Error(`ref type ${type}: not registered`);
    return ref;
  }

  /**
   * The refs of `value` that name no object.
   *
   * @throws (rejects) when `schema` names a ref type that is not registered
   */
  async check(schema: ValueSchema, value: Value): Promise<readonly RefFailure[]> {
    // All types are looked up first, so no `list()` is left running when one is missing.
    for (const type of typesNamed(schema)) this.#registered(type);
    const refs = [...refsIn(schema, value, [])].map((found) => ({
      ...found,
      ref: this.#registered(found.type),
    }));
    // Objects change at runtime, so what `list()` answered is kept for this check only.
    const listed: Listed[] = [];
    const exists = async ({ id, type, filter, ref }: (typeof refs)[number]): Promise<boolean> => {
      if (ref.has !== undefined) return ref.has(id, filter);
      let entry = listed.find(
        (each) => each.type === type && isDeepStrictEqual(each.filter, filter),
      );
      if (entry === undefined) {
        const ids = ref.list(filter).then((choices) => new Set(choices.map((c) => c.id)));
        entry = { type, filter, ids };
        listed.push(entry);
      }
      return (await entry.ids).has(id);
    };
    const failures = await Promise.all(
      refs.map(async (found) =>
        (await exists(found))
          ? []
          : [{ path: found.path, detail: `unknown ${found.type} '${String(found.id)}'` }],
      ),
    );
    return failures.flat();
  }
}
