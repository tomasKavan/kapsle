# Testing

There are 3 services to be regularly, properly and thoroughly tested:

- `kapsle` service - this is the core of testing,
- helper simulator services and
- rig control service.

Simulator services and rig control service is tested only by first tier - unit tests. These components are made only to enable E2E testing of the `kapsle`. 

## 1. How to test

3 tiers of testing are unit, simulator and hardware test rig. 

### 1.1. Tier 1: Unit testing

A unit test checks one module on its own. Whatever joins modules or talks to a transport is Tier 2 (simulated) or Tier 3 (real hardware).

Unit tests use vitest. Run them with `npm run test` (`vitest run`); watch mode is `npm run test:watch` (`vitest`).

#### 1.1.1. What a unit test may touch
Allowed: the module under test, fakes of everything else (see [1.1.6](#116-shared-fakes-kapsletesting)), fake timers, a temp directory.

Not allowed: the simulator, any transport (real or virtual), sockets, child processes, real time, and the real code of anything that does I/O or runs on its own (a transport, a driver, an api). Libraries the module is built on that do no I/O (e.g. `module-sdk`, `driver-kit`) are used as they are.

```ts
// Sketch. Transport and clock are fakes; only the driver is real.
const transport = new FakeModbusTransport()
const clock = new FakeClock()
const driver = createDriver({ transport, clock })

transport.reply(readHolding(unit, 0x10, 1), [0x0123])
clock.advance(5_000)
expect(await driver.get('temperature')).toBe(29.1)
```

Tier 1 reads no files from `fixtures/`. One exception: the simulator's own validation (see [1.2.6.2](#1262-simulator-validation)).

#### 1.1.2. One test module per component
Each component of `kapsle`, the simulators and the rig control service has its own test module, `src/**/*.test.ts`, next to its subject. Include boundary scenarios and the module's basic functionality.

#### 1.1.3. Unit test focus
Always test at least codecs, data types, data conversions, address computations, framing, timeouts, counters and similar.

#### 1.1.4. Design unit tests before coding
Read the design doc first. Its **Tests** section lists the Tier 1 cases; design the tests from it before you write the code.

#### 1.1.5. Unit tests are fast
The whole battery finishes under 2 minutes.

Run them on every save, or at least before every commit. CI runs them on every PR.

#### 1.1.6. Shared fakes: `@kapsle/testing`
Fakes of the interfaces other modules offer live in one private package, `@kapsle/testing`: `FakeClock`, `FakeModbusTransport`, `FakeLineTransport`, `FakeRemoteLink`, `FakeMainControl`, a fake WS client. It is a devDependency only and is never published.

- It imports `module-sdk` at runtime and every other package with `import type` only. This keeps the package graph free of cycles.
- A fake follows the interface, not the implementation. When the interface changes, the fake changes.
- A fake used by one package only stays in that package's tests. So does a fixture driver built on `driver-kit`.

#### 1.1.7. Type-level contracts
A promise made at compile time is tested with `expectTypeOf` and `@ts-expect-error` in `*.test-d.ts` files, run by vitest `typecheck`.

```ts
// Sketch. F has no '@' key, so `get` must not compile
// @ts-expect-error
remoteDevice<{ a: number }>(driver).get()
```

#### 1.1.8. UI code
Tier 1 tests plain TypeScript logic only: no DOM, no emulated browser. Keep logic out of `.vue` files; a component only shows what a function returned.

```ts
// plain TS: Tier 1
groupRows(introspection): Section[]

// Vue component: thin, no Tier 1 test
<EndpointList :sections="groupRows(intro)" />
```

Rendering, routing and the real WS connection are Tier 2.

#### 1.1.9. Coverage floors
Branch-coverage floors are set per package in `vitest.config.ts` and checked by `npm run coverage`. A floor is switched on in the PR that adds the first module it names.

### 1.2. Tier 2: Simulator testing

First level of E2E test is simulator. There is a set of [simulator tools](/packages/simulator/README.md), documented in [`/docs/dev/design/simulator`](/docs/dev/design/simulator/README.md). E2E Test suite (see [End to end (E2E) test suite](#end-to-end-e2e-test-suite)) runs prescribed tests using simulation tools.

#### 1.2.1. Simulator testing
Tests live in [`/tests/e2e/sim`](/tests/e2e/sim/). To learn how to write a test, see [End to end (E2E) test suite](#end-to-end-e2e-test-suite).

Every case that joins modules or touches a transport is Tier 2. Design docs list such cases in the **Tests** section, under *Tier 2/3*.

#### 1.2.2. Simulator testing: Transport
Thoroughly test each transport - (`0xFFFF → 0`, ≥200 000 transactions), asserting every response matches its own request. Plus one test per injectable fault, and specifically **stale-frame desync**: timeout, late response, next request to the same unit and function code — the late response must be rejected, never returned as the new answer.

#### 1.2.3. Every fault has a named assertion about observable API behaviour.
"Device marked offline", "error returned with kind `bus_timeout`", "other devices unaffected" — never merely "does not crash".

#### 1.2.4. One test per `evok` research finding
[`/docs/dev/research/04`](/docs/dev/research/04-known-bugs-and-lessons.md) documents all real production failures with their mechanisms. Each bug should be covered by E2E tests.

The only exemption is a finding dispositioned `construction` in [`/docs/dev/research/14`](/docs/dev/research/14-bug-dispositions.md).

#### 1.2.5. Other

Tests on simulator can be run by `npm run test:simulate` (real command behind npm call - `vitest --project e2e-sim`). 

Simulator tests should be performed before every push. Simulator tests are run by CI in Github on PR.

#### 1.2.6. Coding and testing a simulator

##### 1.2.6.1. Devices and transports must be backed by simulator for testing
For all supported devices, like Unipi onboard sections, Unipi extensions and sensors, 3rd party devices connected using Modbus etc., you must code a simulator for testing purposes. Simulator must expose all supported features of simulated device (eg. temperature sensor over Modbus RTU must expose calls to set observed temperature which must translates to respective modbus registers).

Similar for all supported transport layers. Modbus TCP/RTU, Onewire and all other transport layers must have respective simulators. Device simulators use instances of transport simulators.

##### 1.2.6.2. Simulator validation
Simulator static behaviour should be validated against generated fixtures with device registers. Validation should be done by unit tests. Fixtures hasn't common format - only device's unit test module must understand it. Usual process is: Obtain documentation from device vendor -> Generate fixtures in machine readable format -> Implement fixture reading in unit test module -> Write proper unit test module for device's simulator.

Dynamic behaviour may on be captured by fixtures, but rather implemented directly in unit test module.

### 1.3. Tier 3: Hardware rig testing

Second level of E2E test is physical hardware test rig. Test rig is set up on maintainer premises and only maintainer can run tests on it. 

Test rig is controlled by [test rig service](/packages/rig/README.md), documented in [`/docs/dev/design/test-rig`](/docs/dev/design/test-rig/README.md). E2E Test Suite (see [End to end (E2E) test suite](#end-to-end-e2e-test-suite)) runs prescribed tests using test rig client library.

#### 1.3.1. Test rig tests scope
Tests live in [`/tests/e2e/rig`](/tests/e2e/rig/). Test rig should run the same tests as simulator does. Some simulator tests might be explicitly omitted due to a lack of HW or Test rig capabilities - in this case always explain in the sim test comments. 

Might add some additional test suitable only for HW rig.

#### 1.3.2. Other
Tests on rig can be run by `npm run test:rig` (real command behind npm call - `vitest --project e2e-rig`).

Test rig tests should be performed before every release of a new version by maintainer.

##### 1.3.2.1. Simulator and HW rig test batteries are disjointed
To keep things simple it was decided to have simulator and HW rig tests defined separately. The divergence risk is accepted and it might be addressed in the future.

### 1.4. Other and common testing rules

#### 1.4.1. No wall-clock sleeps.
Fake timers or an injected clock. A test that sleeps is a test that goes flaky on the CI runner.

#### 1.4.2. Tests are independent and order-free.
No shared mutable module state.

#### 1.4.3. No mocking our own code in E2E tests
If you need to mock there - use the simulator. Mocks assert what we believe; the simulator asserts what the maps say.

## 2. End to end (E2E) test suite

Vitest based test suite to perform e2e tests. It lives in [`/tests/e2e`]. 

### 2.1. Architecture

```
tests/e2e/
  vitest.config.ts
  harness/
    context.ts      // test context 
    define.ts       // definitions, platform getters, config factory, test factory
    platform-sim.ts // simulator specific factory - uses `simulators` 
    platform-rig.ts // rig specific factory - uses `test-rig`. Init and deploy to test rig, controlling rig over `test-rig`
    global-setup.ts // setup for vitests
  sim/
    sim01-di-edge-to-ws.test.ts
  rig/
    rig01-di-edge-to-ws.test.ts

```

### 2.2. Test definition

Example of rig test (inspiration only, calls might be different):
```ts
// /tests/e2e/rig/01-di-edge-to-ws.test.ts

import { expect } from 'vitest'
import { platform, e2e, makeConfig } from '../harness/define.js`
import { race, setExTimeout } from '../harness/helpers.js'

const HARD_TIMEOUT_MS = 1000
const BUDGET_MS = 600

const config = makeConfig({
  id: 'di-edge-to-ws'
  title: 'DI rising edge arrives as a WS API event',
  description: 'DI test on HW rig'
})

e2e(config, (test) => {
  test(config.title, async ({ ctx }) => {

    // init HW rig
    const rig = await platform.getRig()

    // get first controllable DI and set it to false
    const device = rig.getDevice(platform.Rig.M527)
    const dis = device.controllableDis()
    expect(dis.length).toBeGreatherThan(0)
    const di = dis[0]
    await device.set(dis, false)

    // get a WS API client and check if DI is false
    const cli = await platform.openWsClient(device)
    await expect.poll(() => cli.get(di)).toBe(false)

    // subscribe
    const onEvent = await cli.subscribe(di)

    // set DI to 1 and wait for event
    const t0 = ctx.stopwatch.mark()
    await device.set(dsi, true)
    race(setExTimeout(1000), () => { 
      const diff = await t0.next()
      expect(diff).toMatchObject({ address: di.address, value: true })
      expect(ctx.stopwatch.since(t0)).toBeLessThan(BUDGET_MS)
    })    
  })
})
```

## 3. Fixtures

```
fixtures/
  generated/    anything generated by script from another static document. Like modbus register map from Unipi documentation.
  captured/     recorded from real hardware. Immutable.
  handwritten/  small hand-built cases. Editable, must say why in a comment.
```

### 3.1. Never edit `generated/` or `captured/` fixtures.
If a test fails against a fixture, the code is wrong.

### 3.2. `handwritten/` fixtures are editable by humans or on human's request.
Don't tweak with handwritten fixtures, unless you are asked to do it.
[/]

### TODO - describe each fixture we have, how it's build and where it's used
