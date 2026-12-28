import { createKit, type DevicePlugin, type DeviceType, type MethodType } from '@kapsle/module-sdk';

import { MODBUS_EXCEPTION_KINDS, type ModbusExceptionKind } from './modbus-exception-kind.js';

// The Raw Relay Driver's device (11 §6). A request's deadline is on the envelope, not in the args.

/** The args of the four reads. */
export interface ModbusReadArgs {
  readonly unitId: number;
  readonly address: number;
  readonly count: number;
}

/** The args of `writeSingleCoil`. */
export interface ModbusWriteSingleCoilArgs {
  readonly unitId: number;
  readonly address: number;
  readonly value: boolean;
}

/** The args of `writeSingleRegister`. */
export interface ModbusWriteSingleRegisterArgs {
  readonly unitId: number;
  readonly address: number;
  readonly value: number;
}

/** The args of `writeMultipleCoils`. */
export interface ModbusWriteMultipleCoilsArgs {
  readonly unitId: number;
  readonly address: number;
  readonly values: readonly boolean[];
}

/** The args of `writeMultipleRegisters`. */
export interface ModbusWriteMultipleRegistersArgs {
  readonly unitId: number;
  readonly address: number;
  readonly values: readonly number[];
}

/** The args of `updateRegister`. */
export interface ModbusUpdateRegisterArgs {
  readonly unitId: number;
  readonly address: number;
  readonly mask: number;
  readonly value: number;
}

/** The args of `health`. */
export interface ModbusHealthArgs {
  /** `undefined` asks for the whole line. */
  readonly unitId: number | undefined;
}

/** `ModbusHealth` as it crosses the wire. */
export interface ModbusRawHealth {
  /** One of `ModbusHealth.state`. */
  readonly state: string;
  readonly consecutiveFailures: number;
  /** Absent for `null`. */
  readonly lastSuccessAt: Date | undefined;
}

type ModbusMethod<R, A> = MethodType<R, A, ModbusExceptionKind>;

/** The type of `MODBUS_RAW`. */
export type ModbusRaw = DeviceType<{
  readonly readCoils: ModbusMethod<readonly boolean[], ModbusReadArgs>;
  readonly readDiscreteInputs: ModbusMethod<readonly boolean[], ModbusReadArgs>;
  readonly readHoldingRegisters: ModbusMethod<readonly number[], ModbusReadArgs>;
  readonly readInputRegisters: ModbusMethod<readonly number[], ModbusReadArgs>;
  readonly writeSingleCoil: ModbusMethod<boolean, ModbusWriteSingleCoilArgs>;
  readonly writeSingleRegister: ModbusMethod<number, ModbusWriteSingleRegisterArgs>;
  readonly writeMultipleCoils: ModbusMethod<void, ModbusWriteMultipleCoilsArgs>;
  readonly writeMultipleRegisters: ModbusMethod<void, ModbusWriteMultipleRegistersArgs>;
  readonly updateRegister: ModbusMethod<number, ModbusUpdateRegisterArgs>;
  readonly health: MethodType<ModbusRawHealth, ModbusHealthArgs>;
}>;

const { device, method, Values } = createKit('device');

const readArgs = Values.struct({
  unitId: Values.uint16(),
  address: Values.uint16(),
  count: Values.uint16(),
});
const singleCoilArgs = Values.struct({
  unitId: Values.uint16(),
  address: Values.uint16(),
  value: Values.bool(),
});
const singleRegisterArgs = Values.struct({
  unitId: Values.uint16(),
  address: Values.uint16(),
  value: Values.uint16(),
});
const multipleCoilsArgs = Values.struct({
  unitId: Values.uint16(),
  address: Values.uint16(),
  values: Values.array(Values.bool()),
});
const multipleRegistersArgs = Values.struct({
  unitId: Values.uint16(),
  address: Values.uint16(),
  values: Values.array(Values.uint16()),
});
const updateRegisterArgs = Values.struct({
  unitId: Values.uint16(),
  address: Values.uint16(),
  mask: Values.uint16(),
  value: Values.uint16(),
});
const healthArgs = Values.struct({ unitId: Values.optional(Values.uint16()) });
const healthResult = Values.struct({
  state: Values.string(),
  consecutiveFailures: Values.uint32(),
  lastSuccessAt: Values.optional(Values.timestamp()),
});

const errorKinds = MODBUS_EXCEPTION_KINDS;

/** FC1. */
export const READ_COILS: ModbusRaw['fields']['readCoils'] = method(
  'none',
  Values.array(Values.bool()),
  readArgs,
  { errorKinds },
);
/** FC2. */
export const READ_DISCRETE_INPUTS: ModbusRaw['fields']['readDiscreteInputs'] = method(
  'none',
  Values.array(Values.bool()),
  readArgs,
  { errorKinds },
);
/** FC3. */
export const READ_HOLDING_REGISTERS: ModbusRaw['fields']['readHoldingRegisters'] = method(
  'none',
  Values.array(Values.uint16()),
  readArgs,
  { errorKinds },
);
/** FC4. */
export const READ_INPUT_REGISTERS: ModbusRaw['fields']['readInputRegisters'] = method(
  'none',
  Values.array(Values.uint16()),
  readArgs,
  { errorKinds },
);
/** FC5. */
export const WRITE_SINGLE_COIL: ModbusRaw['fields']['writeSingleCoil'] = method(
  'mutates',
  Values.bool(),
  singleCoilArgs,
  { errorKinds },
);
/** FC6. */
export const WRITE_SINGLE_REGISTER: ModbusRaw['fields']['writeSingleRegister'] = method(
  'mutates',
  Values.uint16(),
  singleRegisterArgs,
  { errorKinds },
);
/** FC15. */
export const WRITE_MULTIPLE_COILS: ModbusRaw['fields']['writeMultipleCoils'] = method(
  'mutates',
  Values.void,
  multipleCoilsArgs,
  { errorKinds },
);
/** FC16. */
export const WRITE_MULTIPLE_REGISTERS: ModbusRaw['fields']['writeMultipleRegisters'] = method(
  'mutates',
  Values.void,
  multipleRegistersArgs,
  { errorKinds },
);
/** FC3 + FC6 in one hold of the line. */
export const UPDATE_REGISTER: ModbusRaw['fields']['updateRegister'] = method(
  'mutates',
  Values.uint16(),
  updateRegisterArgs,
  { errorKinds },
);

/** Not a function code: how a `modbus-relay` facade learns the owner's breaker state. */
export const HEALTH: ModbusRaw['fields']['health'] = method('none', healthResult, healthArgs);

/** `modbus-kit.raw` (11 §6): ten methods and no `@`. */
export const MODBUS_RAW: ModbusRaw = device('modbus-kit.raw', {
  readCoils: READ_COILS,
  readDiscreteInputs: READ_DISCRETE_INPUTS,
  readHoldingRegisters: READ_HOLDING_REGISTERS,
  readInputRegisters: READ_INPUT_REGISTERS,
  writeSingleCoil: WRITE_SINGLE_COIL,
  writeSingleRegister: WRITE_SINGLE_REGISTER,
  writeMultipleCoils: WRITE_MULTIPLE_COILS,
  writeMultipleRegisters: WRITE_MULTIPLE_REGISTERS,
  updateRegister: UPDATE_REGISTER,
  health: HEALTH,
});

/** The `device` plugin the manifest names. */
export const modbusRawDevice: DevicePlugin<ModbusRaw['fields']> = () => MODBUS_RAW;
