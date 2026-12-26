import { z } from 'zod';

import { LEVELS, type LogLine } from './system-log.js';

/** A line of the daemon's log (07 §3.5). Its other fields are kept. */
const pinoLine = z
  .object({
    level: z.enum(LEVELS),
    time: z.iso.datetime({ offset: true }),
    msg: z.string().default(''),
    instanceId: z.string().optional(),
    correlationId: z.string().optional(),
  })
  .catchall(z.json());

/** A pino line as 07 §3.5 names its fields; any other line is kept raw (17 §7.1). */
export function parsePinoLine(raw: string): LogLine {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { text: raw };
  }
  const parsed = pinoLine.safeParse(json);
  if (!parsed.success) return { text: raw };

  const { level, time, msg, instanceId, correlationId, ...fields } = parsed.data;
  return {
    time: new Date(time),
    text: msg,
    level,
    ...(instanceId === undefined ? {} : { instanceId }),
    ...(correlationId === undefined ? {} : { correlationId }),
    ...(Object.keys(fields).length === 0 ? {} : { fields }),
  };
}
