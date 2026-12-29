#!/bin/sh
# Run by os-configurator after a hardware change (14 §4).
exec node /usr/lib/kapsle/plugins/node_modules/@kapsle/unipi/dist/autogen.js --generated-by run.d
