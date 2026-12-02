"""Check the generated fictional print PDFs; optionally decode UPI QRs with --qr."""
import collections
import decimal
import json
import os
import sys
import tempfile
import urllib.parse

import pymupdf

root = os.environ.get('MYCLINIC_QA_OUTPUT', os.path.join(tempfile.gettempdir(), 'myclinic-token-invoice-qa'))
with open(os.path.join(root, 'manifest.json'), encoding='utf-8') as source:
    cases = json.load(source)
errors = []
pages = collections.Counter()
qr_passed = 0
check_qr = '--qr' in sys.argv
if check_qr:
    import cv2
    import numpy as np

for case in cases:
    with pymupdf.open(os.path.join(root, case['file'])) as document:
        pages[len(document)] += 1
        text = '\n'.join(page.get_text() for page in document)
        compact = ''.join(text.split())
        if case['invoice'] not in compact:
            errors.append((case['file'], 'invoice reference missing'))
        for amount in case['amounts']:
            if amount not in compact:
                errors.append((case['file'], 'amount missing', amount))
        if case['lineAmount'] not in text:
            errors.append((case['file'], 'line amount missing or split', case['lineAmount']))
        for number in range(1, case['count'] + 1):
            if f'FictionalService{number:02d}' not in compact:
                errors.append((case['file'], 'missing line', number))
        for label in ['Subtotal', 'Discount', 'GST', 'Total', 'Paid', 'Balance']:
            if label not in text:
                errors.append((case['file'], 'missing total label', label))
        for index, page in enumerate(document):
            for x0, y0, x1, y1, word, *_ in page.get_text('words'):
                if x0 < 0 or y0 < 0 or x1 > page.rect.width + .5 or y1 > page.rect.height + .5:
                    errors.append((case['file'], index + 1, 'text outside page', word))
        # Sample the content area below the footer in the simple one-line sample.
        if case['count'] == 1:
            pix = document[-1].get_pixmap(alpha=False)
            offset = ((pix.height - 50) * pix.width + pix.width // 2) * 3
            if any(value < 250 for value in pix.samples[offset:offset + 3]):
                errors.append((case['file'], 'bottom paper backdrop is not white'))
        if check_qr and case['status'] != 'paid':
            decoded = []
            for page in document:
                pix = page.get_pixmap(matrix=pymupdf.Matrix(3, 3), alpha=False)
                image = np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width, 3)
                value, _, _ = cv2.QRCodeDetector().detectAndDecode(image)
                if value:
                    decoded.append(value)
            if len(decoded) != 1:
                errors.append((case['file'], 'wrong number of decodable UPI codes', len(decoded)))
            else:
                uri = urllib.parse.urlparse(decoded[0])
                query = urllib.parse.parse_qs(uri.query)
                expected = decimal.Decimal(case['amounts'][-1].replace('₹', '').replace(',', ''))
                if (uri.scheme != 'upi' or query.get('pa') != ['fictional@upi']
                        or query.get('cu') != ['INR'] or decimal.Decimal(query.get('am', ['-1'])[0]) != expected):
                    errors.append((case['file'], 'UPI payee/currency/amount mismatch'))
                else:
                    qr_passed += 1

if '--invoices-only' not in sys.argv:
    with pymupdf.open(os.path.join(root, 'token.pdf')) as document:
        if len(document) != 1:
            errors.append(('token.pdf', 'expected one page'))
        else:
            page = document[0]
            if abs(page.rect.width - 80 * 72 / 25.4) > 1 or abs(page.rect.height - 170 * 72 / 25.4) > 1:
                errors.append(('token.pdf', 'wrong paper dimensions'))
            pix = page.get_pixmap(alpha=False)
            offset = ((pix.height - 15) * pix.width + pix.width // 2) * 3
            if any(value < 250 for value in pix.samples[offset:offset + 3]):
                errors.append(('token.pdf', 'bottom paper backdrop is not white'))
    image = pymupdf.Pixmap(os.path.join(root, 'token.png'))
    if (image.width, image.height) != (960, 1560):
        errors.append(('token.png', 'wrong image dimensions', image.width, image.height))
print(f'{len(cases)} invoice PDFs, page counts {dict(pages)}; ' + ('token checks skipped.' if '--invoices-only' in sys.argv else 'token PDF and PNG checked.'))
print(f'UPI QR decoding: {qr_passed} checked.' if check_qr else 'UPI QR decoding: skipped (pass --qr with OpenCV and NumPy).')
if errors:
    for error in errors:
        print('FAIL', error)
    sys.exit(1)
print('Invoice content, page bounds and backdrop checks passed; token dimensions checked unless skipped.')
