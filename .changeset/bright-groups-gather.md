---
'@kapsle/driver-dali': patch
---

Add `dali.group`: the 16 groups of each bus, with `SET` and `up`/`down`/`stop` sent to the group address. A successful `SET` of `fadeTime` or `fadeRate` is kept and sent to the group again at start-up.
