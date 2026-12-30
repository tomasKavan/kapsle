import { describe, expect, it } from 'vitest';

import { DomainRefusal } from './domain-refusal.js';
import { RejectedPayload } from './rejected-payload.js';
import { SourceTimeout } from './source-timeout.js';
import { SourceUnreachable } from './source-unreachable.js';

describe('the errors a handler throws', () => {
  it('[09 §3.6] are distinct Error classes that keep their argument', () => {
    const rejected = new RejectedPayload('AO is in voltage mode');
    const unreachable = new SourceUnreachable('the relay is down');
    const refused = new DomainRefusal('locked');

    expect(rejected.detail).toBe('AO is in voltage mode');
    expect(unreachable.detail).toBe('the relay is down');
    expect(refused.kind).toBe('locked');

    const classes = [RejectedPayload, SourceUnreachable, DomainRefusal];
    [rejected, unreachable, refused].forEach((error, i) => {
      expect(error).toBeInstanceOf(Error);
      expect(classes.map((type) => error instanceof type)).toEqual(classes.map((_, j) => i === j));
    });
  });

  it('[09 §3.6] SourceTimeout is an Error class of its own that keeps its detail', () => {
    const timeout = new SourceTimeout('no reply to the write');

    expect(timeout.detail).toBe('no reply to the write');
    expect(timeout).toBeInstanceOf(Error);
    for (const other of [RejectedPayload, SourceUnreachable, DomainRefusal]) {
      expect(timeout).not.toBeInstanceOf(other);
      expect(new other('locked')).not.toBeInstanceOf(SourceTimeout);
    }
  });
});
