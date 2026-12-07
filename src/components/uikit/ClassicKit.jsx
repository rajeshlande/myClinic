/**
 * The app's own controls, as one object.
 *
 * Every piloted screen reads its controls from a kit, and this is the one it gets by
 * default — so a clinic that never asks for the pilot gets exactly the markup it had
 * before, with no branch of its own.
 */
import { Button, Field, Input, Select, Textarea } from '../ui.jsx';

export const classicKit = { Button, Field, Input, Select, Textarea };
