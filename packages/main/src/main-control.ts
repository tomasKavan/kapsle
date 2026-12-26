import type { MainControl } from '@kapsle/module-sdk';

/** `main`'s side of the control channel of the `main` driver (03 §2.2). */
export function createMainControl(): MainControl {
  const stub = (member: keyof MainControl) => (): never => {
    throw new Error(`NotImplemented: MainControl.${member}`);
  };
  return {
    snapshot: stub('snapshot'),
    onChange: stub('onChange'),
    validate: stub('validate'),
    apply: stub('apply'),
    restart: stub('restart'),
    reload: stub('reload'),
    restartDaemon: stub('restartDaemon'),
  };
}
