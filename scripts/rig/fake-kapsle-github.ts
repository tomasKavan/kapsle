import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { Artifact, KapsleGitHub, WorkflowRun } from './kapsle-github.ts';

export type KapsleGitHubCall =
  | { readonly kind: 'runsOf'; readonly sha: string }
  | { readonly kind: 'artifactsOf'; readonly runId: number }
  | { readonly kind: 'download'; readonly artifactId: number };

interface Stored {
  readonly runId: number;
  readonly artifact: Artifact;
  readonly files: Readonly<Record<string, string>>;
}

/** For tests: it knows the runs and artifacts it was given. */
export class FakeKapsleGitHub implements KapsleGitHub {
  readonly calls: KapsleGitHubCall[] = [];
  readonly #runs: WorkflowRun[] = [];
  readonly #stored: Stored[] = [];

  addRun(run: WorkflowRun): void {
    this.#runs.push(run);
  }

  /** @param files name → content */
  addArtifact(runId: number, artifact: Artifact, files: Readonly<Record<string, string>>): void {
    this.#stored.push({ runId, artifact, files });
  }

  runsOf(sha: string): Promise<readonly WorkflowRun[]> {
    this.calls.push({ kind: 'runsOf', sha });
    return Promise.resolve(this.#runs.filter((run) => run.headSha === sha));
  }

  artifactsOf(runId: number): Promise<readonly Artifact[]> {
    this.calls.push({ kind: 'artifactsOf', runId });
    const ofRun = this.#stored.filter((stored) => stored.runId === runId);
    return Promise.resolve(ofRun.map(({ artifact }) => artifact));
  }

  async download(artifactId: number, dir: string): Promise<void> {
    this.calls.push({ kind: 'download', artifactId });
    const found = this.#stored.find(({ artifact }) => artifact.id === artifactId);
    if (found === undefined || found.artifact.expired) {
      throw new Error(`artifact ${String(artifactId)} cannot be downloaded`);
    }
    for (const [name, content] of Object.entries(found.files)) {
      await writeFile(path.join(dir, name), content);
    }
  }
}
