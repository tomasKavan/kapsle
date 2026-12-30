---
'@kapsle/driver-dali': patch
'@kapsle/line-kit': patch
'@kapsle/modbus-kit': patch
---

Add the `dali` driver: config, raw access to each bus at `bus.<i>.raw` and `$health`. `line-kit` adds `LineTransportConfigCodec` and `lineResources`; `modbus-kit` adds `ModbusTransportConfigCodec`, `modbusResources` and `modbusLinks`.
