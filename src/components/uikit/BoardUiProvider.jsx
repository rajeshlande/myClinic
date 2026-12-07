import { KitContext } from './KitContext.jsx';
import { boardUiKit } from './BoardUiKit.jsx';

/**
 * Provides the BoardUI kit and marks the subtree as piloted.
 *
 * `display: contents` keeps the wrapper out of layout — the marker is for the CSS in
 * `boardui.css`, not a box. Dialogs in this app render inside their page rather than
 * through a portal, so they inherit the marker and the parity rules reach them.
 */
export default function BoardUiProvider({ children }) {
  return (
    <KitContext.Provider value={boardUiKit}>
      <div className="ui-pilot" style={{ display: 'contents' }}>{children}</div>
    </KitContext.Provider>
  );
}
