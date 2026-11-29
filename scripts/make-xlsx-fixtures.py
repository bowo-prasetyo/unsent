"""Builds the XLSX test corpus in src/modules/data/fixtures/.

Two independent producers, so the reader is tested against real-world
variety rather than against our own writer:
  * openpyxl writes the source workbooks (inline formula cells without
    cached results, rich text, 1904 date system, hidden sheet, sparse cells)
  * LibreOffice re-saves people.xlsx (shared strings, cached formula
    results, its own styles), the way most "real" files look

Run: python3 scripts/make-xlsx-fixtures.py   (needs openpyxl; LibreOffice optional)
"""
import datetime as dt
import os
import shutil
import subprocess
import tempfile

from openpyxl import Workbook
from openpyxl.cell.rich_text import CellRichText, TextBlock
from openpyxl.cell.text import InlineFont
from openpyxl.workbook.properties import CalcProperties
from openpyxl.utils.datetime import CALENDAR_MAC_1904

OUT = os.path.join(os.path.dirname(__file__), '..', 'src', 'modules', 'data', 'fixtures')
os.makedirs(OUT, exist_ok=True)


def people(path):
    wb = Workbook()
    ws = wb.active
    ws.title = 'People'
    ws.append(['id', 'name', 'zip', 'price', 'active', 'joined', 'start', 'seen', 'total'])
    rows = [
        (1, 'Ana', '00123', 1.5, True, dt.date(2024, 3, 1), dt.time(9, 30), dt.datetime(2024, 3, 1, 13, 45, 0)),
        (2, '  Bo  ', '90210', 0.1 + 0.2, False, dt.date(1999, 12, 31), dt.time(17, 0), dt.datetime(2000, 1, 1, 0, 0, 1)),
    ]
    for i, r in enumerate(rows, start=2):
        ws.append(list(r) + [f'=D{i}*2'])
    ws['B2'].number_format = '@'
    ws['F2'].number_format = 'yyyy-mm-dd'
    ws['F3'].number_format = 'dd/mm/yyyy'
    ws['G2'].number_format = 'hh:mm'
    ws['G3'].number_format = 'h:mm AM/PM'
    ws['H2'].number_format = 'yyyy-mm-dd hh:mm:ss'
    ws['H3'].number_format = 'yyyy-mm-dd hh:mm:ss'
    ws['A5'] = 'gap above'  # an empty row 4
    ws['K5'] = 'far column'  # sparse: J5 empty
    ws['B6'] = CellRichText(['Zo', TextBlock(InlineFont(b=True), 'ë'), ' & <co>'])
    ws['C6'] = '#N/A'  # a string, not an error

    notes = wb.create_sheet('Notes 2024')
    notes['A1'] = 'note'
    notes['A2'] = 'first line\nsecond line'
    secret = wb.create_sheet('Secret')
    secret.sheet_state = 'hidden'
    secret['A1'] = 'hidden value'
    wb.calculation = CalcProperties(fullCalcOnLoad=True)
    wb.save(path)


def mac_dates(path):
    wb = Workbook()
    wb.epoch = CALENDAR_MAC_1904
    ws = wb.active
    ws.title = 'Mac'
    ws.append(['when'])
    ws.append([dt.date(2024, 3, 1)])
    ws['A2'].number_format = 'yyyy-mm-dd'
    wb.save(path)


people(os.path.join(OUT, 'people-openpyxl.xlsx'))
mac_dates(os.path.join(OUT, 'dates-1904-openpyxl.xlsx'))

soffice = shutil.which('soffice') or shutil.which('libreoffice')
if soffice:
    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run([soffice, '--headless', '--convert-to', 'xlsx:Calc MS Excel 2007 XML', '--outdir', tmp,
                        os.path.join(OUT, 'people-openpyxl.xlsx')], check=True, capture_output=True)
        shutil.move(os.path.join(tmp, 'people-openpyxl.xlsx'), os.path.join(OUT, 'people-libreoffice.xlsx'))
else:
    print('LibreOffice not found; people-libreoffice.xlsx not regenerated')
print('fixtures written to', os.path.abspath(OUT))
