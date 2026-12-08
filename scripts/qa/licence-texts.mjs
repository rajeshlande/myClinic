/**
 * The licence texts npm does not carry (SEC-17).
 *
 * Three of the thirty-three packages that can reach the browser ship no licence file. The
 * MIT/BSD obligation is to reproduce the copyright notice *and* the permission notice, so for
 * those the text has to be written down once, here, with the source recorded next to it —
 * rather than living in somebody's memory. Everything else is read from the installed package
 * at generation time; the generator **fails** when a runtime package needs an entry and has
 * none, so this list cannot silently fall behind the lockfile.
 */

/**
 * The MIT permission text, verbatim, with the copyright line removed. Copied from this
 * repository's own `LICENSE`, so the tree holds one MIT body rather than two that can drift
 * apart.
 */
export const MIT_TEXT = `Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

/**
 * Keyed by package name (not version): the notice is a fact about the package, and a patch
 * release does not change who wrote it. `text: null` means "the notice is the whole
 * obligation" — true for Remix Icon, whose licence asks for a copyright line and a link, not a
 * reproduction, when individual icons are used inside a larger product.
 */
export const CURATED = {
  'qrcode-generator': {
    licence: 'MIT',
    notice: `Copyright (c) 2009 Kazuhiko Arase

Licensed under the MIT license: http://www.opensource.org/licenses/mit-license.php

The word 'QR Code' is a registered trademark of DENSO WAVE INCORPORATED.`,
    text: MIT_TEXT,
    source: 'Copyright line: the header of the package\'s own dist/qrcode.js, which states the package is MIT but ships no LICENSE file. Page: https://github.com/kazuhikoarase/qrcode-generator',
  },
  'client-only': {
    licence: 'MIT',
    notice: 'Published by the React project as a two-line marker package; its package.json declares "license": "MIT" and it carries no separate copyright line anywhere on disk.',
    text: MIT_TEXT,
    source: 'https://www.npmjs.com/package/client-only — package.json states the licence; no LICENSE file is published.',
  },
  '@remixicon/react': {
    licence: 'Remix Icon License 1.0',
    notice: `Copyright (c) 2017-2026 Remix Design
Licence: Remix Icon License v1.0 — full text at https://github.com/Remix-Design/RemixIcon/blob/master/License

myClinic uses individual icons from Remix Icon inside a larger product. Section 5 requires a
copyright notice and a copy of — or link to — the licence when "distributing the complete Icon
library or substantial portions thereof", and states that for individual use of icons within
compiled apps and websites no copyright notice is required. The line above and the link meet
the stricter reading. The full text is not reproduced because the icons are not distributed as
a library, and selling them as one is what Section 3.1 prohibits.

Suggested attribution, as the licence offers it: "Icons by Remix Icon (https://remixicon.com)".`,
    text: null,
    source: 'https://remixicon.com — the package ships no licence file; the notice above follows Section 5 of the published licence.',
  },
};

/**
 * Source that lives in this tree but did not come from npm.
 *
 * npm cannot list it, so the lockfile cannot either — which is exactly why it belongs here,
 * next to the licence texts, rather than only in the hand-written notices page. A copy of MIT
 * source inside our own tree is still MIT; a licence change on this repository cannot relicense
 * it.
 */
export const VENDORED = [
  {
    name: 'BoardUI — free-tier component source',
    where: 'src/components/base/** and src/components/{select,textarea}/**',
    licence: 'MIT',
    distributed: true,
    note: `Component source copied by hand from BoardUI's free tier (no Pro code is present) and
rendered by this app, so it is distributed with it. Its licence is MIT: the copies in this tree
keep the upstream Figma-node comments but do not carry the upstream copyright line. Until that
line is restored from the source, this paragraph is the notice of record — \`docs/LICENSING.md\`
carries it as an open item.`,
  },
  {
    name: 'Cloudflare security-audit skill',
    where: '.claude/skills/security-audit/**',
    licence: 'MIT',
    distributed: false,
    note: `Contributor tooling vendored at a pinned upstream commit (c1c8a8c, see that directory's
VENDORED.md). It never reaches \`dist/\`.`,
  },
];
