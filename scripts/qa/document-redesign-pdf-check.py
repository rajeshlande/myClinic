"""Inspect fictional output of document-redesign.mjs (requires PyMuPDF)."""
import os
from pathlib import Path
import pymupdf

folder = Path(os.environ.get('MYCLINIC_QA_OUTPUT', '/tmp/myclinic-doc-redesign'))
for name in ('invoice-2-unpaid', 'invoice-2-paid', 'invoice-2-void', 'invoice-30-partial', 'report', 'chart', 'chart-billing', 'prescription', 'prescription-long'):
    doc = pymupdf.open(folder / (name + '.pdf'))
    pages = [p.get_text() for p in doc]
    for page in doc:
        pixels = page.get_pixmap()
        assert tuple(pixels.samples[:3]) == (255, 255, 255), (name, 'paper margin is not white')
    text = '\n'.join(pages)
    assert all('Fictional Cedar Clinic' in page and 'DEMO' in page for page in pages), name
    if name.startswith('invoice-'):
        n = int(name.split('-')[1])
        assert all(f'QA-{n}-{name.split("-")[2].upper()}' in page for page in pages), name
        for i in range(1, n + 1):
            assert text.count(f'Fictional service {i:02}') == 1, (name, i)
        assert 'NOT FOR PAYMENT' in text and 'Balance' in text and 'Fictional invoice note' in text, name
        assert 'Scan to pay' not in text, name
        assert 'VOID' in text.upper() if name.endswith('void') else True
        assert 'Fictional demo invoice' in text, name
    if name == 'prescription-long':
        assert len(pages) > 1 and all('QA-RX-LONG' in page for page in pages), name
        for i in range(1, 26):
            assert text.count(f'Fictional medicine {i:02}') == 1, (name, i)
        assert 'Fictional advice' in text
    if name == 'chart-billing':
        assert 'overview section' not in text and 'billing section' in text and 'INV/' in text, name
    print(name, len(pages), 'pages — verified')
