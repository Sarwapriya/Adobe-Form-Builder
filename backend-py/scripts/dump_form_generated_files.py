"""One-off read-only diagnostic: prints a form's draft/published FormVersion
ids, their locales (from the stored definition JSON), and every
GeneratedFile row's fileName currently attached to each version -- used to
see directly in the database whether a Publish actually regenerated file
names, bypassing any UI caching.

  python scripts/dump_form_generated_files.py --project-code CE1H27 --subsidiary SELV
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import select

from app.db import get_sessionmaker
from app.models.form import Form
from app.models.form_version import FormVersion
from app.models.generated_file import GeneratedFile


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-code", required=True)
    parser.add_argument("--subsidiary", required=True)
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

        for form in forms:
            print(f"\nForm {form.id} ({form.name}) status={form.status}")
            print(f"  currentDraftVersionId={form.currentDraftVersionId}")
            print(f"  publishedVersionId={form.publishedVersionId}")
            for label, version_id in (("draft", form.currentDraftVersionId), ("published", form.publishedVersionId)):
                if not version_id:
                    continue
                version = db.get(FormVersion, version_id)
                if version is None:
                    print(f"  [{label}] version {version_id}: NOT FOUND")
                    continue
                definition = json.loads(version.definition)
                locale_codes = [l.get("code") for l in definition.get("locales", [])]
                print(f"  [{label}] version {version_id} status={version.status} locales={locale_codes}")
                files = list(
                    db.execute(select(GeneratedFile).where(GeneratedFile.formVersionId == version_id)).scalars()
                )
                for f in sorted(files, key=lambda f: f.fileName):
                    edited = f" (hand-edited at {f.editedAt})" if f.editedAt else ""
                    print(f"      {f.fileType:8s} {f.fileName}{edited}")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
