"""One-off read-only diagnostic for the Question Master page showing "No
active subsidiary has a form under this project code yet." even though the
project code is locked -- that message means `question_master_service.
_get_relevant_forms` found zero rows for the project code, which happens
when either (a) no Form actually has this exact projectCode string (a stray
space or a case difference is enough -- the match is an exact, case-sensitive
SQL equality), (b) every matching Form is soft-deleted (isDeleted=1), or
(c) every matching Form's subsidiary is no longer active (Subsidiary.
isActive=0) or no longer exists by that exact name.

This prints every angle at once so the real cause is visible without
guessing:

  python scripts/diagnose_question_master_readiness.py --project-code CE1H27
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import func, select

from app.db import get_sessionmaker
from app.models.form import Form
from app.models.project_code import ProjectCode
from app.models.subsidiary import Subsidiary


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-code", required=True)
    args = parser.parse_args(argv)
    target = args.project_code

    db = get_sessionmaker()()
    try:
        print(f"Looking for projectCode={target!r} (exact match, case-sensitive)\n")

        pc_rows = list(db.execute(select(ProjectCode).where(func.lower(ProjectCode.code) == target.lower())).scalars())
        if not pc_rows:
            print(f'No ProjectCode row matches {target!r} at all (even case-insensitively).')
        for pc in pc_rows:
            exact = pc.code == target
            print(
                f"  ProjectCode row: code={pc.code!r} isLocked={pc.isLocked} isOpen={pc.isOpen}"
                + ("" if exact else "  <-- DIFFERENT CASE/SPACING FROM WHAT YOU TYPED")
            )
        print()

        # Every Form whose projectCode matches case-insensitively, regardless of
        # isDeleted/subsidiary-active status -- the widest possible net, to catch
        # a case/spacing mismatch against the exact match the app actually uses.
        all_candidates = list(
            db.execute(select(Form).where(func.lower(Form.projectCode) == target.lower())).scalars()
        )
        if not all_candidates:
            print(f"No Form row has projectCode matching {target!r} even case-insensitively.")
            print("-> Forms for this campaign were likely created under a different project code string.")
            return 1

        active_subsidiary_names = {
            s.name for s in db.execute(select(Subsidiary).where(Subsidiary.isActive == True)).scalars()  # noqa: E712
        }
        all_subsidiary_rows = {s.name: s for s in db.execute(select(Subsidiary)).scalars()}

        print(f"Found {len(all_candidates)} Form row(s) matching {target!r} case-insensitively:\n")
        exact_nonDeleted_activeSubsidiary_count = 0
        for f in all_candidates:
            exact_code = f.projectCode == target
            sub_row = all_subsidiary_rows.get(f.subsidiaryId)
            reasons = []
            if not exact_code:
                reasons.append(f"projectCode is {f.projectCode!r}, not an exact match")
            if f.isDeleted:
                reasons.append("isDeleted=1 (soft-deleted)")
            if sub_row is None:
                reasons.append(f"no Subsidiary row named {f.subsidiaryId!r}")
            elif not sub_row.isActive:
                reasons.append(f"Subsidiary {f.subsidiaryId!r} is inactive (isActive=0)")
            elif sub_row.isDeleted:
                reasons.append(f"Subsidiary {f.subsidiaryId!r} is soft-deleted")

            counted_by_app = exact_code and not f.isDeleted and f.subsidiaryId in active_subsidiary_names
            if counted_by_app:
                exact_nonDeleted_activeSubsidiary_count += 1

            print(
                f"  Form {f.id} ({f.name!r}) subsidiary={f.subsidiaryId!r} status={f.status} "
                f"isDeleted={f.isDeleted} -> {'COUNTED by Question Master' if counted_by_app else 'EXCLUDED: ' + '; '.join(reasons)}"
            )

        print(f"\n{exact_nonDeleted_activeSubsidiary_count} of {len(all_candidates)} form(s) would actually show up on the Question Master page.")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
