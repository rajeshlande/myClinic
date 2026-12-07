/**
 * One kit per screen, chosen at the shell.
 *
 * A page that can be piloted reads `Button`, `Field`, `Input`, `Select` and
 * `Textarea` from `useKit()` instead of importing them. The default value is the
 * app's own kit, so an un-piloted screen behaves exactly as before and needs no
 * branch of its own.
 *
 * When `?ui=boardui` is on, the BoardUI kit arrives through a lazy import — the
 * classic bundle never contains the vendored components — and the provider wraps the
 * app in `.ui-pilot`, which is what the parity rules in `boardui.css` hang off.
 */
import { createContext, lazy, Suspense, useContext } from 'react';
import { classicKit } from './ClassicKit.jsx';
import { useUiPilot } from '../../lib/use-ui-pilot.js';

export const KitContext = createContext(classicKit);

export const useKit = () => useContext(KitContext);

const BoardUiProvider = lazy(() => import('./BoardUiProvider.jsx'));

export function KitProvider({ children }) {
  const pilot = useUiPilot();
  if (!pilot) return <KitContext.Provider value={classicKit}>{children}</KitContext.Provider>;
  return (
    // While the pilot chunk loads, the classic kit renders: a few milliseconds of the
    // app people already know beats an empty screen or a spinner on every navigation.
    <Suspense fallback={<KitContext.Provider value={classicKit}>{children}</KitContext.Provider>}>
      <BoardUiProvider>{children}</BoardUiProvider>
    </Suspense>
  );
}
