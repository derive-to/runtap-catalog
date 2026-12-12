# PostgreSQL through PostgREST

Install [PostgREST](https://docs.postgrest.org/en/latest/tutorials/tut0.html) in front of your PostgreSQL server and give it a dedicated HTTPS origin. Serve PostgREST at the root of that origin. The integration uses PostgREST's HTTP API with a signed role JWT.

1. Choose a schema reserved for your integration. Set PostgREST's `db-schemas` to that schema and leave OpenAPI mode at `follow-privileges` so table discovery reflects role grants.
2. Create a dedicated login role for PostgREST and a least-privilege role such as `runtap_reader` for the JWT. Grant the login role membership in the JWT role. Grant the JWT role usage on the schema and only the table, view, or column rights it needs. Restrict PostgreSQL row visibility with row-level security when callers should see different records. Use `security_invoker` views when the underlying row policies must apply to the caller.
3. Issue a short-lived JWT from your identity provider, or your PostgREST-compatible signer, with that database role in the configured role claim. Configure PostgREST to verify it. Use a separate writing role if someone explicitly needs to insert rows. Grant `INSERT` on the intended table and `SELECT` on any columns that should come back from an insert.
4. Configure the catalog install with the HTTPS origin and link the signed JWT as the personal account. Replace the saved JWT when it expires. Run `list_relations` to check which relations the active role can see.

For stable pagination, order by a unique column and pass each returned `nextOffset` back to `list_rows`. Some APIs omit the total row count, so browsing can end with an empty page. Rows changing between requests can shift an offset. Use a fixed filter and an immutable ordering key for reports. Use `get_row` with a primary or unique key.

Resource names exposed by this app use lower-case letters, digits and underscores, with a letter or underscore first. Alias fields with reserved PostgREST URL parameter names in a view before filtering on them.
