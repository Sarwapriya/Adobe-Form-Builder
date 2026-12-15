"""One-off read-only diagnostic: runs the same validate_form_definition +
generate_solution steps publish_form does against a form's current draft
definition, and prints the result -- used to see exactly why a Publish click
might be silently failing (validation errors abort publish_form before any
database write, leaving GeneratedFile rows at whatever they were before).

  python scripts/diagnose_publish.py --project-code CE1H27 --subsidiary SELV
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import select

from app.db import get_sessionmaker
from app.form_pipeline import BuilderConfig, FormDefinition, generate_solution, validate_form_definition
from app.form_pipeline.codegen.file_names import resolve_file_names
from app.models.form import Form
from app.models.form_version import FormVersion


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
            draft_version = db.get(FormVersion, form.currentDraftVersionId) if form.currentDraftVersionId else None
            if draft_version is None:
                print("  No draft version.")
                continue

            definition = FormDefinition.model_validate_json(draft_version.definition)
            config = BuilderConfig.model_validate_json(draft_version.config)
            config = config.model_copy(update={"projectCode": form.projectCode})

            validation = validate_form_definition(definition)
            print(f"  validation.errors ({len(validation.errors)}):")
            for e in validation.errors:
                print(f"    - {e}")
            print(f"  validation.warnings ({len(validation.warnings)}):")
            for w in validation.warnings:
                print(f"    - {w}")

            if len(validation.errors) == 0:
                file_names = resolve_file_names(definition, config)
                print("  Would generate these file names:")
                for lang in file_names.languages:
                    print(f"    {lang.locale}: {lang.css}, {lang.ffHtml}, {lang.ocHtml}")
                files = generate_solution(definition, config)
                print(f"  generate_solution produced {len(files)} files:")
                for f in sorted(files, key=lambda f: f.path):
                    print(f"    {f.path}")
            else:
                print("  generate_solution NOT attempted -- publish_form would abort here with outcome=invalid.")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
