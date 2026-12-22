# xG18: derived CSVs, and what is inferred rather than sourced

Transcribed 2026-12-22 from
[`modbus-reg-map/extensions/unipi-extension-xg18-modbus-map.pdf`](../../modbus-reg-map/extensions/unipi-extension-xg18-modbus-map.pdf)
(v1.1, 3 pages), read visually. The CSVs are in
[`extensions/Extension_xG18/`](../../modbus-reg-map/extensions/Extension_xG18/). Verify against the PDF
before these are used to generate a definition.

## Deviations from the source

| | why |
|---|---|
| `Via Unit 0` and `Via Unit 1` carry the same address | The source has no unit columns. Follows the other single-group extensions |
| `int16`, `uint16` written as `Word`, `uint32` as `DWord` | The corpus's own vocabulary. **Signedness is lost: `Temperature CH1`–`CH8` are `int16`** |
| `Temperature validity CH1`–`CH8` | The source has a header `Temperature validity` and bit rows `CH1`–`CH8` |
| Registers 0, 1001, 1002, 1018 are one row each | Follows the corpus. Their bit fields are listed below |

## Bit fields

| Register | Bits |
|---|---|
| 0 | 0 `MWD Enable`, 1 `MWD Reboot Detected` |
| 1001 | 0–7 number of DOs, 8–15 number of DIs |
| 1002 | 0–3 internal RS485 lines, 4–7 AOs, 8–15 AIs |
| 1018 | 0–12 baud rate, 13 parity enable, 14 parity (0 even, 1 odd) |

## The source contradicts the rest of the corpus

Register 1001: this PDF puts the **DOs in the low byte**. The Edge `.xlsx` maps put the **DIs** there
(see [`06-register-maps.md`](../06-register-maps.md) §2.3). The xG18 has neither, so both read 0.
Do not use this PDF as evidence for the byte order.

## Other values from the source

- 16-bit values are big endian (AB); 32-bit values are CDAB (low word first).
- Baud codes: 11 2400, 12 4800, 13 9600, 14 19200, 15 38400, 4097 57600, 4098 115200.
- Defaults: temperature −32768 (×0.01 °C), validity 0 (unconnected or faulty), interval 2 s,
  watchdog timeout 5000 ms and disabled, address 15, configuration 14 (19200 8N1).
