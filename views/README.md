# Provider views

Views are virtual, SELECT-only resources spliced into the generated provider at generate time from `views/<service>/views.yaml` (provider-utils reads `./views` automatically when the directory exists). They are documented like any other resource and tested in the offline layer (`DESCRIBE`, `SHOW METHODS`) and in the integration layer (`SELECT * FROM lambda.<service>.<view>` against the mock).

API-derived resources win on a name collision, so views are prefixed `vw_`. Each view carries a `sqlite3` form (the default embedded backend) and a `postgres` fallback for server mode.

| View | Over | Purpose |
|---|---|---|
| `instances.vw_instance_costs` | `instances.instances` | the running-instance estate with the nested region and instance type flattened to columns, the price in USD per hour and per day, and the hours since the instance first became healthy - the forgot-to-terminate report without `json_extract` |

The instance type catalog needs no view: `instance_types.instance_types` and `instance_types.regional_capacity` are response-transform projections of the keyed-map operation (see `provider-dev/scripts/post_process.mjs`).
