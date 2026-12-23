/** Which plugin's factory waits on which, to find the cycles that would never settle (04 §6.2). */
export class WaitGraph<Node> {
  readonly #waits = new Map<Node, Set<Node>>();

  /**
   * Records that `from` waits on `to`.
   *
   * @returns every node of the cycles this wait closes; empty when it closes none
   */
  add(from: Node, to: Node): readonly Node[] {
    const next = this.#waits.get(from) ?? new Set<Node>();
    this.#waits.set(from, next.add(to));
    const fromTo = this.#reachable(to);
    if (!fromTo.has(from)) return [];
    return [...fromTo].filter((node) => this.#reachable(node).has(from));
  }

  /** Forgets what a settled node waited on. */
  settle(node: Node): void {
    this.#waits.delete(node);
  }

  /** The node itself and all it waits on, directly or through others. */
  #reachable(start: Node): ReadonlySet<Node> {
    const seen = new Set([start]);
    // a Set visits what is added while it is iterated
    for (const node of seen) {
      for (const next of this.#waits.get(node) ?? []) seen.add(next);
    }
    return seen;
  }
}
