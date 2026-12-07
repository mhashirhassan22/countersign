# Owner dashboard

To explore the dashboard without credentials, run
`docker compose -f docker-compose.demo.yml up --build dashboard`. Use the owner token
printed at startup and open the local address below. The demo leaves a reviewed
migration waiting in **Approvals** for your decision.

For your own workspace, start Countersign with `docker compose up -d --build` after setting up
`.env`. Open **http://127.0.0.1:4310**. To connect to an installation on a
remote host, forward its loopback port with
`ssh -L 4310:127.0.0.1:4310 user@host` and open the same local address.

Set `DASHBOARD_TOKEN` to a random token of at least 24 characters for a
persistent sign-in. With the default blank setting, `docker compose logs dashboard`
shows the generated token. It changes each time the service starts. The token
grants owner access to every configured business. Sign out to clear it from
the current browser tab. Set `DASHBOARD_PORT` to change the host port.

## First workspace

Select a business configured under `config/businesses/` and choose **Activate
workspace**. Under **Team & budgets**, set a monthly model budget and select
**All levels** to apply it to the business, teams and agents. Choose **New
ticket**, its agent, ticket type and definition of done. The normal worker
dispatcher picks up the ticket. The CLI remains available.

## Operating the team

- **Overview** shows pending decisions, open work and incidents, monthly model
  spend, a seven-day UTC spend chart and recent activity. Refresh to fetch current data.
- **Tickets** supports search, status filters, details, owner comments, cancel
  and reopen. With Paperclip, the local list covers tickets that have entered the
  harness. Paperclip remains the source for its unstarted queue.
- **Team & budgets** shows spending and pause state by business, team and agent.
- **Approvals** shows pending requests first. Inspect the request and its related
  artifact before confirming a decision. The publisher enforces its existing gate.
- **Operations** has searchable forms for owner instructions, monthly ceilings,
  campaigns, email, Reddit, proposals, experiments, ledger entries and model
  evaluations. Paste file contents into the indicated fields. Decisions and
  other submissions include a confirmation screen. Model-backed operations use
  the normal configured services and budgets.
- **Records** includes model calls, reviews, publish history, artifacts, ledger
  entries, objectives, delegated batches and shared utilities. Use search, page
  controls, and row details to follow a ticket or preview its artifact.

The dashboard has its own service and shares the database, control plane,
publisher and model gateway. Host provisioning, provider credentials,
review-controlled YAML changes, worker/backup jobs and repository exports
remain deployment or CLI operations. For local development, run
`pnpm countersign dashboard` with a migrated PostgreSQL database and
`DATABASE_URL` set.
