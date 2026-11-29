# Research: hosting, ads and a future database for Pom Day

Researched 2026-11-28 against official docs, pricing pages and terms. Every claim links to its source in the Sources list (numbers in brackets, like [1]). Anything I could not confirm is marked **[unverified]** and collected under "Couldn't verify".

Constraints: a static Vite SPA (`dist/`), a custom domain, Google AdSense (which makes it a commercial site), and later accounts plus cloud sync of small per-user, per-day JSON documents. Solo hobby scale, so the cost at low traffic and the ops burden both matter.

## TL;DR

**Recommended: Cloudflare Workers (static assets) for hosting now, and Supabase (Postgres + Auth + RLS) for the database later.**

- **Vercel Hobby is ruled out for an ad-supported site.** Vercel's Terms say Hobby is for "personal or non-commercial use" only [2]. Until at least 2026-08-26, the Fair Use Guidelines also listed "the inclusion of advertisements, including but not limited to online advertising platforms like Google AdSense" as commercial usage [3]. The live page, updated 2026-11-12, no longer has that section [1], but the Terms clause still applies [2]. With Vercel, ads mean Pro at $20/month [4].
- **Cloudflare serves static assets free, with no request limit**: "Requests to static assets are free and unlimited" [8][9]. I found no non-commercial clause for the free plan. SPA fallback is a single config line [10], and custom domains are supported [11].
- **Supabase fits the data model well.** Auth is built in (50k MAU on the free plan), Row Level Security policies keyed on `auth.uid()` let the SPA call the database directly from the browser [21][22], and per-day bundles map naturally to a `jsonb` row per user per day. Free projects **pause after 1 week of inactivity** [21]. That doesn't matter while people use the app, but it does on a quiet launch. Pro is $25/month, and Pro projects are never paused [21][23].
- **The host and the database are independent.** Supabase is called from the browser, so it works the same behind Cloudflare, Vercel or Netlify. You can choose the host now and add the database later.

**Runner-up:** Vercel **Pro** ($20/month) + Supabase, if you value Vercel's preview deployments and the project already linked in `.vercel/` more than $240/year. **Budget alternative for the database:** Firebase (Firestore + Auth). Its free plan has no inactivity pause, but it is document-oriented and outside Postgres.

## Hosting comparison

| Host | Free tier allows ads / commercial use? | Free limits (relevant) | First paid tier | Notes |
|---|---|---|---|---|
| **Vercel** | **No.** Hobby is "personal or non-commercial use" [2]. AdSense was listed explicitly as commercial until at least Aug 2026 [3] | 100 GB Fast Data Transfer, 1M CDN requests, 1M function invocations per month [5]. Exceeding a Hobby limit generally means waiting 30 days [5] | **Pro $20/month** with $20 usage credit. 1 TB transfer, then from $0.15/GB. 10M CDN requests [4]. Extra developer seats $20/user/month [5] | SPA rewrite in `vercel.json` [6]. Spend management on Pro [5] |
| **Cloudflare Workers static assets** (or Pages) | Yes, as far as I can tell. No non-commercial clause found **[unverified as an explicit statement]** | Static asset requests free and unlimited [8][9]. Worker invocations are 100k/day on Free [9]. Pages Free: 500 builds/month, 20k files, 25 MiB per file, 100 custom domains per project [11] | Workers Paid, $5/month minimum [9] | `not_found_handling = "single-page-application"` in the Wrangler config [10]. Only a Worker script costs anything, and a pure SPA has no script [8] |
| **Netlify** | Terms of Use contain no non-commercial clause [13]. The Self-Serve Agreement is not checked **[unverified]** | 300 credits/month, hard cap. 1 GB = 20 credits, 10k requests = 2 credits, each production deploy = 15 credits [14]. That is about 15 GB/month if nothing else uses credits | Personal $9/month (1,000 credits) [12] | When credits run out, **every project on the team pauses** until the next cycle and shows "Site not available" [15] |
| **GitHub Pages** | **Poor fit.** "Not intended for or allowed to be used as a free web hosting service to run your online business… or providing commercial software as a service (SaaS)". Donation buttons are allowed [17]. The AUP doesn't "generally prohibit… advertising", but the "primary focus… should not be advertising" [18] | 1 GB site, 100 GB/month soft bandwidth limit, 10 builds/hour (soft) [16] | n/a | No custom response headers, so a CSP has to go in a `<meta>` tag **[unverified]**. No SPA rewrite (the usual workaround is a `404.html` copy) **[unverified]** |
| **Firebase Hosting** | No non-commercial restriction found **[unverified]** | Spark: 10 GB storage, **360 MB/day** transfer [19] | Blaze pay-as-you-go: $0.15/GB over 360 MB/day [19] | Auto SSL per custom domain [20]. Whether Spark includes custom domains isn't clear from the pricing table **[unverified]** |

