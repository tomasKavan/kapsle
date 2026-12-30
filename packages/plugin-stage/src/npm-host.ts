/** One child process to start, without a shell. */
export interface NpmCommand {
  /** The running Node, `NpmHost.execPath`. */
  readonly file: string;
  /** First the path of the `npm` beside `file`, then npm's own arguments. */
  readonly args: readonly string[];
  readonly cwd: string;
  /** The whole environment of the child; nothing is inherited. */
  readonly env: Readonly<Record<string, string>>;
}

/** How a child ended. `code` is `null` when a signal ended it. */
export type NpmExit =
  | {
      readonly kind: 'exited';
      readonly code: number | null;
      readonly stdout: string;
      readonly stderr: string;
    }
  | { readonly kind: 'not-started'; readonly message: string };

/** A started child process. */
export interface NpmChild {
  /** Never rejects. Settles after `kill` too, once the process is gone. */
  readonly ended: Promise<NpmExit>;
  /** Ends the process at once, by `SIGKILL`. */
  kill(): void;
}

/** All that the real `NpmRunner` asks of the process it runs in. */
export interface NpmHost {
  /** The path of the running Node. */
  readonly execPath: string;
  /** The environment of this process. */
  readonly env: Readonly<Record<string, string | undefined>>;
  start(command: NpmCommand): NpmChild;
}
