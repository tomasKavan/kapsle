/** An instance, named as in config paths: a driver and an api may share an id (03 §2.2). */
export type InstanceKey = `drivers.${string}` | `apis.${string}`;
