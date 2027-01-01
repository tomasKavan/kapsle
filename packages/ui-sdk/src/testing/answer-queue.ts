/** Questions to the user and their answers, matched in order, whichever comes first. */
export class AnswerQueue<T> {
  readonly #open: ((answer: T) => void)[] = [];
  readonly #early: { readonly answer: T }[] = [];

  ask(): Promise<T> {
    const early = this.#early.shift();
    if (early !== undefined) return Promise.resolve(early.answer);
    return new Promise((resolve) => {
      this.#open.push(resolve);
    });
  }

  answer(answer: T): void {
    const resolve = this.#open.shift();
    if (resolve === undefined) this.#early.push({ answer });
    else resolve(answer);
  }
}
