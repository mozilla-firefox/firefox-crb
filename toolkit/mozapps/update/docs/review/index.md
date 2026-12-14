# Code review guidance

Per-topic notes on what the Install & Update team looks for when reviewing
changes to application update, the updater, the Maintenance Service, the
installers and the packaging code. Each page is a focused checklist for one
area.

Start with {doc}`change-readiness` and {doc}`scope`. Authors and review agents
complete the required checks before requesting review, then use the topic
checklists below to examine the code. These checks support the landing
requirements in {doc}`../LandingProcess` and do not replace component peer
approval. Topic notes identify code and past failures to investigate, rather
than requiring a particular implementation for every patch.

Most install and update code runs outside the browser, before or after Firefox
runs, often with different permissions, and a mistake there can leave Firefox
unable to start or unable to receive the fix. The cost of a missed case is
higher than in most of the tree, so these lists lean toward asking.

```{toctree}
:maxdepth: 1

change-readiness
scope
updater-file-operations
elevation
update-state
telemetry
installers
cross-platform
testing
```
