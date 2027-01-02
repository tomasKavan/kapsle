---
'@kapsle/ui': patch
---

The Inspector has its frame: the main menu with one item per app instance, a header with the title, crumbs and actions a view sets with `host.page`, and the name and model of the node. Below 1024 px the menu is a rail of icons, below 768 px a bar at the bottom. `host.menu.setLabel` changes the menu item.

A banner tells when the connection to the node is lost; until it is back the controls of the page are disabled. Another one warns when the node has no access control.
