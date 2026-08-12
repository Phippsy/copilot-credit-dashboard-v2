# Copilot Credit Dashboard

A private, zero-backend GitHub Pages dashboard for tracking GitHub Copilot / GitHub AI credit usage against a monthly planning target.

The runtime is plain HTML, CSS and JavaScript. There is no npm build, application server, database, analytics SDK, CDN dependency or third-party JavaScript. The browser calls GitHub's REST API directly and performs all analysis locally.

## Highlights

- Personal-account and organisation-billed AI-credit modes
- Month-to-date credits, gross equivalent and API-reported net billed amount
- Local monthly planning target with instant recalculation
- Current pace versus the calendar burn curve
- Month-end base forecast plus a recent-rate forecast range
- Forecast confidence indicator
- Safe average daily pace for the remaining month
- Today, seven-day average and peak-day metrics
- Daily and cumulative chart views
- Usage breakdown by model, product and SKU
- Projected target-crossing date when relevant
- Partial-data resilience if individual daily-detail calls fail
- CSV export of daily usage
- Demo mode that requires no GitHub token
- Dark and light themes
- 24-month API-window validation
- API rate-limit/request-footprint visibility
- Dependency-free Node regression tests
- GitHub Actions test gate before Pages deployment

## Try it without a token

Click **Explore with demo data** on the landing page. Demo data is generated locally and makes no network requests.

## GitHub API model

GitHub exposes different AI-credit billing endpoints depending on who pays for Copilot.

### Personally billed Copilot

The dashboard identifies the connected user with `GET /user`, then queries:

```text
GET /users/{username}/settings/billing/ai_credit/usage
```

For a fine-grained personal access token, the AI-credit endpoint requires:

- **Plan** user permission: read

### Organisation-billed Copilot

The dashboard queries:

```text
GET /organizations/{org}/settings/billing/ai_credit/usage?user={username}
```

GitHub requires the caller to be an administrator of the organisation and the fine-grained token to have:

- **Administration** organisation permission: read

The `user` query parameter filters the organisation's usage report to the connected GitHub username.

This is the principal limitation of a static end-user dashboard: an ordinary employee may be able to see their own Copilot consumption in GitHub's UI while still lacking permission to retrieve organisation billing data through the REST API.

Official endpoint documentation:

- https://docs.github.com/en/rest/billing/usage

## Security model

The GitHub token is deliberately ephemeral:

- It is held only in JavaScript memory.
- It is never written to `localStorage`, `sessionStorage`, cookies, URLs or generated files.
- It is attached only to requests to `https://api.github.com`.
- Reloading, navigating away or clicking **Disconnect** destroys it.
- Dashboard preferences such as target, month, organisation slug, chart view and theme may be stored locally, but never the token.
- A Content Security Policy restricts runtime network connections to GitHub's API and avatar host.
- No third-party JavaScript executes on the page.

For broad corporate deployment, a GitHub App/OAuth flow backed by a small trusted service is preferable to teaching large numbers of users to paste personal access tokens into a web page. See [SECURITY.md](SECURITY.md).

## Planning target versus GitHub billing controls

The dashboard's target is intentionally local. It does **not** create, edit, enforce or block a GitHub budget.

The quick-target selector provides convenience values for individual paid Copilot plans, verified against GitHub documentation on **2026-08-12**:

- Copilot Pro: 1,500 AI credits/month
- Copilot Pro+: 7,000 AI credits/month
- Copilot Max: 20,000 AI credits/month

Organisation mode does not provide plan presets because Business/Enterprise credits are pooled at the billing-entity level and per-seat contribution is not the same thing as an individual user's cap. Use a custom target that reflects your organisation's policy.

GitHub may change plan allowances; the custom target is always available.

## Forecast method

For the current month:

1. The monthly endpoint provides the authoritative month-to-date total.
2. The dashboard fetches daily detail for each elapsed UTC calendar day.
3. The **base forecast** uses the average of up to seven completed days; today's partial usage is not treated as a complete-day run rate.
4. The **forecast range** compares three completed-day rates: trailing 3-day, trailing 7-day and month-to-date.
5. The base rate is extended across the remaining *full* days of the month and added to the already-observed month-to-date total.
6. Forecast confidence is reduced when the sample is short or the three rates diverge materially.

This is intentionally explainable rather than statistically elaborate. It is a directional pacing tool, not an invoice prediction.

If one or more daily-detail calls fail, the monthly total is still shown. Forecasting uses the successfully retrieved daily observations and the UI explicitly warns that daily detail is partial.

## API request footprint

A normal refresh makes:

- 1 monthly AI-credit request; plus
- 1 request for each elapsed day in the selected month.

For example, a refresh on day 12 normally uses 13 billing API requests. Daily requests are limited to five concurrent requests. Transient `429`, `500`, `502`, `503` and `504` responses are retried once.

Changing only the planning target does **not** make another GitHub request; all budget-dependent metrics recalculate immediately from the in-memory data already loaded.

GitHub's AI-credit usage endpoints expose only the past 24 months. The month picker enforces that window.

## AI-credit semantics

GitHub AI credits are a billing unit where **1 AI credit = $0.01 USD**. The API returns gross quantity/amount as well as discount and net fields, so the dashboard keeps these concepts separate:

- **Credits used** / planning-target pacing uses gross AI credits consumed.
- **Gross equivalent** shows the gross dollar equivalent reported by the API.
- **Net billed** shows the API-reported net amount after reported discounts.

For organisation and enterprise plans, included credits are pooled at the billing entity level. A user's usage should therefore not be interpreted as a self-contained personal allowance unless your organisation explicitly defines one.

## Local use

Serve the folder over HTTP:

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080`.

ES modules are used, so serving the files over HTTP is preferable to opening `index.html` directly with `file://`.

## Tests

No packages need to be installed.

```bash
node --check app.js
node --check logic.mjs
node --test tests/logic.test.mjs
```

The test suite covers month parsing, the 24-month window, aggregation, exclusion of the partial current day, stable and volatile forecasts, budget-state classification, target-crossing projection and cumulative-series construction.

A browser smoke-test pass was also performed during development with mocked GitHub responses for:

- demo mode;
- successful personal billing usage;
- target editing without network re-fetch;
- cumulative chart switching;
- CSV download;
- responsive desktop/mobile layouts; and
- partial daily API failures.

See [QUALITY.md](QUALITY.md) for the review notes and known limitations.

## Deploy to GitHub Pages

This repository includes `.github/workflows/pages.yml`.

1. Create a GitHub repository and push these files to `main`.
2. Open **Settings → Pages**.
3. Under **Build and deployment**, choose **GitHub Actions**.
4. Push to `main` or manually run the workflow.

The workflow first checks JavaScript syntax and runs the dependency-free logic tests. The Pages deployment runs only if those checks pass.

## API version

The app sends:

```text
X-GitHub-Api-Version: 2026-03-10
```

That version was verified as supported on 2026-08-12. GitHub versions its REST API, so this should be reviewed periodically.

## Repository structure

```text
.
├── .github/
│   └── workflows/
│       └── pages.yml
├── tests/
│   └── logic.test.mjs
├── .gitignore
├── LICENSE
├── QUALITY.md
├── README.md
├── SECURITY.md
├── app.js
├── index.html
├── logic.mjs
└── styles.css
```

## No warranty

This is a client-side usage and pacing dashboard, not an authoritative invoice or enforcement mechanism. Use GitHub's own billing settings, budgets and invoices for financial control and final billing figures.
