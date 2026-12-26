import { Values, type Level, type Value, type ValueType } from '@kapsle/module-sdk';

/** A point in one log source, opaque to a client (17 §7). */
export type LogCursor = string;

/** The arguments of `log` (17 §7). */
export interface LogQuery {
  /** A ref of type `system.logSource`. */
  readonly source: string;
  /** The lines after this cursor. */
  readonly since?: LogCursor | undefined;
  /** A page of lines before this cursor. */
  readonly before?: LogCursor | undefined;
  /** Default 200, at most 200. */
  readonly limit?: number | undefined;
  /** A line without a level passes only when this is absent. */
  readonly minLevel?: Level | undefined;
  /** Only lines this instance wrote. */
  readonly instanceId?: string | undefined;
}

/** One line of a log source (17 §7). */
export interface LogLine {
  readonly time?: Date | undefined;
  /** A pino line's `msg`, or the raw line. */
  readonly text: string;
  readonly level?: Level | undefined;
  readonly instanceId?: string | undefined;
  readonly correlationId?: string | undefined;
  /** The rest of a pino line. */
  readonly fields?: Readonly<Record<string, Value>> | undefined;
}

/** The result of `log` (17 §7). */
export interface LogPage {
  /** Oldest first. */
  readonly lines: readonly LogLine[];
  /** The next `since`. */
  readonly cursor: LogCursor;
  /** The next `before`; absent at the start of what is kept. */
  readonly older?: LogCursor | undefined;
}

/** The levels of 07 §3.6, lowest first. */
export const LEVELS: readonly ['trace', 'debug', 'info', 'warn', 'error', 'fatal'] = [
  'trace',
  'debug',
  'info',
  'warn',
  'error',
  'fatal',
];

const levelString = Values.string({ enumValues: LEVELS });

/** `Values.string` gives a `string`: decoding narrows it to a `Level`. */
const level: ValueType<Level | undefined> = Values.optional<Level>({
  schema: levelString.schema,
  codec: {
    decode: (wire) => {
      const sent = levelString.codec.decode(wire);
      const known = LEVELS.find((candidate) => candidate === sent);
      if (known === undefined) throw new Error('not a level');
      return known;
    },
    encode: (value) => levelString.codec.encode(value),
    validate: (wire) => levelString.codec.validate(wire),
  },
});

const json = Values.json();

/** `Values.json` decodes to `unknown`; what it accepts is the wire `Value` itself. */
const jsonValue: ValueType<Value> = {
  schema: json.schema,
  codec: {
    decode: (wire) => {
      json.codec.decode(wire);
      return wire;
    },
    encode: (value) => json.codec.encode(value),
    validate: (wire) => json.codec.validate(wire),
  },
};

/** The value type of the arguments of `log`. */
export const LogQuery: ValueType<LogQuery> = Values.struct({
  source: Values.string({ ref: { type: 'system.logSource' } }),
  since: Values.optional(Values.string()),
  before: Values.optional(Values.string()),
  limit: Values.optional(Values.uint32()),
  minLevel: level,
  instanceId: Values.optional(Values.string()),
});

/** The value type of the result of `log`. */
export const LogPage: ValueType<LogPage> = Values.struct({
  lines: Values.array(
    Values.struct({
      time: Values.optional(Values.timestamp()),
      text: Values.string(),
      level,
      instanceId: Values.optional(Values.string()),
      correlationId: Values.optional(Values.string()),
      fields: Values.optional(Values.record(jsonValue)),
    }),
  ),
  cursor: Values.string(),
  older: Values.optional(Values.string()),
});
