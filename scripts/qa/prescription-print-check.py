"""Verify physical PDF pages from prescription-print.mjs; requires PyMuPDF."""
import collections
import json
import os
import re
import sys
import tempfile

import pymupdf

root = os.environ.get('MYCLINIC_QA_OUTPUT', os.path.join(tempfile.gettempdir(), 'myclinic-prescription-print-qa'))
with open(os.path.join(root, 'manifest.json'), encoding='utf-8') as f:
    manifest = json.load(f)
errors = []
counts = collections.Counter()
for case in manifest:
    with pymupdf.open(os.path.join(root, case['file'])) as document:
        counts[(case['count'], len(document))] += 1
        text = '\n'.join(page.get_text() for page in document)
        for index, page in enumerate(document):
            page_text = page.get_text()
            expected = f'Page {index + 1} of {len(document)}'
            numbers = re.findall(r'Page \d+ of \d+', page_text)
            if numbers != [expected]:
                errors.append((case['file'], index + 1, 'page numbering', numbers))
            for identity in ['Fictional Clinic', case['patient'], case['code'], case['rx']]:
                if identity not in page_text:
                    errors.append((case['file'], index + 1, 'missing identity', identity))
            for x0, y0, x1, y1, word, *_ in page.get_text('words'):
                if x0 < 0 or y0 < 0 or x1 > page.rect.width + .5 or y1 > page.rect.height + .5:
                    errors.append((case['file'], index + 1, 'outside page', word))
        for n in range(1, case['count'] + 1):
            if f'Fictional medicine {n:02}' not in text:
                errors.append((case['file'], 'missing medicine', n))
        for marker in ['END-COMPLAINT', 'END-ADVICE']:
            if marker not in ''.join(text.split()):
                errors.append((case['file'], 'missing text', marker))
        for marker in case.get('markers', []):
            if marker not in ''.join(text.split()):
                errors.append((case['file'], 'missing long-header marker', marker))
        if case.get('detailed'):
            for marker in ['QA-ALLERGY', 'QA-DIAGNOSIS', 'QA-TEST', 'QA-NOTE',
                           'SCHEDULE H1', '1 tablet', '10 tablets', '25 Dec 2026']:
                if marker not in text:
                    errors.append((case['file'], 'missing clinical detail', marker))
            pix = document[-1].get_pixmap(alpha=False)
            offset = ((pix.height - 50) * pix.width + pix.width // 2) * 3
            if any(value < 250 for value in pix.samples[offset:offset + 3]):
                errors.append((case['file'], 'paper backdrop is not white'))
        if case.get('extreme'):
            for token, expected_count in [('ComplaintWord', 180), ('AdviceWord', 600), ('NoteWord', 650)]:
                if text.count(token) != expected_count:
                    errors.append((case['file'], 'wrong token count', token, text.count(token)))
            if not all(marker in ''.join(text.split()) for marker in ['ENDDRUG', 'END-NOTES']):
                errors.append((case['file'], 'missing extreme row marker'))
        if 'Section ' in text or '\ufffd' in text:
            errors.append((case['file'], 'screen section number or replacement character in print'))
with pymupdf.open(os.path.join(root, 'unsupported.pdf')) as document:
    text = '\n'.join(page.get_text() for page in document)
    if 'Prescription not printed' not in text or 'does not support' not in text or 'Medicine' in text:
        errors.append(('unsupported.pdf', 'fallback warning missing or document printed'))
print(f'{len(manifest)} PDF cases; (medicines, physical pages) counts: {dict(counts)}')
if errors:
    for error in errors:
        print('FAIL', error)
    sys.exit(1)
print('Physical numbering, repeated identity, row markers, page bounds and fallback checks passed.')
