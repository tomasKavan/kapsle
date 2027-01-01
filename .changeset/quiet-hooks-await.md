---
'@kapsle/ws-kit': patch
'@kapsle/api-ws': patch
---

A WS extension may have an async `configure`, for the init that `create` can't do. The API awaits the extensions one by one in list order; when one rejects, the `configure` of the API rejects with the same error.
