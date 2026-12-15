"""Port of packages/shared/src/codegen/generate.ts.

Pure function: `FormDefinition` + `BuilderConfig` in, generated files out. No
filesystem/download side effects live here — this is what a live preview and
the "Generate Form" action both call, so they can never drift.

Output, for a form with L languages and V requested variants (see
file_names.py for the exact naming): one HTML file and one behavior JS file per
language per variant (`<Sub>-<lang>_<projectCode>_<FF|OC>.html`/`.js`), one main
data file shared by every language (`<Sub>_<projectCode>.js`), and one
stylesheet per *distinct language subtag* (`<lang>-<projectCode>.css` --
locales that only differ by country share one file, since their CSS content is
identical) — `2·L·V + 1 + (L or fewer)` files.
"""

from __future__ import annotations

from ..form.definition import FormDefinition
from .build_data_js import build_data_js
from .build_ff_js import build_ff_js
from .build_oc_js import build_oc_js
from .build_style_css import build_style_css
from .file_names import resolve_file_names
from .html.build_ff_html import build_ff_html
from .html.build_oc_html import build_oc_html
from .types import BuilderConfig, GeneratedFile


def generate_solution(form: FormDefinition, config: BuilderConfig) -> list[GeneratedFile]:
    file_names = resolve_file_names(form, config)

    # Apply per-question required overrides from config.
    if config.questionRequired:
        effective_form = form.model_copy(deep=True)
        for q in effective_form.questions:
            override = config.questionRequired.get(q.id)
            if override is not None:
                q.required = override
    else:
        effective_form = form

    files: list[GeneratedFile] = []
    if "ff" in config.variants:
        for language in file_names.languages:
            files.append(build_ff_html(effective_form, config, file_names, language.locale))
            files.append(build_ff_js(file_names, language.locale))
    if "oc" in config.variants:
        for language in file_names.languages:
            files.append(build_oc_html(effective_form, config, file_names, language.locale))
            files.append(build_oc_js(file_names, language.locale))
    files.append(build_data_js(effective_form, config, file_names))
    # Locales sharing a language now share one CSS file (see file_names.py's own
    # doc comment) -- emit each distinct css path once, not once per locale.
    emitted_css: set[str] = set()
    for language in file_names.languages:
        css = build_style_css(file_names, language.locale)
        if css.path in emitted_css:
            continue
        emitted_css.add(css.path)
        files.append(css)

    return files
