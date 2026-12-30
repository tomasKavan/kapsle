/** This package's own npm name. */
export const packageName: string = '@kapsle/driver-onboard';

export type { OnboardConfig } from './onboard-config.js';
export type { OnboardDeps } from './onboard-deps.js';
export type { OnboardKit } from './onboard-kit.js';
export { createOnboardPlugin, onboardPlugin } from './onboard-plugin.js';
