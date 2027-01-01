# Queries & approvals

Start with Weather. This read-only example needs no business account. Use it to check whether the model replied, whether a plugin ran and whether the data supports the answer.

## Check tomorrow afternoon's forecast

1. [Connect a model](/en/providers). Enable Weather under Settings → Extensions. The plugin needs a network connection to Open-Meteo.
2. Start a new chat and send this request.

> Check the hourly chance of rain in Hangzhou tomorrow from 14:00 to 18:00 local time. Which hour looks best for a walk? Point out any missing data.

3. Expand the weather tool call. Check the city and local date before comparing hours. **The lowest chance of rain does not guarantee dry weather.**
4. Ask “Use those results to compare only 16:00 and 17:00.” If another call runs, check its forecast time. Do not treat forecasts fetched at different times as a single observation.

No tool call? Ask “Use Weather to check current conditions in Hangzhou.” Check the plugin switch and your network. Weather supports up to 48 hourly forecasts from the current hour and a seven-day forecast. It does not provide historical weather archives. A reply alone does not prove the model checked the forecast.

## Open the ShotGrid workbench from chat

This optional example requires a compatible ShotGrid CLI, a reachable site and read access. **Never paste site passwords, script keys or tokens into chat.**

1. Enable ShotGrid under Settings → Extensions. Check the CLI version, connection profile and read-only indicator. Sign in through the plugin's connection form.
2. Ask “Open the ShotGrid workbench.” Follow the app link and check the active connection in the workbench.
3. Select Query (查询). Enter an entity API name such as `Task` and a project ID you can access. Replace the example `101` with your own ID. Select Query.
4. Check the record IDs and project. If you only need to read records, stop here. You do not need the Create tab.

**Why are there only a few rows?** A tool preview, the current query page and the full remote result have different scopes. Expand a tool call to inspect its intermediate table. Paging through downloaded rows does not fetch another remote page. For a total, ask for a count with the same project and filters. If the tool cannot determine whether more pages exist, the result is not known to be complete.

## What to check before submitting

Opening a workbench does not create a record. Ask for a preview without submitting. Only an actual preview or approval request gives you an operation to inspect. Check four things:

- **Connection**: Is this the right site, account and project?
- **Target**: Do the entity type and record ID match? Titles can repeat.
- **Change**: Do the fields, old values, new values and row count match your request?
- **Permission**: Can this account write? Approval cannot override a read-only plugin.

Reject an incorrect target and query again. Approval permits the specific request. It does not prove the external service accepted it.

## Interpret the result

| What you see                                          | What to do                                                                                                               |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Only a reply, table or preview                        | There is no write receipt yet. A model saying “done” is not a receipt.                                                   |
| Awaiting approval                                     | Inspect the changes. Do not submit again.                                                                                |
| Conflict, rejection or expiry                         | Read the current values and resolve the cause before requesting another preview.                                         |
| Confirmed                                             | Check the returned record ID. If the screen is stale, refresh the query first.                                           |
| Unverified, or disconnected with an uncertain outcome | Stop retrying. Inspect the record and activity history at the source. Ask an authorized operator to verify if necessary. |

Building a plugin? See [Operations & app views](/en/plugins). For why an unverified write blocks another submission, read [Drafts, approvals & recovery](/en/execution).
