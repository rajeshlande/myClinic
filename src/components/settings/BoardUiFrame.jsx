import { cloneElement } from 'react';
import { boardUiKit } from './Kit.jsx';

/**
 * Renders a Settings panel through the BoardUI kit.
 *
 * The panel is the one the page already built, cloned with a different `kit` prop —
 * no second copy of the markup, the validation or the save calls. Loaded through
 * `React.lazy` from the page, so a clinic that never asks for the pilot never
 * downloads the vendor components.
 */
export default function BoardUiFrame({ panel }) {
  // `ui-pilot` scopes the parity rules in boardui.css that put the vendor label and
  // hint onto this app's type scale while a screen is only half migrated.
  return <div className="ui-pilot">{cloneElement(panel, { kit: boardUiKit })}</div>;
}
