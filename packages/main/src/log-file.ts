import { once } from 'node:events';
import { createWriteStream, type WriteStream } from 'node:fs';

import { drainStream } from './drain-stream.js';

/** An open log file, appended to (07 §3.3). */
export interface LogFile {
  readonly path: string;
  write(line: string): void;
  /** Resolves when every line written so far has reached the file, or has failed to. */
  flush(): Promise<void>;
  close(): Promise<void>;
}

const closeStream = (stream: WriteStream): Promise<void> =>
  new Promise((resolve) => {
    if (stream.closed) {
      resolve();
      return;
    }
    stream.once('close', resolve);
    stream.end();
  });

/** Rejects when the file cannot be opened; `onError` gets a failure of a later write. */
export async function openLogFile(path: string, onError: (err: Error) => void): Promise<LogFile> {
  const stream = createWriteStream(path, { flags: 'a' });
  await once(stream, 'open');
  stream.on('error', onError);
  return {
    path,
    write: (line) => {
      stream.write(line);
    },
    flush: () => drainStream(stream),
    close: () => closeStream(stream),
  };
}
