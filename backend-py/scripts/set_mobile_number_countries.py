"""One-off fix to set a builder-authored `fields.mobileNumber` field's country
list and per-locale overrides directly in a form's draft/published
`FormDefinition`, instead of clicking through the builder's Mobile Number
field editor once per locale.

`fields.mobileNumber.countries` is the shared fallback list; `countriesByLocale`
is a per-locale override map (see `MobileNumberFieldMeta`/`resolveMobileNumberCountries`
in formDefinition.ts, and `buildBuilderSubsidiaryTables` in buildDataJs.ts, which is
what actually turns this into the generated form's `country_subsidiary`/
`subsidiary_detail` tables at Publish time -- a Publish, not just this script, is
what makes the change show up in the deployed `data.js`). Every country code here
must be a real ISO-3166 code present in `CALLING_CODES` (calling_codes.py) --
`findCallingCodeEntry` silently drops any code it doesn't recognize when the data
file is generated, which would make that locale's dropdown end up empty rather
than erroring, so this script refuses an unknown code up front instead.

Idempotent: re-running with the same arguments after they're already applied
finds nothing left to change.

  python scripts/set_mobile_number_countries.py --project-code CE1H27 --subsidiary SELV \
    --default-countries '["JO","LB"]' \
    --countries-by-locale '{"en_JO":["JO","LB"],"en_LB":["JO","LB"],"ar_JO":["JO","IQ"],"ar_IQ":["JO","IQ"],"ku_IQ":["IQ"]}' \
    [--dry-run]
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import select

from app.db import get_sessionmaker
from app.form_pipeline.form.calling_codes import find_calling_code_entry
from app.models.form import Form
from app.models.form_version import FormVersion


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--project-code", required=True, help='Form.projectCode to target, e.g. "CE1H27"')
    parser.add_argument("--subsidiary", required=True, help='Form.subsidiaryId to target, e.g. "SELV"')
    parser.add_argument("--default-countries", required=True, help='JSON list, e.g. \'["JO","LB"]\'')
    parser.add_argument(
        "--countries-by-locale", required=True, help='JSON object, e.g. \'{"en_JO":["JO","LB"],"ku_IQ":["IQ"]}\''
    )
    parser.add_argument("--dry-run", action="store_true", help="Report what would change without saving")
    args = parser.parse_args(argv)

    default_countries: list[str] = json.loads(args.default_countries)
    countries_by_locale: dict[str, list[str]] = json.loads(args.countries_by_locale)

    all_codes = set(default_countries) | {c for codes in countries_by_locale.values() for c in codes}
    unknown = sorted(c for c in all_codes if find_calling_code_entry(c) is None)
    if unknown:
        print(f"Unknown country code(s), not in CALLING_CODES: {unknown} -- refusing to proceed.")
        return 1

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
                role = "draft" if version.id == form.currentDraftVersionId else "published"
                mobile_number = definition.get("fields", {}).get("mobileNumber")
                if mobile_number is None:
                    print(f"Form {form.id} ({form.name}) [{role}] version {version.id}: no fields.mobileNumber -- skipping")
                    continue
                before = (mobile_number.get("countries"), mobile_number.get("countriesByLocale"))
                after = (default_countries, countries_by_locale)
                if before == after:
                    print(f"Form {form.id} ({form.name}) [{role}] version {version.id}: nothing to change")
                    continue
                print(
                    f"Form {form.id} ({form.name}) [{role}] version {version.id}: "
                    f"countries {before[0]!r} -> {after[0]!r}, countriesByLocale {before[1]!r} -> {after[1]!r}"
                )
                if not args.dry_run:
                    mobile_number["countries"] = default_countries
                    mobile_number["countriesByLocale"] = countries_by_locale
                    version.definition = json.dumps(definition)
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
