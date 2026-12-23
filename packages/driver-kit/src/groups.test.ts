import { groupId, tail, type GroupEntry } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import type { DriverKit } from './driver-kit.js';
import { boot, fatalsOf, ro } from './testing/bind-fixtures.js';

const define = (kit: DriverKit, id: string, parent?: string) => {
  const entry: GroupEntry = {
    label: { en: id },
    ...(parent === undefined ? {} : { parent: groupId(parent) }),
  };
  kit.defineGroup(groupId(id), entry);
};

const bindIn = (kit: DriverKit, at: string, group: string) =>
  kit.bindDevice(tail(at), ro, { '@': {} }, { group: groupId(group) });

describe('groups', () => {
  it('[09 §8] a device binds into a defined group and into a child group', () => {
    const { ctx, kit } = boot();
    define(kit, '2');
    define(kit, '2/ro', '2');

    expect(bindIn(kit, 'a', '2').group).toBe('2');
    expect(bindIn(kit, 'b', '2/ro').group).toBe('2/ro');
    expect(ctx.fatal).toEqual([]);
  });

  it('[09 §8] binding with an undefined group is fatal', () => {
    const { ctx, kit } = boot();

    expect(fatalsOf(ctx, () => bindIn(kit, 'a', 'none'))).not.toEqual([]);
  });

  it('[09 §8] a group whose parent has a parent is fatal', () => {
    const { ctx, kit } = boot();
    define(kit, 'a');
    define(kit, 'b', 'a');

    expect(
      fatalsOf(ctx, () => {
        define(kit, 'c', 'b');
      }),
    ).not.toEqual([]);
  });

  it('[09 §8] a group naming an unknown parent is fatal', () => {
    const { ctx, kit } = boot();

    expect(
      fatalsOf(ctx, () => {
        define(kit, 'c', 'none');
      }),
    ).not.toEqual([]);
  });

  it('[09 §3.8] giving a parent group a parent of its own is fatal', () => {
    const { ctx, kit } = boot();
    define(kit, 'p');
    define(kit, 'c', 'p');
    define(kit, 'q');

    expect(
      fatalsOf(ctx, () => {
        define(kit, 'p', 'q');
      }),
    ).not.toEqual([]);
  });

  it('[09 §3.8] defining a group again changes it and is not fatal', () => {
    const { ctx, kit } = boot();
    define(kit, 'p');
    define(kit, 'c', 'p');

    define(kit, 'c');
    // only a group without a parent can be one
    define(kit, 'g', 'c');

    expect(ctx.fatal).toEqual([]);
  });

  it('[09 §3.8] removeGroup leaves its devices without a group', () => {
    const { kit } = boot();
    define(kit, 'p');
    define(kit, 'q');
    bindIn(kit, 'a', 'p');
    bindIn(kit, 'b', 'q');

    kit.removeGroup(groupId('p'));

    expect(kit.find(tail('a'))).toBeDefined();
    expect(kit.find(tail('a'))).not.toHaveProperty('group');
    expect(kit.find(tail('b'))?.group).toBe('q');
    expect(kit.list().find((bound) => bound.tail === 'a')).not.toHaveProperty('group');
  });

  it('[09 §3.8] removeGroup leaves its child groups without a parent', () => {
    const { ctx, kit } = boot();
    define(kit, 'p');
    define(kit, 'c', 'p');

    kit.removeGroup(groupId('p'));
    // only a group without a parent can be one
    define(kit, 'g', 'c');

    expect(ctx.fatal).toEqual([]);
  });

  it('[09 §3.8] binding into a removed group is fatal', () => {
    const { ctx, kit } = boot();
    define(kit, 'p');
    kit.removeGroup(groupId('p'));

    expect(fatalsOf(ctx, () => bindIn(kit, 'a', 'p'))).not.toEqual([]);
  });
});
