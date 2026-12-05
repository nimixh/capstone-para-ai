"""Validate the compiled report using Poppler and the authored source contracts."""
from pathlib import Path
import hashlib
import json
import re
import subprocess
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'output/report/source'
PDF = SOURCE / 'main.pdf'
text = subprocess.check_output(['pdftotext', '-layout', str(PDF), '-'], text=True)
bbox = subprocess.check_output(['pdftotext', '-bbox-layout', str(PDF), '-'], text=True)
ns = {'x': 'http://www.w3.org/1999/xhtml'}
pages = ET.fromstring(bbox).findall('.//x:page', ns)
violations = []
for number, page in enumerate(pages, 1):
    for word in page.findall('.//x:word', ns):
        value = word.text or ''
        left, right, bottom = (float(word.get(k)) for k in ['xMin', 'xMax', 'yMax'])
        if left < 70 or right > 530 or (bottom > 780 and not re.fullmatch('[ivxlcdm0-9]+', value)):
            violations.append({'page': number, 'word': value})

body = '\n'.join((SOURCE / name).read_text() for name in [
    'chapters-1-2.tex', 'chapters-3-4.tex', 'chapter-5.tex', 'chapters-6-7.tex'])
labels = re.findall(r'\\label\{([^}]+)\}', body)
references = re.findall(r'\\ref\{([^}]+)\}', body)
citations = list(dict.fromkeys(key for group in re.findall(r'\\cite\{([^}]+)\}', body) for key in group.split(',')))
bibliography = re.findall(r'\\bibitem\{([^}]+)\}', (SOURCE / 'references.tex').read_text())
log = (SOURCE / 'main.log').read_text()
assert not violations, violations
assert len(labels) == len(set(labels)), 'Duplicate labels'
assert set(labels) == set(references), 'Uncited or unresolved figure/table label'
assert citations == bibliography, 'Bibliography differs from first-citation order'
assert not re.search(r'\?\?|TODO|TBD|INSERT HERE', text), 'Unresolved marker'
assert 'Overfull' not in log and 'undefined' not in log.lower(), 'Layout/reference warning'

def grams(value, length=12):
    words = re.findall(r'[a-z]+', value.lower())
    return {tuple(words[i:i+length]) for i in range(len(words)-length+1)}

comparison = ROOT / 'tmp/report/argus.txt'
start = re.search(r'^\s*1\s+INTRODUCTION\s*$', text, re.M)
assert start, 'Main-text boundary not found'
main_text = text[start.start():]
end = re.search(r'APPENDIX\s+A\s+REFERENCES', main_text)
if end:
    main_text = main_text[:end.start()]
shared = len(grams(main_text) & grams(comparison.read_text())) if comparison.exists() else None
shared_full = len(grams(text) & grams(comparison.read_text())) if comparison.exists() else None
result = {
    'pages': len(pages), 'chapters': 7, 'references': len(bibliography),
    'tables': sum(label.startswith('tab:') for label in labels),
    'figures': sum(label.startswith('fig:') for label in labels),
    'uniqueReferencedFigureTableLabels': len(labels),
    'printBoundaryExceptions': violations, 'unresolvedMarkers': False,
    'overfullBoxes': False, 'unresolvedReferences': False,
    'shared12WordBodySequencesWithArgus': shared,
    'shared12WordFullDocumentSequencesWithArgus': shared_full,
    'bodyComparisonExcludes': 'Front matter, contents/lists, bibliography and appendices',
    'overlapCheckIsInstitutionalAssessment': False,
    'pdfSha256': hashlib.sha256(PDF.read_bytes()).hexdigest(),
}
(ROOT / 'docs/report-evidence/pdf-preflight.json').write_text(json.dumps(result, indent=2) + '\n')
print(json.dumps(result, indent=2))
