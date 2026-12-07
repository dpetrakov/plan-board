# First public release checklist

- [x] Export only the Plan Board package, not the Workbench history or other projects.
- [ ] Review inherited code and UI components for licensing and notices. Select and add the project license once the review is complete.
- [ ] Confirm that no personal project names, local paths, private URLs, screenshots or tokens remain in the publishable tree.
- [ ] Finish English-first UI and an optional Russian locale. Preserve project-authored YAML text and existing status/CLI contracts.
- [ ] Validate both locales from a clean bb app; open a blocked task in its source and check archive totals and session affordances.
- [ ] Confirm supported bb versions with a clean build/install, and capture a synthetic screenshot.
- [ ] Run typecheck, unit tests and bb Marketplace preflight. Publish only the reviewed commit with a stable root tag and `bb-plugin` topic.
