---
'@kapsle/client': patch
'@kapsle/ui': patch
---

Add `KapsleClient.reconnect()`: while the client waits for its next attempt, it connects at once. When that attempt fails, the waits go on as before. In any other state it does nothing.

The banner for a lost connection in the Inspector has a Retry button, which connects at once. In a plugin, `host.client.reconnect()` does nothing.
