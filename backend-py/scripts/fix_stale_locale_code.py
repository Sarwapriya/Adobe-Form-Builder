"""One-off fix for a form whose definition still has an old, uncorrected
locale code baked in (e.g. "ku" instead of "ku_IQ") from before its
subsidiary's master locale list (Configuration > Access & Locales) was
corrected. That correction only affects the master list -- a form's own
`FormDefinition.locales` is a one-time copy made when the locale was added
(LocaleManagerPanel.addLocaleFromMaster), never re-synced afterward -- so an
already-published form keeps the stale code forever unless fixed directly.

Renames every occurrence of the old locale code to the new one inside a
form's draft and published FormVersion rows: the `locales[].code` entry,
`meta.defaultLocale` if it matches, and every per-locale text map's key
(validationMessages, pageError, thankYou, question/field text-by-locale
maps, mobileNumber.countriesByLocale, etc.) -- found generically by
recursively renaming any dict key that exactly equals the old code, rather
than hand-listing every map shape, since a short language-subtag-only key
like "ku" is never used for anything else in this schema. Content under
that key (already-entered translations) is preserved untouched -- only the
key itself changes, so no translated text is lost.

Idempotent: re-running after the rename is already applied finds nothing
left to rename and makes no changes.

  python scripts/fix_stale_locale_code.py --project-code CE1H27 --subsidiary SELV --old-code ku --new-code ku_IQ [--dry-run]
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

# Plain `python scripts/fix_stale_locale_code.py` puts the script's own
# directory on sys.path[0], not the backend root -- masked locally by the
# dev venv's editable `pip install -e .`, but the Docker image has no such
# install (the `app` package only exists on disk under /app/app), so this
# same invocation fails there with "No module named 'app'". See
# run_sql_file.py's own copy of this same fix for the full explanation.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import select

from app.db import get_sessionmaker
from app.models.form import Form
from app.models.form_version import FormVersion


def _rename_locale_key(node: object, old_code: str, new_code: str) -> tuple[object, int]:
    """Recursively rewrites `node`, renaming any dict key exactly equal to
    `old_code` to `new_code` (keeping its value untouched), and fixing any
    string value exactly equal to `old_code` found under a `"code"` or
    `"defaultLocale"` key. Returns (new_node, number of changes made)."""
    changes = 0
    if isinstance(node, dict):
        result: dict = {}
        for key, value in node.items():
            new_value, sub_changes = _rename_locale_key(value, old_code, new_code)
            changes += sub_changes
            if key in ("code", "defaultLocale") and new_value == old_code:
                new_value = new_code
                changes += 1
            out_key = new_code if key == old_code else key
            if out_key != key:
                changes += 1
            result[out_key] = new_value
        return result, changes
    if isinstance(node, list):
        result_list = []
        for item in node:
            new_item, sub_changes = _rename_locale_key(item, old_code, new_code)
            changes += sub_changes
            result_list.append(new_item)
        return result_list, changes
    return node, changes


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-code", required=True, help='Form.projectCode to target, e.g. "CE1H27"')
    parser.add_argument("--subsidiary", required=True, help='Form.subsidiaryId to target, e.g. "SELV"')
    parser.add_argument("--old-code", required=True, help='The stale locale code to replace, e.g. "ku"')
    parser.add_argument("--new-code", required=True, help='The correct locale code, e.g. "ku_IQ"')
    parser.add_argument("--dry-run", action="store_true", help="Report what would change without saving")
    args = parser.parse_args(argv)

    db = get_sessionmaker()()
    try:
        forms = list(
            db.execute(
                select(Form).where(
                    Form.projectCode == args.project_code,
                    Form.subsidiaryId == args.subsidiary,
                    Form.isDeleted == False,  # noqa: E712
                )
            ).scalars()
        )
        if not forms:
            print(f"No form found for projectCode={args.project_code!r} subsidiaryId={args.subsidiary!r}")
            return 1

        total_versions_changed = 0
        for form in forms:
            version_ids = {v for v in (form.currentDraftVersionId, form.publishedVersionId) if v}
            if not version_ids:
                print(f"Form {form.id} ({form.name}): no draft/published version to check")
                continue
            versions = list(db.execute(select(FormVersion).where(FormVersion.id.in_(version_ids))).scalars())
            for version in versions:
                definition = json.loads(version.definition)
                new_definition, changes = _rename_locale_key(definition, args.old_code, args.new_code)
                role = "draft" if version.id == form.currentDraftVersionId else "published"
                if changes == 0:
                    print(f"Form {form.id} ({form.name}) [{role}] version {version.id}: nothing to change")
                    continue
                print(f"Form {form.id} ({form.name}) [{role}] version {version.id}: {changes} occurrence(s) renamed")
                if not args.dry_run:
                    version.definition = json.dumps(new_definition)
                    total_versions_changed += 1

        if args.dry_run:
            print("Dry run -- no changes saved.")
        else:
            db.commit()
            print(f"Saved. {total_versions_changed} version row(s) updated.")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
