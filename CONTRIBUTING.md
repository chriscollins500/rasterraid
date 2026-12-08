# Contributing to RasterRaid

Start from a public Civitai example or a synthetic fixture. Record the expected source links, exact version IDs, and the visible result when they matter to the change. Check both hostnames when modifying a route or browsing permission boundary.

```sh
npm ci --ignore-scripts
npm run build
npm test
npm run verify:bundle
node site/build.mjs --check
```

Edit the documentation in `site/`, run `node site/build.mjs` and include the changed `docs/` files. The project website and Wiki cover user workflows. [Development guide](https://chriscollins500.github.io/rasterraid/development/) · [GitHub Wiki](https://github.com/chriscollins500/rasterraid/wiki)

The Civitai SDK packages are development dependencies. The contract tests validate the app manifest and exercise the SDK’s estimate route with synthetic data for both hostnames. Keep the browser bridge for batched estimates. Civitai’s batch totals track reservations, and the quote cards display the estimated charge and the author fee.

The Pages workflow checks the served documentation against `docs/deployment.json` after deployment. To check the same files manually, use the checkout for the deployed revision.

    node --use-system-ca site/verify.mjs --published

For a local build served at `/rasterraid/`, pass its loopback URL. Check the Civitai claim by piping a fresh passing hosted-build receipt to the same command with `--hosted`. Use the saved bundle receipt for the live release when the working app version is ahead.

    npm run --silent verify:bundle | npm run --silent verify:hosted | node --use-system-ca site/verify.mjs --published --hosted

The hosted check uses the app owner's existing Civitai CLI authentication. The Pages check reads public files and uses zero Buzz. [GitHub maintenance and release policy](.github/MAINTAINERS.md)

Use the loopback simulation for workflow confirmation and recovery. A live quote uses 0 Buzz. Keep credentials, signed URLs and personal run records outside commits and public reports. [Security reporting](SECURITY.md)
