/** A definition id, taken apart (38 §2). */
export interface DefinitionId {
  readonly id: string;
  /** Read from the config directory, not from a plugin. */
  readonly custom: boolean;
  readonly transport: string;
}

// A name starts with a letter or digit, so no segment can be `..`.
const PATTERN = /^(custom\/)?(modbus|onewire)(\/[a-z0-9][a-z0-9._-]*){2}$/;

/** @returns `undefined` for a malformed id */
export function definitionId(id: string): DefinitionId | undefined {
  const transport = PATTERN.exec(id)?.[2];
  if (transport === undefined) return undefined;
  return { id, custom: id.startsWith('custom/'), transport };
}
