# Opening Salesforce Org Paths

Pass a Lightning path with `sf org open --target-org <alias> --path '<path>'`. Use the path the user supplied or one confirmed from Salesforce navigation; setup routes and permissions vary by org.

```bash
sf org open --target-org <alias> --path '/lightning/setup/SetupOneHome/home'
sf org open --target-org <alias> --path '/lightning/setup/ObjectManager/home'
sf org open --target-org <alias> --path '/lightning/o/Account/list'
sf org open --target-org <alias> --path '/lightning/o/Report/home'
```

Metadata without builder support for `--source-file`, such as ApexClass or CustomObject, opens through its setup path instead. Read package directories from `sfdx-project.json` rather than assuming `force-app/main/default`.

A path that returns 404 points at the route, the metadata's identity, a missing feature license, or the user's permissions; check those in that order.
