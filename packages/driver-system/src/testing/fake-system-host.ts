import type {
  FileRead,
  FileStat,
  FsStats,
  HostAddress,
  HostResult,
  SystemHost,
} from '../system-host.js';

/** One call the fake received. */
export type HostCall =
  | { readonly op: 'readFile'; readonly path: string; readonly maxBytes: number }
  | { readonly op: 'statFile'; readonly path: string }
  | {
      readonly op: 'readFileAt';
      readonly path: string;
      readonly offset: number;
      readonly maxBytes: number;
    }
  | { readonly op: 'readDir'; readonly path: string }
  | { readonly op: 'statfs'; readonly path: string }
  | { readonly op: 'networkInterfaces' };

type HangingOp = 'readFile' | 'statFile' | 'readFileAt' | 'readDir' | 'statfs';

function unreadable(detail: string): HostResult<never> {
  return { ok: false, kind: 'unreadable', detail };
}

/** A scripted host: it answers what the test put in. Whatever was not put in is unreadable. */
export class FakeSystemHost implements SystemHost {
  readonly #files = new Map<string, Uint8Array>();
  readonly #inodes = new Map<string, number>();
  #lastInode = 0;
  readonly #dirs = new Set<string>();
  readonly #stats = new Map<string, FsStats>();
  readonly #hanging = new Map<string, (() => void)[]>();
  #interfaces: Readonly<Record<string, readonly HostAddress[]>> | undefined = {};
  readonly #calls: HostCall[] = [];

  get calls(): readonly HostCall[] {
    return this.#calls;
  }

  /** The file keeps its inode; one that was not there, or was removed, gets a new one. */
  setFile(path: string, content: string | Uint8Array): void {
    if (!this.#files.has(path)) this.#inodes.set(path, ++this.#lastInode);
    this.#files.set(
      path,
      typeof content === 'string' ? new TextEncoder().encode(content) : content,
    );
  }

  removeFile(path: string): void {
    this.#files.delete(path);
  }

  /** A directory entry with nothing in it: listed by its parent, its files unreadable. */
  addDir(path: string): void {
    this.#dirs.add(path);
  }

  /** `undefined` makes `statfs` of the mount fail. */
  setStatfs(path: string, stats: FsStats | undefined): void {
    if (stats === undefined) this.#stats.delete(path);
    else this.#stats.set(path, stats);
  }

  /** `undefined` makes `networkInterfaces` fail. */
  setNetworkInterfaces(
    interfaces: Readonly<Record<string, readonly HostAddress[]>> | undefined,
  ): void {
    this.#interfaces = interfaces;
  }

  /**
   * Later calls of `op` on `path` do not return.
   *
   * @returns lets the waiting calls return, and the later ones too
   */
  hang(op: HangingOp, path: string): () => void {
    const key = `${op} ${path}`;
    const waiting: (() => void)[] = [];
    this.#hanging.set(key, waiting);
    return () => {
      this.#hanging.delete(key);
      for (const resume of waiting.splice(0)) resume();
    };
  }

  async readFile(path: string, maxBytes: number): Promise<HostResult<Uint8Array>> {
    this.#calls.push({ op: 'readFile', path, maxBytes });
    await this.#wait('readFile', path);
    const content = this.#files.get(path);
    return content === undefined
      ? unreadable(`no file ${path}`)
      : { ok: true, value: content.slice(0, maxBytes) };
  }

  async statFile(path: string): Promise<HostResult<FileStat>> {
    this.#calls.push({ op: 'statFile', path });
    await this.#wait('statFile', path);
    const file = this.#file(path);
    return file === undefined
      ? unreadable(`no file ${path}`)
      : { ok: true, value: { inode: file.inode, size: file.content.length } };
  }

  async readFileAt(path: string, offset: number, maxBytes: number): Promise<HostResult<FileRead>> {
    this.#calls.push({ op: 'readFileAt', path, offset, maxBytes });
    await this.#wait('readFileAt', path);
    const file = this.#file(path);
    return file === undefined
      ? unreadable(`no file ${path}`)
      : {
          ok: true,
          value: { inode: file.inode, bytes: file.content.slice(offset, offset + maxBytes) },
        };
  }

  async readDir(path: string): Promise<HostResult<readonly string[]>> {
    this.#calls.push({ op: 'readDir', path });
    await this.#wait('readDir', path);
    const prefix = `${path}/`;
    const names = [...this.#files.keys(), ...this.#dirs]
      .filter((entry) => entry.startsWith(prefix))
      .map((entry) => entry.slice(prefix.length).replace(/\/.*$/, ''));
    return names.length === 0 && !this.#dirs.has(path)
      ? unreadable(`no directory ${path}`)
      : { ok: true, value: [...new Set(names)] };
  }

  async statfs(path: string): Promise<HostResult<FsStats>> {
    this.#calls.push({ op: 'statfs', path });
    await this.#wait('statfs', path);
    const stats = this.#stats.get(path);
    return stats === undefined ? unreadable(`no filesystem ${path}`) : { ok: true, value: stats };
  }

  networkInterfaces(): HostResult<Readonly<Record<string, readonly HostAddress[]>>> {
    this.#calls.push({ op: 'networkInterfaces' });
    return this.#interfaces === undefined
      ? unreadable('no network interfaces')
      : { ok: true, value: this.#interfaces };
  }

  #file(path: string): { readonly inode: number; readonly content: Uint8Array } | undefined {
    const content = this.#files.get(path);
    const inode = this.#inodes.get(path);
    return content === undefined || inode === undefined ? undefined : { inode, content };
  }

  async #wait(op: HangingOp, path: string): Promise<void> {
    const waiting = this.#hanging.get(`${op} ${path}`);
    if (waiting !== undefined) await new Promise<void>((resume) => waiting.push(resume));
  }
}