Hosting verdict: Cloudflare is the only option that is both free and clearly allowed for an ad-supported site, with headroom. Vercel Pro is the comfortable paid option. Netlify Free works, but at about 15 GB/month a traffic spike pauses the whole site. Firebase Spark's 360 MB/day is tight.

## Database + auth comparison

| Option | Free tier | First paid tier | Built-in auth? | Fit for "small per-user JSON docs, called from a browser SPA" |
|---|---|---|---|---|
| **Supabase** | 500 MB DB, 50k auth MAU, 5 GB egress, 2 active projects. **Paused after 1 week of inactivity** [21] | **Pro from $25/month** ($10 compute credit, 100k MAU, 8 GB disk, 250 GB egress). Spend cap on by default [21]. Pro projects never paused [23] | Yes | **Excellent.** The browser uses the publishable key and RLS restricts rows (`using ((select auth.uid()) = user_id)`). Without RLS, a table in an exposed schema is readable and writable by anyone with a grant [22]. A table with `jsonb` per (user, day) fits |
| **Firebase** (Firestore + Auth) | 1 GiB stored, 50k reads, 20k writes and 20k deletes per day. Auth 50k MAU [19] | Blaze pay-as-you-go. Firestore rates are on Google Cloud pricing [19] | Yes | **Very good.** Built for direct client access: "Every database request from a Cloud Firestore mobile/web client library is evaluated against your security rules" [24]. One document per user per day is natural. Vendor lock-in, and not SQL |
| **Cloudflare D1** + auth | 5M rows read/day, 100k rows written/day, 5 GB, 10 DBs [9] | Workers Paid $5/month minimum [9] | **No** [25] | **Fair.** Accessed through Worker bindings or an HTTP API [25]. You would write a Worker API plus an auth layer (for example a third-party auth service), which means more code to own |
| **Neon** (Postgres) | 100 projects, 1 GB per project, 100 CU-hours per project, scales to zero after 5 min. Managed Better Auth up to 60k MAU. Data API over HTTP [26] | Launch, usage-based with no minimum: $0.106/CU-hour, $0.35/GB-month (about $15/month for a small database) [26] | Yes (Managed Better Auth) [26] | **Good on paper.** Whether the Data API offers RLS-style per-user access from the browser like Supabase does is **[unverified]**. Less of a turnkey browser SDK story |
| **Turso** (libSQL/SQLite) | 100 DBs, 5 GB, 500M rows read and 10M rows written per month [27] | Developer $4.99/month [27] | No built-in auth found [27] | **Fair.** Needs a server or Worker in front for per-user authorization **[unverified: no browser-safe access model found]** |
| **PocketBase** (self-hosted) | Free, open source. Single file with embedded DB, auth, realtime and a JS SDK [28] | Cost of a VPS | Yes | **Good fit, high ops burden.** You run, patch and back up a server. Pre-1.0 (v0.42.3) [28] |

DB verdict: Supabase is the best fit. It has auth, row-level isolation from the browser, Postgres and `jsonb`, all without writing a backend. The one real drawback is the 1-week inactivity pause on Free; plan to go to Pro ($25/month) once real users depend on sync. Firebase is the free-forever-ish alternative.

## AdSense requirements

