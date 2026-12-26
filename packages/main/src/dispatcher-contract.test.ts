// `messagingContract` against the real dispatcher, without a socket (05 §13): the module is a driver
// `self` linked to a driver `kv`, and a consumer the test plays asks it.
import { driverId, parseAddress } from '@kapsle/module-sdk';
import { messagingContract } from '@kapsle/module-sdk/testing/contract';

import { consumer, kv, world } from './testing/dispatcher-fixtures.js';

const self = driverId('self');

messagingContract(async () => {
  const w = world();
  const peer = await w.dispatcher('kv', 'driver');
  const module = await w.dispatcher('self', 'driver', [kv]);
  const asking = await consumer(w, self);
  return {
    messaging: module.messaging,
    clock: w.clock,
    peer: (id, given) => {
      if (id !== kv) throw new Error(`no driver for ${id} in this harness`);
      const { onRequest, onEmit, expand } =
        typeof given === 'function'
          ? { onRequest: given, onEmit: undefined, expand: undefined }
          : given;
      peer.messaging.onRequest(onRequest);
      if (expand !== undefined) peer.messaging.onSubscribe(expand);
      onEmit?.((changed, value) => {
        peer.messaging.emit(changed, value);
      });
    },
    linkDown: (id) => {
      w.linkDown(id);
    },
    linkUp: (id) => {
      w.linkUp(id);
    },
    privateLinks: (...ids) => {
      module.setPrivateLinks(ids);
    },
    request: async ({ address, method, payload }) => {
      // The contract names the module by its peer's id; on a wire it is asked by its own.
      const res = await asking.ask(
        method,
        parseAddress(address).tail,
        payload === undefined ? {} : { payload },
      );
      if (res === undefined) throw new Error(`no answer to ${method} ${address}`);
      return res;
    },
  };
});
