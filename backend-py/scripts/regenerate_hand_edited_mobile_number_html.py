"""One-off repair for a form's HTML file(s) that were hand-edited (via Edit
Files) specifically around the Mobile Number field -- most commonly an
attempt to work around the Configuration page's "required" toggle not
visibly taking effect.

That toggle (and any other Mobile Number setting) genuinely can't take
effect on an already hand-edited HTML file: `publish_form` always preserves
a hand-edited HTML file verbatim whenever the form's *structure* hasn't
changed (`compute_structure_fingerprint` only tracks which fields/questions
exist, not a field's `required` flag or any other setting) -- so once a
file is hand-edited, every later Configuration-page change to that field is
silently discarded on every future Publish, forever, no matter how it's
republished/redeployed afterward.

This clears the hand-edited flag (`editedAt`/`editedByUserId`) on exactly
the HTML files that both (a) are hand-edited and (b) contain the Mobile
Number field's `id="mobileNumber"` markup, and immediately regenerates
their on-disk content fresh from the form's *current* FormDefinition/
BuilderConfig -- the same content a real Publish would produce today,
using the same config-resolution helpers (project code, recaptcha site
key, analytics params, page-error overrides) `publish_form` itself uses.
Once this runs, the Configuration page's settings for this field are back
in full control of this file going forward -- you still need to Deploy
afterward to push the regenerated file to Adobe, but no further Publish is
needed to pick up this specific repair.

Targets a specific form's *editable* version (its published version if the
form is published, its current draft otherwise -- the exact version Edit
Files/Publish itself reads from), identified by --project-code and
--subsidiary. Never touches a hand-edited file that doesn't contain the
Mobile Number field, so any other legitimate hand customization on this
form is left alone. Skips (with a warning) if the current definition fails
validation, the same gate Publish itself uses.

  python scripts/regenerate_hand_edited_mobile_number_html.py --project-code CE1H27 --subsidiary SETK [--dry-run]
"""

from __future__ import annotations

import sys

sys.path.insert(0, ".")

import argparse

from sqlalchemy import select

from app.db import get_sessionmaker
from app.form_pipeline import generate_solution, validate_form_definition
from app.form_pipeline.form.definition import FormDefinition
from app.form_pipeline.codegen.types import BuilderConfig
from app.models.form import Form
from app.models.form_version import FormVersion
from app.models.generated_file import GeneratedFile as GeneratedFileEntity
from app.services.file_service import absolute_file_path
from app.services.form_builder_service import (
    _enforce_variants_for_origin,
    _resolve_analytics_param_updates,
    _resolve_page_error_updates,
    _resolve_recaptcha_site_key,
)


def _editable_version_id(form: Form) -> str | None:
    if form.status == "published" and form.publishedVersionId:
        return form.publishedVersionId
    if form.status == "draft" and form.currentDraftVersionId:
        return form.currentDraftVersionId
    return None


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-code", required=True, help='Form.projectCode to target, e.g. "CE1H27"')
    parser.add_argument("--subsidiary", required=True, help='Form.subsidiaryId to target, e.g. "SETK"')
    parser.add_argument("--dry-run", action="store_true", help="Report what would change without writing anything.")
    args = parser.parse_args()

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

        touched = 0
        for form in forms:
            version_id = _editable_version_id(form)
            if version_id is None:
                print(f"Form {form.id} ({form.name}): no editable version to repair")
                continue

            version = db.get(FormVersion, version_id)
            if version is None:
                print(f"Form {form.id} ({form.name}): editable version {version_id} not found")
                continue

            definition = FormDefinition.model_validate_json(version.definition)
            definition = definition.model_copy(update={"pageError": _resolve_page_error_updates(db, definition)})
            validation = validate_form_definition(definition)
            if len(validation.errors) > 0:
                print(f"Form {form.id} ({form.name}): current definition fails validation, skipping — fix it in the builder first")
                continue

            config = _enforce_variants_for_origin(form.origin, BuilderConfig.model_validate_json(version.config))
            generation_config = config.model_copy(
                update={
                    "projectCode": form.projectCode,
                    **_resolve_analytics_param_updates(db, form),
                    **_resolve_recaptcha_site_key(db, form),
                }
            )
            generated_by_name = {f.path: f for f in generate_solution(definition, generation_config)}

            rows = list(
                db.execute(
                    select(GeneratedFileEntity).where(
                        GeneratedFileEntity.formVersionId == version_id,
                        GeneratedFileEntity.fileType == "html",
                        GeneratedFileEntity.editedAt.is_not(None),
                    )
                ).scalars()
            )
            if not rows:
                print(f"Form {form.id} ({form.name}): no hand-edited HTML files")
                continue

            for row in rows:
                path = absolute_file_path(row.filePath)
                try:
                    with open(path, "r", encoding="utf-8", newline="") as fh:
                        current_content = fh.read()
                except FileNotFoundError:
                    print(f"  SKIP {row.filePath}: file missing on disk")
                    continue

                if 'id="mobileNumber"' not in current_content:
                    continue  # hand-edited for some other reason — leave it alone

                generated = generated_by_name.get(row.fileName)
                if generated is None:
                    print(f"  SKIP {row.filePath}: codegen no longer produces a file by this name")
                    continue

                touched += 1
                print(f"  {'[dry-run] would regenerate' if args.dry_run else 'regenerating'} {row.filePath}")
                if not args.dry_run:
                    with open(path, "w", encoding="utf-8", newline="") as fh:
                        fh.write(generated.contents)
                    row.editedAt = None
                    row.editedByUserId = None

        if args.dry_run:
            print(f"Dry run — would regenerate {touched} file(s).")
        else:
            db.commit()
            print(f"Regenerated {touched} file(s). Deploy the form to push the change to Adobe.")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
