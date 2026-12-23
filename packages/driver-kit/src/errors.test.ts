import { describe, expect, it } from 'vitest';

import { DomainRefusal } from './domain-refusal.js';
import { RejectedPayload } from './rejected-payload.js';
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
});
