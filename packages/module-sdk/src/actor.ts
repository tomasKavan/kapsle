/** The caller of a method, filled by the api (29 §5). */
export interface Actor {
  /** Whose user namespace: `idp`, `matter`, a plugin's own. */
  readonly realm: string;
  /** The user in that namespace; absent means no user is known. */
  readonly id?: string;
  readonly name?: string;
  /** How sure the api is of the user; absent when the api has no levels. */
  readonly level?: 'l1' | 'l2';
  /** The delegating peer a user's call came through. */
  readonly via?: string;
}
