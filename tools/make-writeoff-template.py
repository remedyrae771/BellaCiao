# Шаблон бланка списания из файла Numbers кухни: python3 tools/make-writeoff-template.py <путь к numbers_parser> <бланк.numbers> templates/spisanie.xlsx
# Шаблон бланка списания: точная копия бланка кухни (Numbers → Excel), без примеров данных
import sys, datetime, warnings
warnings.filterwarnings('ignore')
sys.path.insert(0, sys.argv[1])
from numbers_parser import Document
from openpyxl import Workbook
from openpyxl.styles import Font, Alignment, Border, Side, PatternFill
from openpyxl.utils import get_column_letter
doc = Document(sys.argv[2]); OUT = sys.argv[3]
wb = Workbook(); wb.remove(wb.active)
FONT_MAP = {'Helvetica Neue': 'Calibri'}  # в Numbers это Calibri Bold, библиотека подменяет на Helvetica
def side(b):
    if not b or not getattr(b, 'width', 0): return Side()
    c = b.color; col = 'FF%02X%02X%02X' % (c.r, c.g, c.b) if c else 'FF000000'
    return Side(style='thin', color=col)
for sh in doc.sheets:
    t = sh.tables[0]
    ws = wb.create_sheet(sh.name)
    for c in range(t.num_cols):
        pt = t.col_width(c); ws.column_dimensions[get_column_letter(c + 1)].width = round(max(1, (pt * 96 / 72 - 5) / 7), 2)
    for r in range(t.num_rows): ws.row_dimensions[r + 1].height = round(t.row_height(r), 1)
    for r in range(t.num_rows):
        for c in range(t.num_cols):
            cell = t.cell(r, c); x = ws.cell(row=r + 1, column=c + 1)
            v = cell.value
            if isinstance(v, datetime.datetime) and not (r == 0 or (sh.name.startswith('Порча') and r == 0)):
                v = cell.formatted_value  # «брутто» было записано как дата 03.05 — это 3.5
            x.value = v if v != ' ' else None
            if isinstance(v, datetime.datetime): x.number_format = 'dd.mm.yyyy'
            st = cell.style
            if st:
                x.font = Font(name=FONT_MAP.get(st.font_name, st.font_name), size=st.font_size, bold=st.bold, italic=st.italic, underline='single' if st.underline else None)
                h = st.alignment.horizontal.name.lower() if st.alignment else 'general'
                h = {'auto': 'general', 'natural': 'general'}.get(h, h)
                vv = st.alignment.vertical.name.lower() if st.alignment else 'center'
                vv = {'middle': 'center'}.get(vv, vv)
                x.alignment = Alignment(horizontal=h if h in ('left', 'center', 'right', 'justify', 'general') else 'general', vertical=vv if vv in ('top', 'center', 'bottom') else 'center', wrap_text=bool(getattr(st, 'wrap', False)))
                bg = st.bg_color
                if bg and (bg.r, bg.g, bg.b) != (255, 255, 255): x.fill = PatternFill('solid', fgColor='%02X%02X%02X' % (bg.r, bg.g, bg.b))
            b = cell.border
            if b: x.border = Border(top=side(b.top), right=side(b.right), bottom=side(b.bottom), left=side(b.left))
    for m in t.merge_ranges: ws.merge_cells(m)
    ws.page_setup.paperSize = 9; ws.page_setup.orientation = 'portrait'
    ws.sheet_properties.pageSetUpPr.fitToPage = True; ws.page_setup.fitToWidth = 1; ws.page_setup.fitToHeight = 0
    ws.print_area = f'A1:{get_column_letter(t.num_cols)}{t.num_rows}'

# ---- убираем примеры данных (строки актов), оставляем всё остальное как в бланке ----
def clear(ws, r1, r2, cols, unit_col=None, unit=None):
    for r in range(r1, r2 + 1):
        for c in cols: ws.cell(row=r, column=c).value = None
        if unit_col: ws.cell(row=r, column=unit_col).value = unit
s1 = wb['Порча и Перемещение']
s1['B1'] = datetime.datetime(2026, 1, 1)
clear(s1, 6, 10, [2, 3, 4, 5])      # перемещение на бар
clear(s1, 28, 52, [2, 3, 4, 5])     # порча
for name in ('Питание персонала', 'Акт списания Проработка', 'Акт списания Маркетинг'):
    ws = wb[name]
    clear(ws, 6, 34, [2, 3, 4])
for r in range(6, 35):
    for name in ('Акт списания Проработка', 'Акт списания Маркетинг'): wb[name].cell(row=r, column=3).value = 'Кг'
wb.save(OUT); print('ok', wb.sheetnames)
# номера строк — по центру, как в бланке
from openpyxl import load_workbook
wb = load_workbook(OUT)
for ws in wb:
    for row in ws.iter_rows(min_col=1, max_col=1):
        c = row[0]
        if isinstance(c.value, (int, float)):
            c.alignment = Alignment(horizontal='center', vertical='center')
wb.save(OUT); print('центровка ок')
