"""One-off repair for hand-frozen generated files that pre-date one or more
of the recent Mobile Number fixes landing in the shared codegen:

  1. `maxlength="10"` on the `#mobileNumber` <input> truncated a real user's
     input for any country whose national number is 10 digits (e.g. Iraq),
     before Parsley/libphonenumber-js ever saw the complete value. Fixed to
     `maxlength="11"`.
  2. The `mobileNumberByCountry` Parsley validator returned
     `phoneNumber && phoneNumber.isValid()`, which evaluates to `undefined`
     (not strict `false`) whenever libphonenumber-js can't even attempt a
     match (e.g. a 1-digit value) -- Parsley only treats an explicit `false`
     as invalid, so a too-short number silently passed. Fixed to
     `!!(phoneNumber && phoneNumber.isValid())`.
  3. The `#mobileNumber` <input> was missing a `data-parsley-type-message`
     attribute entirely on some older generated pages, so Parsley fell back
     to its own built-in English "This value should be digits." message
     instead of the per-locale translated one `setValidationMessage()` tries
     to apply at runtime (that function only updates elements the attribute
     selector `input[data-parsley-type-message]` already matches).

A normal Publish never regenerates an already hand-edited HTML/CSS/JS
GeneratedFile (see form_builder_service.publish_form's own doc comment --
a hand-edit to behavior JS/CSS is preserved unconditionally, and a
hand-edited HTML file is preserved whenever the form's structure hasn't
changed) -- so any form whose files were hand-edited before these fixes
landed keeps the old, buggy markup forever, no matter how many times it's
republished/redeployed afterward. This script finds exactly those files
(by looking for the old, pre-fix substrings, not by subsidiary/project code)
across every non-deleted Form's draft and published FormVersion, and
patches them in place on disk -- the same targeted edit an admin would make
by hand through the Edit Files screen, just scripted across every affected
file at once. It never touches a file that doesn't contain one of the old
substrings, and is safe to re-run (idempotent).

  python scripts/fix_stale_mobile_number_markup.py [--dry-run]
"""

from __future__ import annotations

import sys

sys.path.insert(0, ".")

import argparse
import re

from sqlalchemy import select

from app.db import get_sessionmaker
from app.models.form import Form
from app.models.generated_file import GeneratedFile as GeneratedFileEntity
from app.services.file_service import absolute_file_path

OLD_MAXLENGTH = 'maxlength="10" name="mobileNumber"'
NEW_MAXLENGTH = 'maxlength="11" name="mobileNumber"'

OLD_VALIDATOR_RETURN = "return phoneNumber && phoneNumber.isValid();"
NEW_VALIDATOR_RETURN = "return !!(phoneNumber && phoneNumber.isValid());"

# Matches the whole <input ... id="mobileNumber" ...> tag regardless of
# attribute order, so the missing-type-message check below only ever looks
# inside that one tag -- never touches a different attribute elsewhere in
# the page that happens to contain the same substring.
MOBILE_NUMBER_INPUT_TAG = re.compile(r'<input\b[^>]*\bid="mobileNumber"[^>]*>')


def _patch_html(content: str) -> tuple[str, list[str]]:
    applied: list[str] = []
    if OLD_MAXLENGTH in content:
        content = content.replace(OLD_MAXLENGTH, NEW_MAXLENGTH)
        applied.append("maxlength 10->11")

    match = MOBILE_NUMBER_INPUT_TAG.search(content)
    if match is not None:
        tag = match.group(0)
        # Only add our default message if the tag has no
        # data-parsley-type-message attribute at all -- a tag that already
        # has one (even with different text, e.g. a legitimate subsidiary-
        # specific customization) is left untouched.
        if "data-parsley-type-message=" not in tag and 'data-parsley-type="digits"' in tag:
            patched_tag = tag.replace(
                'data-parsley-type="digits"',
                'data-parsley-type-message="Digits are allowed" data-parsley-type="digits"',
                1,
            )
            content = content[: match.start()] + patched_tag + content[match.end() :]
            applied.append("added missing data-parsley-type-message")

    return content, applied


def _patch_js(content: str) -> tuple[str, list[str]]:
    applied: list[str] = []
    if OLD_VALIDATOR_RETURN in content:
        content = content.replace(OLD_VALIDATOR_RETURN, NEW_VALIDATOR_RETURN)
        applied.append("mobileNumberByCountry strict-boolean return")
    return content, applied


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true", help="Report what would change without writing anything.")
    args = parser.parse_args()

    db = get_sessionmaker()()
    try:
        forms = list(db.execute(select(Form).where(Form.isDeleted == False)).scalars())  # noqa: E712
        version_ids: set[str] = set()
        for form in forms:
            version_ids.update(v for v in (form.currentDraftVersionId, form.publishedVersionId) if v)

        if not version_ids:
            print("No form versions found.")
            return 0

        rows = list(
            db.execute(select(GeneratedFileEntity).where(GeneratedFileEntity.formVersionId.in_(version_ids))).scalars()
        )

        patched = 0
        for row in rows:
            if row.fileType not in ("html", "js"):
                continue
            path = absolute_file_path(row.filePath)
            try:
                with open(path, "r", encoding="utf-8", newline="") as fh:
                    content = fh.read()
            except FileNotFoundError:
                print(f"  SKIP {row.filePath}: file missing on disk")
                continue

            new_content, applied = _patch_html(content) if row.fileType == "html" else _patch_js(content)
            if not applied:
                continue

            patched += 1
            print(f"  {'[dry-run] would patch' if args.dry_run else 'patching'} {row.filePath}: {', '.join(applied)}")
            if not args.dry_run:
                with open(path, "w", encoding="utf-8", newline="") as fh:
                    fh.write(new_content)

        if args.dry_run:
            print(f"Dry run -- would patch {patched} file(s).")
        else:
            print(f"Patched {patched} file(s).")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
