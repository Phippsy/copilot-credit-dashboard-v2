# Security notes

## Token handling

The application requires an authenticated GitHub token to read billing usage.

The token:

- is entered directly into the browser;
- is held only in JavaScript memory;
- is **not** written to `localStorage`, `sessionStorage`, cookies, URLs or exported CSV files;
- is sent only in the `Authorization` header of requests to `https://api.github.com`;
- is removed immediately when the user clicks **Disconnect**;
- disappears on reload or navigation;
- is never committed to this repository; and
- is never sent to a project-owned backend because there is no backend.

The app deliberately trades convenience for a smaller persistence risk: users must re-enter the token after a reload.

## Browser threat model

A static client application necessarily has access to the token while the page is open. A malicious change to the deployed JavaScript could therefore exfiltrate it.

Mitigations in this repository include:

- no third-party runtime JavaScript;
- no analytics or tag managers;
- no CDN dependencies;
- a restrictive Content Security Policy;
- no token persistence;
- source that can be audited directly; and
- a GitHub Actions test gate before deployment.

These controls reduce risk but do not make a pasted PAT equivalent to delegated OAuth authentication.

## Recommended token practice

- Prefer a fine-grained personal access token.
- Grant only the minimum read permission required for the intended mode.
- Use a short expiration period.
- Do not reuse a powerful general-purpose token.
- Revoke the token if you suspect the deployment has been modified or compromised.

For personal AI-credit usage, GitHub currently requires **Plan: read**.

For organisation AI-credit usage, GitHub currently requires the caller to be an organisation administrator and the fine-grained token to have **Administration: read** for the organisation.

## Recommended deployment practice

- Keep the repository public if you want users to be able to audit the exact code running on GitHub Pages.
- Protect `main` and review changes before deployment.
- Require pull requests and successful Actions checks before merge for shared deployments.
- Do not add analytics, tag managers, third-party JavaScript or external CDN assets without re-evaluating the token threat model.
- If you fork the project, inspect any changes to `connect-src`, `script-src`, `fetch()` calls and token handling with particular care.

## Stronger authentication for corporate deployment

For a wider corporate deployment, replace pasted PATs with a GitHub App or OAuth flow backed by a small trusted service or edge function. A backend can hold credentials required for a confidential-client exchange and issue short-lived sessions without training users to paste PATs into a website.

GitHub Pages alone cannot securely hold a client secret, so it is not a suitable place for a conventional confidential OAuth token exchange.
