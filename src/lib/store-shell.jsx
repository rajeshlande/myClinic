/**
 * The store's provider, reachable only through a dynamic import (1.93.0).
 *
 * `App.jsx` renders this as a `lazy()` boundary around the routes that have a clinic behind them, so
 * the data layer is a chunk of its own instead of part of the entry. The file is deliberately this
 * small: its whole job is to be the seam that a bundler can put on the other side of an `import()`.
 *
 * What it must *not* become: a place for logic. If this module grows, the boundary has started leaking
 * and the marketing page will pay for it again. `src/lib/store-context.js` carries the why.
 */
import { StoreProvider } from './store.jsx';

export default function StoreShell({ session, children }) {
  return <StoreProvider session={session}>{children}</StoreProvider>;
}