- **Domain.** AdSense accepts domains (`website.com`), "subdomains on platforms that are already part of the public suffix list (e.g., site.appspot.com)", and partner-managed sites such as Blogger [31]. `vercel.app`, `pages.dev`, `workers.dev`, `netlify.app`, `github.io` and `web.app` are **all on the Public Suffix List** [32], so a free subdomain is eligible to be *added* in principle. Whether such sites actually get *approved* in practice is **[unverified]**. Plan for the custom domain anyway, since you want one.
- **Ownership verification.** The review "checks that you own the domain or have the ability to modify its content". Methods are the AdSense code snippet, ads.txt or a meta tag [30].
- **ads.txt.** It must sit in the root directory, "the directory or folder following the top level domain", for example `example.com/ads.txt`. It contains `google.com, pub-XXXXXXXXXXXXXXXX, DIRECT, f08c47fec0942fa0` [33]. Subdomains are handled through a `subdomain=` line in the root file [34]. Crawling takes a few days, or "up to a month" for low-traffic sites [33]. For Pom Day, put it in `public/ads.txt` so Vite copies it to the `dist/` root. On an apex plus `www` setup, make sure the domain AdSense knows serves it.
- **Privacy policy.** It must disclose that "third party vendors, including Google, use cookies to serve ads based on a user's prior visits", and link to opt-outs (Google Ads Settings, aboutads.info). If third-party serving isn't opted out, it must also name those vendors [35].
- **EEA/UK/Switzerland consent.** To serve personalized ads there, you must use a **Google-certified CMP integrated with IAB TCF**. This has applied since 16 Jan 2024 (EEA/UK) and 31 Jul 2024 (CH). Google's own "Privacy & messaging" European regulations message qualifies (Google LLC CMP, ID 300). Without a certified CMP, that traffic gets only non-personalized or limited ads [36]. The free path is to turn on the Privacy & messaging GDPR message in AdSense.

## Hosting gotchas with ads

