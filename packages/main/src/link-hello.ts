import { isInstanceId } from '@kapsle/module-sdk';
import type { ApiId, DriverId, InstanceKind } from '@kapsle/module-sdk';
import { z } from 'zod';

/** The first frame of every connection: the connecting side names its instance (05 §11). */
export interface LinkHello {
  readonly v: 1;
  readonly instanceId: DriverId | ApiId;
  readonly instanceType: InstanceKind;
}

const shape = z.object({
  v: z.literal(1),
  instanceId: z.string().refine(isInstanceId),
  instanceType: z.enum(['driver', 'api']),
});

const hello = z.custom<LinkHello>().refine((value) => shape.safeParse(value).success);

/** Shape only. Never throws. */
export function isLinkHello(value: unknown): value is LinkHello {
  return hello.safeParse(value).success;
}
