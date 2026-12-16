#!/usr/bin/env node
/**
 * Pre-flight check for GitHub Pages: verifies the built bundle uses relative
 * asset paths, ships the PWA files, and resolves routes with the hash router.
 * Run with: npm run check:pages   (after npm run build)
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { budgetProblems, describe, readBuild } from './perf-budget.mjs';

const dist = 'dist';
const problems = [];
const notes = [];

if (!existsSync(dist)) {
  console.error('✗ dist/ not found — run `npm run build` first.');
  process.exit(1);
}

const html = readFileSync(join(dist, 'index.html'), 'utf8');

// 1. Assets must be addressable from a sub-path. Two shapes are valid on Pages:
//    relative (./assets/…) — works at /, /<repo>/ and a custom domain — or an
//    absolute path that includes the repository sub-path (/myClinic/assets/…),
//    which is what an explicit VITE_BASE build produces.
const base = (process.env.VITE_BASE || '').trim();
let expectPrefix = null;
if (base && base !== '/' && base !== './') expectPrefix = base.endsWith('/') ? base : `${base}/`;

const assetRefs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
const absolute = assetRefs.filter((u) => u.startsWith('/') && !u.startsWith('//'));
const wrongBase = expectPrefix ? absolute.filter((u) => !u.startsWith(expectPrefix)) : absolute;
if (!absolute.length) notes.push('assets use relative URLs (any base path)');
else if (wrongBase.length) problems.push(expectPrefix
  ? `asset paths do not sit under ${expectPrefix}: ${wrongBase.join(', ')}`
  : `absolute asset paths without VITE_BASE: ${wrongBase.join(', ')}`);
else if (!expectPrefix) problems.push(`absolute asset paths break project pages (set VITE_BASE=/<repo>/): ${absolute.join(', ')}`);
else notes.push(`assets pinned to the ${expectPrefix} base`);

// 2. PWA files.
for (const file of ['manifest.webmanifest', 'sw.js', 'icon-192.png', 'icon-512.png', 'icon.svg', '.nojekyll']) {
  if (!existsSync(join(dist, file))) problems.push(`missing ${file} in dist/`);
}
if (existsSync(join(dist, 'manifest.webmanifest'))) {
  const manifest = JSON.parse(readFileSync(join(dist, 'manifest.webmanifest'), 'utf8'));
  if (!manifest.start_url?.startsWith('./')) problems.push('manifest start_url must be relative (./#/app/dashboard)');
  if (manifest.icons?.length < 2) problems.push('manifest needs 192px and 512px icons');
  else notes.push(`${manifest.icons.length} manifest icons`);
}

// 3. Service worker must use relative URLs so it works under /repo/.
if (existsSync(join(dist, 'sw.js'))) {
  const sw = readFileSync(join(dist, 'sw.js'), 'utf8');
  if (/['"]\/index\.html['"]/.test(sw)) problems.push('sw.js caches absolute /index.html — use relative paths');
  else notes.push('service worker scoped relatively');
}

// 4. Bundle present.
const assets = existsSync(join(dist, 'assets')) ? readdirSync(join(dist, 'assets')) : [];
if (!assets.some((f) => f.endsWith('.js'))) problems.push('no JavaScript bundle in dist/assets');
else notes.push(`${assets.length} built files`);

// 4b. The third-party notices ship with the app (SEC-17). MIT, BSD, ISC, Apache, the SIL Open
//     Font License and the Remix Icon licence all require their notices to accompany the copy a
//     user receives — and this bundle ships twelve .woff2 files and an icon set. A notices file
//     that only exists in the repository does not discharge that, so the built tree is checked
//     rather than the source.
const notices = join(dist, 'THIRD-PARTY-NOTICES.txt');
if (!existsSync(notices)) {
  problems.push('dist/THIRD-PARTY-NOTICES.txt is missing — the licences of the bundled fonts and icons require it');
} else {
  const text = readFileSync(notices, 'utf8');
  const missing = ['SIL OPEN FONT LICENSE', 'Permission is hereby granted, free of charge', 'Apache License', 'Remix Icon License']
    .filter((needle) => !text.includes(needle));
  if (missing.length) problems.push(`dist/THIRD-PARTY-NOTICES.txt is incomplete: no ${missing.join(', no ')}`);
  else notes.push(`third-party notices shipped (${(text.length / 1024).toFixed(0)} kB, fonts + icons included)`);
}

// 5. Deep links rely on hash routing.
if (!existsSync(join(dist, '404.html'))) notes.push('404.html fallback not generated (CI adds it)');

// 6. The Content-Security-Policy, in both the carriers that can hold it.
//    A policy that ships in one place and not the other is worse than none: it
//    reads as protection in review and is absent in the browser. GitHub Pages
//    ignores _headers, so the meta tag is the only one that reaches production
//    there — and a real header is the only one that can carry frame-ancestors.
const metaTag = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)"/);
if (!metaTag) {
  problems.push('built index.html has no Content-Security-Policy meta tag');
} else {
  const policy = metaTag[1];
  const scriptSrc = /(?:^|;\s*)script-src ([^;]*)/.exec(policy)?.[1] ?? '';
  if (/'unsafe-inline'|'unsafe-eval'|\*/.test(scriptSrc)) {
    problems.push(`script-src is not strict: "${scriptSrc.trim()}"`);
  }
  if (!/default-src 'self'/.test(policy)) problems.push("CSP has no default-src 'self'");
  if (!/(?:^|;\s*)object-src 'none'/.test(policy)) problems.push("CSP does not set object-src 'none'");
  if (!/(?:^|;\s*)base-uri 'self'/.test(policy)) problems.push("CSP does not set base-uri 'self'");

  if (!existsSync(join(dist, '_headers'))) {
    problems.push('dist/_headers is missing — a header-aware host would send no security headers');
  } else {
    const headers = readFileSync(join(dist, '_headers'), 'utf8');
    if (headers.includes('__CSP__')) {
      problems.push('dist/_headers still contains the __CSP__ placeholder — the build did not fill it in');
    }
    const headerLine = headers.match(/^\s*Content-Security-Policy: (.+)$/m);
    if (!headerLine) {
      problems.push('dist/_headers has no Content-Security-Policy line');
    } else {
      const header = headerLine[1].trim();
      if (!/frame-ancestors 'none'/.test(header)) problems.push("the header CSP cannot frame-ancestors 'none'");
      // The meta tag is the header minus frame-ancestors, and nothing else. If they
      // ever disagree, one of the two carriers is telling a different story.
      const expectedMeta = header.split('; ').filter((d) => !d.startsWith('frame-ancestors ')).join('; ');
      if (expectedMeta !== policy) problems.push('the index.html CSP and the _headers CSP disagree');
      else notes.push(`CSP in both carriers, script-src 'self', connect-src ${/connect-src ([^;]+)/.exec(header)?.[1].trim() ?? '?'}`);
    }
  }
  for (const extra of ['X-Content-Type-Options: nosniff', 'X-Frame-Options: DENY', 'Cross-Origin-Opener-Policy: same-origin']) {
    if (!readFileSync(join(dist, '_headers'), 'utf8').includes(extra)) problems.push(`dist/_headers is missing ${extra}`);
  }
}

// 7. Performance budgets (1.89.0). The audit found no budget anywhere in the repository, which is how
//    ≈471 KB of gzipped JavaScript reached the first paint without a red gate. `scripts/perf-budget.mjs`
//    owns the numbers; this gate runs after a build, which is the only place they can be measured.
//    A ceiling breach is a problem (this release made it worse); being over the target is a note (the
//    backlog Phase 3 removes), because a gate that is red on the day it is written gets switched off.
const budget = budgetProblems(readBuild(dist));
notes.push(...describe(readBuild(dist)));
budget.warnings.forEach((w) => notes.push(`${w} — Phase 3's target, not this release's failure`));
budget.problems.forEach((p) => problems.push(p));

console.log('myClinic — GitHub Pages readiness');
notes.forEach((n) => console.log(`  ✓ ${n}`));
if (problems.length) {
  problems.forEach((p) => console.error(`  ✗ ${p}`));
  console.error(`\n${problems.length} problem(s) found.`);
  process.exit(1);
}
console.log('\nReady to deploy: build works from any base path.');
