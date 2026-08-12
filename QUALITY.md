# Product and quality review

This file records the critical review applied to the dashboard rather than treating the first working implementation as finished.

## Main issues found in the first version

1. **Privacy copy contradicted the implementation.** The UI and security notes referred to `sessionStorage` even though the final token implementation was memory-only.
2. **The initial target default was broken.** An absent stored setting was converted through `Number(undefined)`, causing a first-time user's intended 1,500-credit default to become zero.
3. **Budget changes were unnecessarily expensive.** Editing a local planning target required another full set of GitHub requests even though the usage data had not changed.
4. **A single forecast number looked more certain than the underlying data justified.** Recent usage can be volatile, especially with agent workflows.
5. **Daily-detail failure was all-or-nothing.** One failed day could prevent the useful monthly total from being shown.
6. **Connection errors used a blocking browser alert.** This was inconsistent with the rest of the UI and poor for accessibility.
7. **The daily chart answered only one question.** It showed daily spikes but made cumulative budget pacing harder to judge.
8. **The interface exposed API-call count as a primary metric rather than user-relevant usage information.**
9. **There was no low-friction way to evaluate the dashboard without first creating a token.**
10. **There were no regression tests around the forecasting maths.**

## Changes made in v2

- Memory-only token handling is documented consistently.
- First-run target defaults correctly to 1,500 credits.
- Target edits re-render locally without network traffic.
- Base, low and high forecast values are calculated from completed-day rates.
- Forecast confidence communicates sample/volatility risk.
- Transient API errors get one retry; failed daily detail degrades gracefully.
- Connection and refresh errors are inline and accessible.
- Daily and cumulative chart views are available.
- Today, recent average, peak day and net billed values replace API calls as the main secondary metrics.
- API footprint and rate-limit state remain available under data details.
- CSV export is built in.
- Demo data is generated locally without a token.
- Light/dark themes and responsive layouts were reviewed visually.
- Pure forecasting logic lives in `logic.mjs` with dependency-free Node tests.
- Pull requests run tests; Pages deployment is gated on test success.

## Browser smoke tests performed

The v2 browser UI was exercised with mocked GitHub API responses at desktop and mobile viewport sizes. The following paths were checked:

- connect/demo transition;
- successful user identity resolution;
- monthly and day-level usage loading;
- target edits with zero additional API calls;
- cumulative/daily chart switching;
- CSV download;
- model and SKU rendering;
- partial day-detail service failure;
- responsive mobile layout; and
- browser console/page errors.

No console or page errors were observed in the smoke-test scenarios.

## Remaining limitations

### Organisation access

GitHub's organisation AI-credit endpoint is restricted to organisation administrators. The dashboard cannot provide organisation-billed data to an ordinary user if GitHub does not authorise that user for the API.

### No authenticated live integration test in this repository

The repository never includes a real token, so automated CI does not hit a live private billing endpoint. API-shape assumptions should be periodically checked against GitHub's official documentation.

### Forecasting is directional

The forecast is intentionally explainable. Agent-heavy days, changing model choice, holidays, new projects or delayed billing telemetry can all make future usage materially different from recent history.

### Current-day incompleteness

Today's usage is shown as reported, but today's partial day is not extrapolated into a full-day rate. The month-end forecast therefore uses completed days for its future run rate and adds the already-reported current-day usage to the month-to-date total.

### Static authentication trade-off

A memory-only PAT is safer than persistent browser storage but still exists in page memory while connected. For a broad enterprise rollout, delegated authentication through a GitHub App/OAuth-backed service would be a stronger architecture.
