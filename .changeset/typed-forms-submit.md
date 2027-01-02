---
'@kapsle/ui-sdk': patch
---

Add a form drawn from a `ValueSchema` to `@kapsle/ui-sdk`. `SchemaForm` has an input for each field and a submit button. It checks each edit, shows the errors under their fields after the first try to submit, puts the issues of the server on their fields, and emits `submit` with a value that passed the check. A `ref` is a select filled from `$refs` of the driver; a `sensitive` value is never shown.

`ValueControl` is the control of one value that acts at once, without a form. `isLongForm` tells whether a form can have more than 5 fields, so it belongs in a slideover and not in a modal.
