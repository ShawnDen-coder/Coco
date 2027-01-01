# Queries & approvals

Start with Weather. This read-only example needs no business account. Use it to check whether the model replied, whether a plugin ran and whether the data supports the answer.

## Check tomorrow afternoon's forecast

1. [Connect a model](/en/providers). Enable Weather under Settings → Extensions. The plugin needs a network connection to Open-Meteo.
2. Start a new chat and send this request.

> Check the hourly chance of rain in Hangzhou tomorrow from 14:00 to 18:00 local time. Which hour looks best for a walk? Point out any missing data.

3. Expand the weather tool call. Check the city and local date before comparing hours. **The lowest chance of rain does not guarantee dry weather.**
4. Ask “Use those results to compare only 16:00 and 17:00.” If another call runs, check its forecast time. Do not treat forecasts fetched at different times as a single observation.

No tool call? Ask “Use Weather to check current conditions in Hangzhou.” Check the plugin switch and your network. Weather supports up to 48 hourly forecasts from the current hour and a seven-day forecast. It does not provide historical weather archives. A reply alone does not prove the model checked the forecast.

## Explore ShotGrid records in chat

This example requires a compatible ShotGrid CLI and site read access. **Never paste passwords, script keys or tokens into chat.**

1. Connect your account under Settings → Extensions → ShotGrid. If a connection is missing, use the settings shortcut in the answer.
2. Ask for a specific result, for example “Show the tasks in my project that are due this week, with their owners and due dates.” Specify the project. If names collide, confirm the ID.
3. In a table backed by a query snapshot, filter the current page, choose visible columns or expand a row. These controls use the returned records without running the query again.

After verification, Coco stores the site, account and optional default project in the local database. It uses system encryption before storing the script key, password or session token. It never saves one-time codes. The first use after restart restores the connection. Reconnect in Settings if the plugin package changes, a token expires or the site requires verification again. Confirming Disconnect removes the active connection, not historical backups or the key on the site.

For a **live, unfiltered project table**, ask to browse a project's tasks. Select Project table (项目表格) in the answer. Coco checks the project and loads the requested type inline. When the link omits a project, the table checks your default project or asks you to choose one. This table requires a direct connection through Settings, not a switchable CLI profile.

Expanding a live row reads it again. Changing the selected columns and applying the change fetches a new page. Check next page (检查下一页) means the site has not confirmed whether another page exists. This read-only view does not inherit a previous query's filters or send its rows to the model automatically.

**Why are there only a few rows?** A tool preview, the current query page and the full remote result have different scopes. Expand a tool call to inspect its intermediate table. Paging through downloaded rows does not fetch another remote page. For a total, ask for a count with the same project and filters. If the tool cannot determine whether more pages exist, the result is not known to be complete.

## What to check before submitting

Opening a table does not create a record. Ask for a preview without submitting. Only an actual preview or approval request gives you an operation to inspect. Check four things:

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