- **CSP.** AdSense supports only a **strict, nonce-based CSP** (`'strict-dynamic'`), not domain allowlists, "because the domains that the AdSense ad code uses change over time" [37]. A static SPA can't mint a new nonce per request without an edge function or Worker. The practical options are no CSP, or a non-blocking CSP. Treat this as a decision, not a default.
- **Vercel Toolbar.** Vercel has a per-environment toggle, including "Production Deployments" (default on), and it injects `vercel.live` scripts. If you set a CSP you must allow-list those [7]. Turn it off for production if you use Vercel.
- **Cloudflare script rewriting.** If your domain's DNS is proxied by Cloudflare, zone features such as Rocket Loader defer and rewrite page scripts, and a CSP needs adjusting for them [29]. Leave Rocket Loader off so it doesn't interfere with `adsbygoogle.js` (whether it's on by default is **[unverified]**).
- **SPA fallback vs ads.txt.** A catch-all rewrite (`/(.*) → /index.html` on Vercel [6], or the SPA mode on Cloudflare [10]) still serves real files first. Check that `https://<domain>/ads.txt` returns the text file and not `index.html` after deploying.
- **Exceeding free limits.** Netlify Free pauses all projects [15], and Vercel Hobby generally makes you wait 30 days [5]. Either one would take down ad revenue. Cloudflare's static requests aren't metered [8].

## Migration path (localStorage to Supabase)

- **Keep `dayStore`'s async API as the seam.** `App.tsx` already `await`s `dayStore.*`, and only `src/dayStore.ts` and `src/storage/local.ts` touch storage. Add a storage adapter interface (`readJson` / `writeJson` / `removeKey` plus list-by-prefix) with a local implementation and a Supabase implementation, and leave the planner and UI untouched.
- **Schema.** Use one table, `day_bundles(user_id uuid references auth.users, day date, bundle jsonb, schema_version int, updated_at timestamptz, primary key (user_id, day))`, with RLS enabled and select/insert/update/delete policies on `(select auth.uid()) = user_id` [22].
- **Auth.** Add Supabase Auth (email magic link or Google) as optional. Signed-out users keep the current localStorage behaviour, so the app still works offline and without an account.
- **First-login import.** On first sign-in, upload every `pomDay.day.*` key, then switch reads to the cloud. Keep localStorage as an offline cache, and resolve conflicts with `updated_at` last-write-wins, since one user editing one day is low contention.
- **Ops.** Put the Supabase URL and publishable key in Vite env vars (safe to ship because RLS is the gate) [22]. Move to Pro before users depend on sync so the project can't be paused [21][23].

## Sources

1. Vercel Fair Use Guidelines (live, updated 2026-11-12): https://vercel.com/docs/limits/fair-use-guidelines
2. Vercel Terms of Service, section 4 (Hobby: personal or non-commercial use): https://vercel.com/legal/terms
3. Vercel Fair Use Guidelines, "Commercial usage" section, archived 2026-08-26: http://web.archive.org/web/20260826050210/https://vercel.com/docs/limits/fair-use-guidelines
4. Vercel pricing: https://vercel.com/pricing
5. Vercel Hobby plan docs: https://vercel.com/docs/plans/hobby
6. Vite on Vercel (SPA rewrites): https://vercel.com/docs/frameworks/frontend/vite
7. Vercel Toolbar visibility and CSP: https://vercel.com/docs/vercel-toolbar/managing-toolbar
8. Cloudflare Workers static assets billing: https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/
9. Cloudflare Workers pricing (incl. D1): https://developers.cloudflare.com/workers/platform/pricing/
10. Cloudflare Workers SPA routing: https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/
11. Cloudflare Pages limits: https://developers.cloudflare.com/pages/platform/limits/
12. Netlify pricing: https://www.netlify.com/pricing/
13. Netlify Terms of Use: https://www.netlify.com/legal/terms-of-use/
14. Netlify credit-based plans: https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-credit-based-plans/credit-based-pricing-plans/
15. Netlify paused projects: https://docs.netlify.com/manage/accounts-and-billing/billing/resume-paused-projects/
16. GitHub Pages limits: https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits
17. GitHub Terms for Additional Products (Pages): https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features
18. GitHub Acceptable Use Policies (advertising): https://docs.github.com/en/site-policy/acceptable-use-policies/github-acceptable-use-policies
19. Firebase pricing: https://firebase.google.com/pricing
20. Firebase Hosting custom domain: https://firebase.google.com/docs/hosting/custom-domain
21. Supabase pricing: https://supabase.com/pricing
22. Supabase Row Level Security: https://supabase.com/docs/guides/database/postgres/row-level-security
23. Supabase billing: https://supabase.com/docs/guides/platform/billing-on-supabase
24. Firestore Security Rules: https://firebase.google.com/docs/firestore/security/get-started
25. Cloudflare D1 overview: https://developers.cloudflare.com/d1/
26. Neon pricing: https://neon.com/pricing
27. Turso pricing: https://turso.tech/pricing
28. PocketBase: https://pocketbase.io/
29. Cloudflare Rocket Loader: https://developers.cloudflare.com/speed/optimization/content/rocket-loader/
30. AdSense: connect your site: https://support.google.com/adsense/answer/12169212
31. AdSense: site management changes (eligible sites): https://support.google.com/adsense/answer/12170421?hl=en
32. Public Suffix List: https://publicsuffix.org/list/public_suffix_list.dat
33. AdSense: ads.txt guide: https://support.google.com/adsense/answer/12171612
34. AdSense: ads.txt FAQs (subdomains): https://support.google.com/adsense/answer/9785052?hl=en
35. AdSense: required privacy policy content: https://support.google.com/adsense/answer/1348695
36. AdSense: Google-certified CMP requirement: https://support.google.com/adsense/answer/13554116
37. AdSense: ad code with a CSP: https://support.google.com/adsense/answer/16283098?hl=en

## Couldn't verify

- **Why Vercel dropped the "Commercial usage" section** from the Fair Use page in Nov 2026, and whether its stance on ads changed. The Terms still restrict Hobby to non-commercial use [2], so treat ads as not allowed on Hobby unless Vercel support confirms otherwise in writing.
- **An explicit "commercial use OK on Free" statement** from Cloudflare, Netlify (Self-Serve Subscription Agreement) or Firebase. I found no restriction, but I also found no affirmative statement.
- **Whether AdSense approves sites on free PSL subdomains** (`*.vercel.app`, `*.pages.dev`) in practice. They are eligible to be added [31][32], but I found no approval criteria specific to them.
- **Whether Firebase Spark includes custom domains.** The pricing table cell was blank [19].
- **Whether Cloudflare Rocket Loader is on by default** for new zones [29].
- **Neon Data API / Turso browser access with per-user authorization**, equivalent to Supabase RLS.
- **SPA fallback and custom headers on GitHub Pages.** I didn't check this, since Pages is a poor fit anyway.
