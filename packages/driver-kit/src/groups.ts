import type { GroupEntry, GroupId } from '@kapsle/module-sdk';

/** The groups of one driver instance, at most two levels (09 §3.8). */
export class Groups {
  readonly #entries = new Map<GroupId, GroupEntry>();

  has(id: GroupId): boolean {
    return this.#entries.has(id);
  }

  get(id: GroupId): GroupEntry | undefined {
    return this.#entries.get(id);
  }

  all(): readonly (readonly [GroupId, GroupEntry])[] {
    return [...this.#entries];
  }

  /** Why `id` may not be defined with this entry. */
  problem(id: GroupId, { parent }: GroupEntry): string | undefined {
    if (parent === undefined) return undefined;
    if (parent === id) return `group ${id}: it is its own parent`;
    const above = this.#entries.get(parent);
    if (above === undefined) return `group ${id}: unknown parent ${parent}`;
    if (above.parent !== undefined) return `group ${id}: parent ${parent} has a parent`;
    const isParent = [...this.#entries.values()].some((other) => other.parent === id);
    return isParent ? `group ${id}: a parent group takes no parent` : undefined;
  }

  define(id: GroupId, entry: GroupEntry): void {
    this.#entries.set(id, entry);
  }

  /**
   * Its child groups lose their parent.
   *
   * @returns the groups that changed, `id` first; none when `id` is not defined
   */
  remove(id: GroupId): readonly GroupId[] {
    if (!this.#entries.delete(id)) return [];
    const changed = [id];
    for (const [child, entry] of this.#entries) {
      if (entry.parent !== id) continue;
      const orphan: { -readonly [K in keyof GroupEntry]: GroupEntry[K] } = { ...entry };
      delete orphan.parent;
      this.#entries.set(child, orphan);
      changed.push(child);
    }
    return changed;
  }
}
