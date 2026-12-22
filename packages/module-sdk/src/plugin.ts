import type { CoreKit } from './core-kit.js';

/** The factory a plugin exports (04 §5.1a). `K` is the owner kit of its kind, empty by default. */
export type Plugin<T, K extends object = object> = (kit: CoreKit & K) => T | Promise<T>;
