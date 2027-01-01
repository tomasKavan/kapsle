import type { DutEntry, DutName, DutSsh } from '@kapsle/rig';

/** Where a DUT takes an SSH login. */
export type SshLogin = Pick<DutEntry, 'host' | 'ssh'>;

/**
 * Runs commands on the DUTs with the program `ssh` of `PATH`. At the deadline its process is
 * stopped.
 *
 * @param logins `duts` of `rig.yaml`
 */
export function createDutSsh(logins: Readonly<Record<DutName, SshLogin>>): DutSsh {
  return {
    run: (dut) => Promise.reject(new Error(`NotImplemented: ssh ${logins[dut].host}`)),
  };
}
