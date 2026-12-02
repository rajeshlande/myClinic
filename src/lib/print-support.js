/**
 * A paginated prescription uses page-margin boxes for physical page counters.
 * Parsing support is a prerequisite, not proof that a particular printer/engine
 * will render correctly. The user must still inspect the print preview.
 */
export function supportsPrintPageNumbers(doc = globalThis.document) {
  if (!doc?.head?.appendChild || !doc.createElement) return false;
  const style = doc.createElement('style');
  try {
    doc.head.appendChild(style);
    style.sheet.insertRule('@page myclinic-probe { @top-right { content: "Page " counter(page) " of " counter(pages); } }');
    const rule = style.sheet.cssRules[0];
    return Boolean(rule?.cssRules && [...rule.cssRules].some((item) => /@top-right/i.test(item.cssText) && /counter\(pages\)/i.test(item.cssText)));
  } catch {
    return false;
  } finally {
    style.remove();
  }
}
