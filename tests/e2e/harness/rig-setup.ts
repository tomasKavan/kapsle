/** Runs before each file of the project `e2e-rig`, so that none can forget the reset (test-rig/02 §4). */
import { platform, startOnRig } from './platform-rig.js';

startOnRig(platform);
