---
'@kapsle/ui-sdk': patch
'@kapsle/ui': patch
---

The Inspector checks what a plugin gives its host. `notify`, `update` of its handle, `menu.setLabel` and the calls of `page` throw on a wrong argument, and `confirm` rejects: a text without `en`, a missing member, `progress` on a `flash`, `actions` on anything but a `confirm`. The error names the call and the member, and what was shown before stays. An `update` to another `mode` drops the `progress` or `actions` the new mode may not have. The fake hosts of `@kapsle/ui-sdk/testing` refuse the same.

A view that throws in its setup or in a render is replaced by its error and the name of the package; the next navigation mounts it again. A subscriber, a listener of `onState` or the `run` of an action that throws is logged, and the other subscribers still get the event.

Add `checkHostArgument` and `updateNotification` to `@kapsle/ui-sdk`: the check the host and the fakes share.
