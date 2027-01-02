/** Runs before each file of the project `e2e-rig`, so that none can forget its start (test-rig/02 §4). */
import { platform, startOnBaseConfig, startOnRig } from './platform-rig.js';

// in this order
startOnRig(platform);
startOnBaseConfig(platform);
