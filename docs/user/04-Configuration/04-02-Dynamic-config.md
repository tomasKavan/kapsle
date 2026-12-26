# 04.02 — Edit the dynamic config by hand

Turn it on in the static file, `/etc/kapsle/config.yaml`:

```yaml
main:
  dynamicConfig: true
  keepRevisions: 20      # old versions to keep; 20 is the default
```

Then write `/var/lib/kapsle/config.dynamic.yaml`. Here `acme.wm3f` stands for a plugin that has a password:

```yaml
drivers:
  METER:
    type: acme.wm3f
    password: n3w-pa55
```

At the next start or reload of the daemon, kapsle writes the file back:

```yaml
# Written by kapsle. Edit it through the inspector.

drivers:
  METER:
    type: acme.wm3f
    password:
      $secret: k7f3q2mxa9    # the password is now in the secrets file
revision: 1
```

- Every change you make gets a new `revision`. Your comments and layout are lost.
- Keep `{ $secret: … }` to keep the password. Type a new one over it to change it.
- It works only in its own entry. If you rename `METER`, type the password again.
- If the plugin is not installed, kapsle cannot know what is secret: the password **stays in plain text** in this file until the plugin is back.

## Go back to an old version

Copy it over the dynamic file, then restart or reload the daemon. It becomes a new revision.

```bash
cp /var/lib/kapsle/config/revisions/000001.yaml /var/lib/kapsle/config.dynamic.yaml
```

Where the old version shows `{ $secret: hidden }`, type the value again before the reload.

## Back up the config

```bash
tar czf kapsle-config-$(date +%F).tgz /etc/kapsle/config.yaml \
  /var/lib/kapsle/config.dynamic.yaml /var/lib/kapsle/config.secrets.yaml /var/lib/kapsle/config
```

| Path | Holds |
|---|---|
| `/etc/kapsle/config.yaml` | static config; kapsle never writes it |
| `/var/lib/kapsle/config.dynamic.yaml` | dynamic config, the current revision |
| `/var/lib/kapsle/config/revisions/` | the last `keepRevisions` revisions, without secrets |
| `/var/lib/kapsle/config.secrets.yaml` | passwords in plain text, mode `0600` |

You can copy these while the daemon runs. **Protect the archive:** it holds your passwords. It does not hold the data of your drivers.
