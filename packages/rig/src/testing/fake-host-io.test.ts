import { hostIoContract } from './contract/index.js';
import { FakeHostIo } from './fake-host-io.js';

hostIoContract(() => {
  const io = new FakeHostIo();
  return {
    io,
    relayOn: (name) => io.relaysOn.includes(name),
    setInput: (name, lit) => {
      io.setInput(name, lit);
    },
    setAnalogIn: (name, volts) => {
      io.setAnalogIn(name, volts);
    },
    volts: (name) => io.volts(name),
  };
});
