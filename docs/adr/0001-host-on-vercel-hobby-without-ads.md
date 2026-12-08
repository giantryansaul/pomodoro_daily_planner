# 1. Host on Vercel Hobby, without ads, until there are users

Date: 2026-11-28
Status: accepted

## Context

Pom Day is a static Vite SPA with all data in `localStorage`. We want a public URL to start getting users. Monetizing with ads (AdSense) and adding a database (needed once calendar import lands) are both planned, but neither is needed for launch.

Research in [docs/research/hosting-and-database.md](../research/hosting-and-database.md) found that Vercel's Terms limit the free Hobby plan to personal or non-commercial use, and Vercel has explicitly counted AdSense as commercial use.

## Decision

- Deploy to **Vercel Hobby** (free) from the GitHub repo, with a custom domain.
- **No ads** while on Hobby. The app stays non-commercial.
- No database yet.

## Consequences

- Turning on ads means first moving to **Vercel Pro** ($20/month) or another host (Cloudflare Workers static assets was the free option in the research). Re-open this ADR then.
- Calendar import from an exported file (`docs/superpowers/specs/2026-11-29-ics-calendar-import-design.md`) runs entirely in the browser and needs no database. A database comes back only if live calendar sync is pursued; Supabase is then the leading option: it is called from the browser, so it works on any host. Its free tier pauses projects after 1 week of inactivity.
- Hobby limits (100 GB transfer, 1M CDN requests per month) are far above what a new static app needs.
