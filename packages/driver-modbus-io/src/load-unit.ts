import { readFile } from 'node:fs/promises';

import {
  loadDefinition,
  type Loaded,
  type ResolvedDefinition,
  type UnresolvedDefinition,
} from '@kapsle/hw-definitions';
import type { HwModbusKit } from '@kapsle/modbus-kit';
import { resolveText, type InstanceContext } from '@kapsle/module-sdk';

/** A configured unit with its definition, before and after its addresses are resolved. */
export interface LoadedUnit {
  readonly unit: number;
  readonly definition: UnresolvedDefinition;
  readonly resolved: ResolvedDefinition;
}

/**
 * Loads and resolves the definition of one unit, its binders and its handshake (15 §9).
 *
 * @throws Error when any of them does not resolve; the message names the unit and the definition
 */
export async function loadUnit(
  { unit, definition: id }: { readonly unit: number; readonly definition: string },
  hw: HwModbusKit,
  { plugins, configDir }: InstanceContext,
): Promise<LoadedUnit> {
  try {
    const definition = valueOf(
      await loadDefinition(id, {
        plugins,
        configDir,
        readFile: (path) => readFile(path, 'utf8'),
      }),
    );
    const resolved = valueOf(await hw.resolveDefinition(definition));
    if (definition.handshake !== 'none') await hw.resolveHandshake(definition.handshake);
    return { unit, definition, resolved };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`unit ${String(unit)}, definition "${id}": ${detail}`, { cause: error });
  }
}

function valueOf<T>(loaded: Loaded<T>): T {
  if (loaded.ok) return loaded.value;
  const issues = loaded.issues.map(
    ({ path, message }) => `${path.join('.')} ${resolveText(message, ['en'])}`,
  );
  throw new Error(issues.join('; '));
}
