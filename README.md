# shiplean.app

The landing page for **ShipLean**, the free, open-source, self-hosted planning tool: backlogs, boards and sprints with a forecast that tells you what fits. It is a single static page that says what ShipLean is and that it is open source and coming soon.

| Folder | What it is |
|---|---|
| [`site/`](site/) | The website. Plain HTML and CSS with no build step: `index.html`, `tokens.css`, `favicon.svg`, `og-image.png` and the screenshots in `shots/`. |
| [`functions/`](functions/) | The one Cloudflare Pages function, described [below](#the-findings-function). Its tests are in [`tests/`](tests/). |
| [`design/`](design/) | Reference assets: logo and favicon, design tokens, full-resolution screenshots of every screen in light and dark, and the social card source. See [`design/README.md`](design/README.md). |

## Run it locally

Open `site/index.html` in a browser, or serve the folder:

```sh
npx serve site
```

## Deploy

Merging to `main` publishes the site and its function. [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) uploads `site/` and `functions/` to the Cloudflare Pages project `shiplean`, which serves `shiplean.app` and `www.shiplean.app`. It runs when something under `site/`, `functions/` or the workflow itself changes, and you can also start it by hand from the Actions tab.

The workflow needs two repository secrets: `CLOUDFLARE_API_TOKEN`, a token with **Account → Cloudflare Pages: Edit**, and `CLOUDFLARE_ACCOUNT_ID`.

To deploy by hand with the same token in your environment, run this from the root of the repository, so that wrangler picks up `functions/`:

```sh
npx wrangler pages deploy site --project-name shiplean --branch main
```

## The findings function

Apps built with ShipLean's Findings libraries post feature counts to `https://shiplean.app/v1/findings`. [`functions/v1/findings.js`](functions/v1/findings.js) passes each `POST` on to `https://prod.shiplean.app/v1/findings` with the body and four headers: `Content-Type`, `Origin`, `User-Agent` and `Accept-Language`. It sends no cookie and needs no secret. It answers with the status and body it gets back. It answers 413 without forwarding when `Content-Length` is over 65,536 bytes, 502 if production can't be reached or answers with a redirect, and 504 if production takes more than 10 seconds. Any other method gets 405. Every answer has `Access-Control-Allow-Origin: *`. Every other path is a static file.

The free plan allows 100,000 function requests a day, counted across the whole Cloudflare account, and the count resets at midnight UTC. Set the Pages project to **fail open** for that limit (**Settings → Runtime → Fail open / closed**), so the site stays up when the requests run out. Counts sent after that are lost until the reset.

Run the tests with Node 22 or later:

```sh
node --test tests/*.test.mjs
```

To run the site with the function, point it at a collector on your machine. Without `FINDINGS_UPSTREAM`, a local `POST` goes to production.

```sh
npx wrangler pages dev site --binding FINDINGS_UPSTREAM=http://127.0.0.1:8791/v1/findings
```

Never set `FINDINGS_UPSTREAM` on the live site.

## Editing the page

- Colours, fonts and radii come from `site/tokens.css`, a copy of the ShipLean app's design tokens. Change the page's look there or in the `<style>` block in `index.html`, not with one-off hex values.
- Every screenshot exists in light and dark. The page shows the one that matches the visitor's theme, so add or replace both.
- Links to GitHub point at the [`shiplean`](https://github.com/shiplean) org. Point them at the app repo once it is public.
