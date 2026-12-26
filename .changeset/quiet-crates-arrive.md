---
'@kapsle/module-sdk': patch
'@kapsle/ws-kit': patch
---

Add uploads (`upload` option): the `$upload` call, `POST /upload` and the swap of `{ "$upload": ref }` for the bytes in a relayed payload. `calendar` sets the clock of a ref's `exp`.

`module-sdk` exports `systemCalendar`, the system `CalendarClock`.
