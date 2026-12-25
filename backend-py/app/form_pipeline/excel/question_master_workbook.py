"""Port of packages/shared/src/excel/questionMasterWorkbook.ts.

Serializes Question Master rows into `.xlsx` bytes — the write-side
counterpart to the (removed) Excel parser's read-only use of the `xlsx` npm
package. A single "Question Master" sheet, header row first, columns in
`_COLUMNS` order regardless of row key insertion order. Uses `openpyxl` in
place of the `xlsx` npm package.
"""

from __future__ import annotations

import csv
from io import BytesIO, StringIO

from openpyxl import Workbook

from .question_master_rows import QuestionMasterRow

# Exact column order of the reference Question Master workbooks.
_COLUMNS: tuple[str, ...] = (
    "division",
    "project",
    "subsidiary",
    "country_alpha_2",
    "locale",
    "question_code",
    "question_text_full",
    "question_text_alias",
    "mandatory_yn",
    "local_yn",
    "type",
    "answer_code",
    "answer_text_full",
    "answer_text_alias",
)


def build_question_master_workbook(rows: list[QuestionMasterRow]) -> bytes:
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Question Master"

    sheet.append(list(_COLUMNS))
    for row in rows:
        sheet.append([row[column] for column in _COLUMNS])

    buffer = BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def build_question_master_csv(rows: list[QuestionMasterRow]) -> bytes:
    """Same rows/column order as `build_question_master_workbook`, as a plain
    UTF-8 CSV instead of an `.xlsx` — this is the file pushed to Adobe's SFTP
    QuestionMaster ingest folder (see sftp_service.deploy_question_master_file),
    which expects a readable, unencrypted CSV rather than a spreadsheet.

    Encoded as UTF-8 WITH a BOM (`utf-8-sig`) — still plain, unencrypted text,
    but the 3-byte signature is what makes Excel (and most other tools that
    sniff a file's encoding rather than assume UTF-8) render right-to-left
    scripts like Arabic/Hebrew/Kurdish correctly instead of as mojibake.
    Plain `utf-8` with no BOM is indistinguishable, to a sniffer, from the
    legacy single-byte codepage Excel falls back to otherwise."""
    buffer = StringIO(newline="")
    writer = csv.writer(buffer)
    writer.writerow(_COLUMNS)
    for row in rows:
        writer.writerow([row[column] for column in _COLUMNS])
    return buffer.getvalue().encode("utf-8-sig")
