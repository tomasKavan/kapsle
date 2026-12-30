import { startRawLine, startSim, type RawLine, type Sim } from '@kapsle/simulator';
import { onTestFinished } from 'vitest';

/** Starts one simulated line and closes it after the test (basics/03 §2.1). */
export async function startSimulator(opts: Parameters<typeof startSim>[0]): Promise<Sim> {
  const sim = await startSim(opts);
  onTestFinished(() => sim.close());
  return sim;
}

/** Starts one raw line and closes it after the test (simulator/01 §6). */
export async function startSimulatedRawLine(
  opts: Parameters<typeof startRawLine>[0],
): Promise<RawLine> {
  const line = await startRawLine(opts);
  onTestFinished(() => line.close());
  return line;
}
