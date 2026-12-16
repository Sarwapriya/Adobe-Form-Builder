import { useEffect, useState } from "react";
import { Alert, Autocomplete, Chip, FormControlLabel, Stack, Switch, TextField, Typography } from "@mui/material";
import type { FormVariant, TranslationTarget } from "@formbuilder/shared";
import { CALLING_CODES, resolveCountryName, resolveMobileNumberCountries } from "@formbuilder/shared";
import { useFormBuilderStore } from "../../store/formBuilderStore";
import { ConsentDocumentUpload } from "./ConsentDocumentUpload";
import { ConsentVisibilityControls } from "./ConsentVisibilityControls";
import { consentVariants } from "./formBuilderHelpers";
import { localeDir } from "../../utils/localeDir";
import { MISSING_TRANSLATION_HELPER_TEXT, missingTranslationSx } from "../common/missingTranslationSx";
import { PENDING_TRANSLATION_HELPER_TEXT, pendingTranslationFor } from "./pendingTranslationHint";
import { getSubsidiaryPrivacyLinks } from "../../api/subsidiaryPrivacyLinksApi";
import { listSubsidiaries } from "../../api/subsidiariesApi";

export type ProfileFieldKey =
  | "firstName"
  | "lastName"
  | "email"
  | "mobileNumber"
  | "privacyPolicy"
  | "marketingOptin"
  | "termsAndConditions"
  | "submitButton";

const FIELD_LABEL: Record<ProfileFieldKey, string> = {
  firstName: "First Name",
  lastName: "Last Name",
  email: "Email",
  mobileNumber: "Mobile Number",
  privacyPolicy: "Privacy Policy Consent",
  marketingOptin: "Marketing Opt-in",
  termsAndConditions: "Terms and Conditions",
  submitButton: "Submit Button",
};

/** Shown under the Link URL field once it's been set from an uploaded PDF
 * (see ConsentDocumentUpload) — the URL is real (the exact Adobe frontal-
 * server address this file will live at), but uploading only patches the
 * *draft* definition (see upload_consent_document): the generated files
 * (and this field's own value, if you were to Preview/Download right now)
 * only pick it up on the next Publish, and the file itself isn't actually
 * on Adobe's servers until the next Deploy after that — both steps, not
 * just one. */
function ConsentUrlSampleNote() {
  return (
    <Alert severity="info" sx={{ borderRadius: 2 }}>
      This is a sample URL — it only takes effect in the generated form once you click <strong>Publish</strong>, and
      only goes live on Adobe's servers once the campaign is then <strong>Deploy</strong>ed.
    </Alert>
  );
}

/** Config drawer content for a predefined profile field. Mobile Number gets an
 * extra country picker: its options are restricted to the owning subsidiary's
 * own admin-managed country list (Configuration > Subsidiaries — the same
 * `Subsidiary.countries` assignment that drives the subsidiary's logo), e.g.
 * SGE only offers UAE/Qatar/Bahrain/Oman/Kuwait, not the full ~19-country
 * generic list — so an admin/subsidiary user can't accidentally pick a
 * country the form's own subsidiary doesn't actually serve. Falls back to the
 * full generic CALLING_CODES list only when the subsidiary has no countries
 * assigned yet (an empty picker would otherwise be unusable). Driving both
 * the generated form's calling-code dropdown and its runtime validation
 * (see buildDataJs.ts's synthesized "BUILDER" subsidiary table); Privacy Policy
 * has its own shape (consent text + link text + link URL, not a plain label —
 * see PrivacyPolicyMeta in formDefinition.ts); Privacy Policy and Marketing
 * Opt-in both get the shared required/shown-in consent controls (see
 * ConsentVisibilityControls); the rest are label-only, since renderProfileField.ts
 * hardcodes their required-ness/validation pattern. */
export function ProfileFieldEditorPanel({ fieldKey }: { fieldKey: ProfileFieldKey }) {
  const definition = useFormBuilderStore((s) => s.definition);
  const updateDefinition = useFormBuilderStore((s) => s.updateDefinition);
  const formVariants = useFormBuilderStore((s): FormVariant[] => s.config?.variants ?? ["ff", "oc"]);
  const defaultLocale = definition?.meta.defaultLocale ?? "en_GB";
  const activeLocale = useFormBuilderStore((s) => s.activeLocale) || defaultLocale;
  const contributions = useFormBuilderStore((s) => s.contributions);
  const field = fieldKey === "submitButton" ? definition?.fields.submitButton : definition?.fields[fieldKey];

  // Consent-document (PDF) upload gating — admin can upload anytime; a
  // subsidiary user's own ad-hoc form reuses the exact same edit window
  // AdHocActionBar/MyAdHocFormEditorPage already enforce elsewhere (not yet
  // pending review, not yet published), never a new one.
  const formId = useFormBuilderStore((s) => s.formId);
  const builderMode = useFormBuilderStore((s) => s.mode);
  const formStatus = useFormBuilderStore((s) => s.status);
  const formPendingReview = useFormBuilderStore((s) => s.pendingReview);
  const consentUploadDisabled = builderMode === "adhoc" && (formPendingReview || formStatus === "published");

  // Subsidiary-wise Privacy Policy URL lookup (admin-managed, Configuration >
  // Access & Locales — see SubsidiaryPrivacyLinkManager.tsx) — auto-fills the
  // Privacy Policy consent's Link URL below instead of a user typing/guessing
  // the right regional URL. Never overwrites a URL already present, whether
  // set by an earlier auto-fill or typed by hand.
  const subsidiaryName = definition?.meta.subsidiary;
  const [privacyLinks, setPrivacyLinks] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!subsidiaryName) return;
    getSubsidiaryPrivacyLinks(subsidiaryName)
      .then(setPrivacyLinks)
      .catch(() => setPrivacyLinks({}));
  }, [subsidiaryName]);

  // Restricts the Mobile Number "Countries" picker to this form's own
  // subsidiary (see this component's doc comment above).
  const [subsidiaryCountryCodes, setSubsidiaryCountryCodes] = useState<string[]>([]);
  useEffect(() => {
    if (!subsidiaryName) {
      setSubsidiaryCountryCodes([]);
      return;
    }
    listSubsidiaries()
      .then((subs) => {
        const match = subs.find((s) => s.name === subsidiaryName);
        setSubsidiaryCountryCodes(match?.countries.map((c) => c.isoCode) ?? []);
      })
      .catch(() => setSubsidiaryCountryCodes([]));
  }, [subsidiaryName]);

  // Scopes the *next* consent-document upload (see ConsentDocumentUpload) to
  // a subset of the form's locales instead of the document applying to every
  // one of them — e.g. one T&C PDF for en_JO/ar_JO only, leaving the rest
  // untouched so they can get their own document later. Defaults to every
  // locale (the original "one PDF for the whole form" behavior) and resets
  // to that whenever the form's own locale list changes.
  const localeCodes = definition?.locales.map((l) => l.code) ?? [];
  const [uploadLocales, setUploadLocales] = useState<string[]>(localeCodes);
  useEffect(() => {
    setUploadLocales(definition?.locales.map((l) => l.code) ?? []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [definition?.locales.map((l) => l.code).join(",")]);

  useEffect(() => {
    if (fieldKey !== "privacyPolicy" || !definition) return;
    const suggestedUrl = privacyLinks[activeLocale];
    const alreadySet = definition.fields.privacyPolicy?.linkUrlByLocale?.[activeLocale];
    if (!suggestedUrl || alreadySet) return;
    updateDefinition((d) => ({
      ...d,
      fields: {
        ...d.fields,
        privacyPolicy: {
          ...d.fields.privacyPolicy!,
          linkUrlByLocale: { ...d.fields.privacyPolicy!.linkUrlByLocale, [activeLocale]: suggestedUrl },
        },
      },
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fieldKey, activeLocale, privacyLinks]);

  if (!field) return null;

  // Reads only the currently active locale's own text — no fallback to another
  // locale. Falling back (e.g. to defaultLocale) here would make an untranslated
  // field look already-translated while editing a non-default locale, and any
  // edit made against that fallback-displayed text would then get saved under
  // the active locale's own key, appearing to "copy" the default locale's text
  // into the translation instead of leaving it genuinely blank until typed.
  // (The generated form's own runtime rendering still falls back to
  // defaultLocale when a locale has no translation — see buildDataJs.ts's own
  // resolveLocalizedText calls — this only affects what the builder itself
  // displays while editing.)
  const localeText = (map: Record<string, string> | undefined) => map?.[activeLocale] ?? "";
  // Since localeText above already reads only the active locale's own text (no
  // fallback), "missing" is simply "empty" here — no defaultLocale comparison
  // needed, unlike TranslatableField's fallback-aware version of this check.
  const missing = (value: string) => value.trim() === "";
  const pending = (target: TranslationTarget) => pendingTranslationFor(contributions, target, activeLocale);
  const dir = localeDir(activeLocale);

  const localeHint = activeLocale !== defaultLocale && (
    <Typography variant="caption" color="text.secondary">
      Editing text for <strong>{activeLocale}</strong> — other settings below always apply to every locale.
    </Typography>
  );

  if (fieldKey === "submitButton") {
    const submitButton = definition!.fields.submitButton;
    const label = localeText(submitButton.labelByLocale);
    return (
      <Stack spacing={2}>
        <Typography variant="subtitle1" fontWeight={700}>
          {FIELD_LABEL.submitButton}
        </Typography>
        {localeHint}
        <TextField
          label="Label"
          size="small"
          fullWidth
          value={label}
          inputProps={{ dir }}
          sx={missingTranslationSx(missing(label))}
          helperText={missing(label) ? MISSING_TRANSLATION_HELPER_TEXT : undefined}
          onChange={(e) =>
            updateDefinition((d) => ({
              ...d,
              fields: { ...d.fields, submitButton: { ...d.fields.submitButton, labelByLocale: { ...d.fields.submitButton.labelByLocale, [activeLocale]: e.target.value } } },
            }))
          }
        />
      </Stack>
    );
  }

  if (fieldKey === "privacyPolicy") {
    const privacyPolicy = definition!.fields.privacyPolicy!;
    const text = localeText(privacyPolicy.textByLocale);
    const linkUrl = localeText(privacyPolicy.linkUrlByLocale);
    const linkText = localeText(privacyPolicy.linkTextByLocale);
    const pendingText = pending({ kind: "privacyPolicyText" });
    const pendingLinkUrl = pending({ kind: "privacyPolicyLink" });
    const pendingLinkText = pending({ kind: "privacyPolicyLinkText" });

    function toggleVariant(variant: FormVariant, checked: boolean) {
      const current = consentVariants(definition!.fields.privacyPolicy!);
      const next = checked ? [...current, variant] : current.filter((v) => v !== variant);
      updateDefinition((d) => ({ ...d, fields: { ...d.fields, privacyPolicy: { ...d.fields.privacyPolicy!, visibleInVariants: next } } }));
    }

    return (
      <Stack spacing={2}>
        <Typography variant="subtitle1" fontWeight={700}>
          {FIELD_LABEL.privacyPolicy}
        </Typography>
        <Alert severity="info" sx={{ borderRadius: 2 }}>
          Shown as a checkbox in the "before submit" section. One-Click recipients normally already consented via the
          channel that delivered their link, so this defaults to Full Form only — enable One-Click below if this
          campaign needs it there too.
        </Alert>
        {localeHint}
        <TextField
          label="Consent text"
          size="small"
          fullWidth
          multiline
          minRows={2}
          value={text}
          inputProps={{ dir }}
          placeholder={pendingText}
          sx={missingTranslationSx(missing(text))}
          helperText={
            pendingText
              ? PENDING_TRANSLATION_HELPER_TEXT
              : missing(text)
                ? MISSING_TRANSLATION_HELPER_TEXT
                : 'Shown next to the checkbox, e.g. "I agree to the"'
          }
          onChange={(e) =>
            updateDefinition((d) => ({
              ...d,
              fields: {
                ...d.fields,
                privacyPolicy: { ...d.fields.privacyPolicy!, textByLocale: { ...d.fields.privacyPolicy!.textByLocale, [activeLocale]: e.target.value } },
              },
            }))
          }
        />
        <TextField
          label="Link text"
          size="small"
          fullWidth
          value={linkText}
          inputProps={{ dir }}
          placeholder={pendingLinkText}
          sx={missingTranslationSx(missing(linkText))}
          helperText={
            pendingLinkText
              ? PENDING_TRANSLATION_HELPER_TEXT
              : missing(linkText)
                ? MISSING_TRANSLATION_HELPER_TEXT
                : 'The link\'s own clickable text, e.g. "Samsung Privacy Policy" — separate from the consent text above.'
          }
          onChange={(e) =>
            updateDefinition((d) => ({
              ...d,
              fields: {
                ...d.fields,
                privacyPolicy: {
                  ...d.fields.privacyPolicy!,
                  linkTextByLocale: { ...d.fields.privacyPolicy!.linkTextByLocale, [activeLocale]: e.target.value },
                },
              },
            }))
          }
        />
        <TextField
          label="Link URL"
          size="small"
          fullWidth
          value={linkUrl}
          placeholder={pendingLinkUrl}
          helperText={pendingLinkUrl ? PENDING_TRANSLATION_HELPER_TEXT : "The Privacy Policy / Terms page this checkbox links to."}
          onChange={(e) =>
            updateDefinition((d) => ({
              ...d,
              fields: {
                ...d.fields,
                privacyPolicy: {
                  ...d.fields.privacyPolicy!,
                  linkUrlByLocale: { ...d.fields.privacyPolicy!.linkUrlByLocale, [activeLocale]: e.target.value },
                },
              },
            }))
          }
        />
        {formId && (
          <Stack spacing={1}>
            <UploadLocalePicker locales={localeCodes} value={uploadLocales} onChange={setUploadLocales} />
            <ConsentDocumentUpload
              formId={formId}
              mode={builderMode}
              kind="privacyPolicy"
              locales={uploadLocales}
              disabled={consentUploadDisabled}
              onUploaded={(fileName, url) =>
                updateDefinition((d) => ({
                  ...d,
                  fields: {
                    ...d.fields,
                    privacyPolicy: {
                      ...d.fields.privacyPolicy!,
                      uploadedFileName: fileName,
                      linkUrlByLocale: {
                        ...d.fields.privacyPolicy!.linkUrlByLocale,
                        ...Object.fromEntries(uploadLocales.map((code) => [code, url])),
                      },
                    },
                  },
                }))
              }
              onRejected={() =>
                // Reverts just the targeted locales to the subsidiary's own
                // default Privacy Policy link (privacyLinks, fetched above)
                // rather than leaving them blank — Privacy Policy always has
                // a sensible fallback; Terms & Conditions doesn't, so that
                // one clears to blank instead. Locales outside this upload's
                // scope keep whatever they already had.
                updateDefinition((d) => ({
                  ...d,
                  fields: {
                    ...d.fields,
                    privacyPolicy: {
                      ...d.fields.privacyPolicy!,
                      uploadedFileName: undefined,
                      linkUrlByLocale: {
                        ...d.fields.privacyPolicy!.linkUrlByLocale,
                        ...Object.fromEntries(uploadLocales.map((code) => [code, privacyLinks[code] ?? ""])),
                      },
                    },
                  },
                }))
              }
            />
            {privacyPolicy.uploadedFileName && <ConsentUrlSampleNote />}
          </Stack>
        )}
        <ConsentVisibilityControls
          required={privacyPolicy.required !== false}
          visibleInVariants={consentVariants(privacyPolicy)}
          formVariants={formVariants}
          onRequiredChange={(required) =>
            updateDefinition((d) => ({ ...d, fields: { ...d.fields, privacyPolicy: { ...d.fields.privacyPolicy!, required } } }))
          }
          onVariantChange={toggleVariant}
        />
      </Stack>
    );
  }

  if (fieldKey === "termsAndConditions") {
    const termsAndConditions = definition!.fields.termsAndConditions!;
    const text = localeText(termsAndConditions.textByLocale);
    const url = localeText(termsAndConditions.urlByLocale);
    const pendingText = pending({ kind: "termsAndConditionsText" });
    const pendingUrl = pending({ kind: "termsAndConditionsUrl" });

    return (
      <Stack spacing={2}>
        <Typography variant="subtitle1" fontWeight={700}>
          {FIELD_LABEL.termsAndConditions}
        </Typography>
        <Alert severity="info" sx={{ borderRadius: 2 }}>
          An optional informational link shown next to the Submit button — not a checkbox, nothing to gate Submit
          on. You can publish without filling this in; a subsidiary user can also add their own locale's wording
          and link later, from the Translate & Extend page. Leaving Wording/Link URL blank for a locale hides this
          link on that locale's page, even while other locales have it.
        </Alert>
        {localeHint}
        <TextField
          label="Wording"
          size="small"
          fullWidth
          multiline
          minRows={2}
          value={text}
          inputProps={{ dir }}
          placeholder={pendingText}
          sx={missingTranslationSx(missing(text))}
          helperText={
            pendingText ? PENDING_TRANSLATION_HELPER_TEXT : missing(text) ? MISSING_TRANSLATION_HELPER_TEXT : 'e.g. "* Terms and conditions apply."'
          }
          onChange={(e) =>
            updateDefinition((d) => ({
              ...d,
              fields: {
                ...d.fields,
                termsAndConditions: {
                  ...d.fields.termsAndConditions!,
                  textByLocale: { ...d.fields.termsAndConditions!.textByLocale, [activeLocale]: e.target.value },
                },
              },
            }))
          }
        />
        <TextField
          label="Link URL"
          size="small"
          fullWidth
          value={url}
          placeholder={pendingUrl}
          helperText={pendingUrl ? PENDING_TRANSLATION_HELPER_TEXT : "The Terms and Conditions page this link points to."}
          onChange={(e) =>
            updateDefinition((d) => ({
              ...d,
              fields: {
                ...d.fields,
                termsAndConditions: {
                  ...d.fields.termsAndConditions!,
                  urlByLocale: { ...d.fields.termsAndConditions!.urlByLocale, [activeLocale]: e.target.value },
                },
              },
            }))
          }
        />
        {formId && (
          <Stack spacing={1}>
            <UploadLocalePicker locales={localeCodes} value={uploadLocales} onChange={setUploadLocales} />
            <ConsentDocumentUpload
              formId={formId}
              mode={builderMode}
              kind="termsAndConditions"
              locales={uploadLocales}
              disabled={consentUploadDisabled}
              onUploaded={(fileName, uploadedUrl) =>
                updateDefinition((d) => ({
                  ...d,
                  fields: {
                    ...d.fields,
                    termsAndConditions: {
                      ...d.fields.termsAndConditions!,
                      uploadedFileName: fileName,
                      urlByLocale: {
                        ...d.fields.termsAndConditions!.urlByLocale,
                        ...Object.fromEntries(uploadLocales.map((code) => [code, uploadedUrl])),
                      },
                    },
                  },
                }))
              }
              onRejected={() =>
                // Clears just the targeted locales back to blank — set to an
                // explicit "", not deleted. resolveLocalizedText only falls back
                // to the default locale's value when a key is *missing*, so a
                // deleted key would silently resurrect the default locale's T&C
                // link on this locale's page instead of actually hiding it.
                // Locales outside this upload's scope keep whatever they already had.
                updateDefinition((d) => ({
                  ...d,
                  fields: {
                    ...d.fields,
                    termsAndConditions: {
                      ...d.fields.termsAndConditions!,
                      uploadedFileName: undefined,
                      urlByLocale: {
                        ...d.fields.termsAndConditions!.urlByLocale,
                        ...Object.fromEntries(uploadLocales.map((code) => [code, ""])),
                      },
                    },
                  },
                }))
              }
            />
            {termsAndConditions.uploadedFileName && <ConsentUrlSampleNote />}
          </Stack>
        )}
      </Stack>
    );
  }

  if (fieldKey === "marketingOptin") {
    const marketingOptin = definition!.fields.marketingOptin!;
    const label = localeText(marketingOptin.labelByLocale);
    const pendingLabel = pending({ kind: "profileLabel", field: "marketingOptin" });

    function toggleVariant(variant: FormVariant, checked: boolean) {
      const current = consentVariants(definition!.fields.marketingOptin!);
      const next = checked ? [...current, variant] : current.filter((v) => v !== variant);
      updateDefinition((d) => ({ ...d, fields: { ...d.fields, marketingOptin: { ...d.fields.marketingOptin!, visibleInVariants: next } } }));
    }

    return (
      <Stack spacing={2}>
        <Typography variant="subtitle1" fontWeight={700}>
          {FIELD_LABEL.marketingOptin}
        </Typography>
        <Alert severity="info" sx={{ borderRadius: 2 }}>
          Shown as a checkbox in the "before submit" section.
        </Alert>
        {localeHint}
        <TextField
          label="Label"
          size="small"
          fullWidth
          value={label}
          inputProps={{ dir }}
          placeholder={pendingLabel}
          sx={missingTranslationSx(missing(label))}
          helperText={pendingLabel ? PENDING_TRANSLATION_HELPER_TEXT : missing(label) ? MISSING_TRANSLATION_HELPER_TEXT : undefined}
          onChange={(e) =>
            updateDefinition((d) => ({
              ...d,
              fields: { ...d.fields, marketingOptin: { ...d.fields.marketingOptin!, labelByLocale: { ...d.fields.marketingOptin!.labelByLocale, [activeLocale]: e.target.value } } },
            }))
          }
        />
        <ConsentVisibilityControls
          required={!!marketingOptin.required}
          visibleInVariants={consentVariants(marketingOptin)}
          formVariants={formVariants}
          onRequiredChange={(required) =>
            updateDefinition((d) => ({ ...d, fields: { ...d.fields, marketingOptin: { ...d.fields.marketingOptin!, required } } }))
          }
          onVariantChange={toggleVariant}
        />
      </Stack>
    );
  }

  // fieldKey is firstName/lastName/email/mobileNumber past this point, so `field`
  // can only be a LocalizedFieldMeta/MobileNumberFieldMeta — both have
  // labelByLocale. TS can't correlate that with the earlier `fieldKey` checks on
  // their own (different variable), hence the assertion.
  const label = localeText((field as { labelByLocale: Record<string, string> }).labelByLocale);
  const pendingLabel = pending({ kind: "profileLabel", field: fieldKey });

  function patchLabel(value: string) {
    updateDefinition((d) => {
      const current = d.fields[fieldKey] as { labelByLocale?: Record<string, string> } | undefined;
      return {
        ...d,
        fields: { ...d.fields, [fieldKey]: { ...current, labelByLocale: { ...current?.labelByLocale, [activeLocale]: value } } },
      };
    });
  }

  const countryOptions =
    subsidiaryCountryCodes.length > 0 ? subsidiaryCountryCodes : CALLING_CODES.map((c) => c.countryCode);

  return (
    <Stack spacing={2}>
      <Typography variant="subtitle1" fontWeight={700}>
        {FIELD_LABEL[fieldKey]}
      </Typography>
      {localeHint}
      <TextField
        label="Label"
        size="small"
        fullWidth
        value={label}
        inputProps={{ dir }}
        placeholder={pendingLabel}
        sx={missingTranslationSx(missing(label))}
        helperText={pendingLabel ? PENDING_TRANSLATION_HELPER_TEXT : missing(label) ? MISSING_TRANSLATION_HELPER_TEXT : undefined}
        onChange={(e) => patchLabel(e.target.value)}
      />

      {fieldKey === "mobileNumber" && definition?.fields.mobileNumber && (
        <Autocomplete
          multiple
          size="small"
          options={countryOptions}
          getOptionLabel={(code) => resolveCountryName(code, activeLocale, defaultLocale)}
          value={resolveMobileNumberCountries(definition.fields.mobileNumber, activeLocale)}
          onChange={(_e, next) =>
            updateDefinition((d) => {
              const current = d.fields.mobileNumber!;
              if (activeLocale === d.meta.defaultLocale) {
                return { ...d, fields: { ...d.fields, mobileNumber: { ...current, countries: next } } };
              }
              return {
                ...d,
                fields: {
                  ...d.fields,
                  mobileNumber: { ...current, countriesByLocale: { ...current.countriesByLocale, [activeLocale]: next } },
                },
              };
            })
          }
          renderTags={(value, getTagProps) =>
            value.map((code, index) => {
              const { key, ...rest } = getTagProps({ index });
              return <Chip key={key} label={resolveCountryName(code, activeLocale, defaultLocale)} size="small" {...rest} />;
            })
          }
          renderInput={(params) => (
            <TextField
              {...params}
              label="Countries"
              placeholder="Add a country"
              helperText={
                activeLocale === defaultLocale
                  ? subsidiaryCountryCodes.length > 0
                    ? "Shared default for every locale without its own override. Limited to this subsidiary's assigned countries (Configuration > Subsidiaries)."
                    : "Shared default for every locale without its own override. This subsidiary has no countries assigned yet, so every country is selectable."
                  : `Override for ${activeLocale} only — clear it to fall back to the default locale's list.`
              }
            />
          )}
        />
      )}

      {fieldKey === "mobileNumber" && definition?.fields.mobileNumber && (
        <FormControlLabel
          control={
            <Switch
              checked={!!definition.fields.mobileNumber.required}
              onChange={(e) =>
                updateDefinition((d) => ({
                  ...d,
                  fields: { ...d.fields, mobileNumber: { ...d.fields.mobileNumber!, required: e.target.checked } },
                }))
              }
            />
          }
          label="Required (must be filled in before Submit)"
        />
      )}
    </Stack>
  );
}

/** Lets an admin/subsidiary user narrow a Privacy Policy / Terms & Conditions
 * PDF upload (see ConsentDocumentUpload) to a subset of the form's locales
 * instead of it applying to all of them — e.g. uploading one T&C document
 * for en_JO/ar_JO only, leaving ar_IQ/ku_IQ/en_LB for a separate upload
 * later. Shown just above the drag-and-drop box; emptying the selection
 * entirely falls back to "every locale" server-side (see
 * form_builder_service._apply_consent_upload_to_definition), so this never
 * lets the next upload silently target nothing. */
function UploadLocalePicker({
  locales,
  value,
  onChange,
}: {
  locales: string[];
  value: string[];
  onChange: (next: string[]) => void;
}) {
  if (locales.length <= 1) return null;
  return (
    <Autocomplete
      multiple
      size="small"
      options={locales}
      value={value}
      onChange={(_e, next) => onChange(next)}
      renderTags={(selected, getTagProps) =>
        selected.map((code, index) => {
          const { key, ...rest } = getTagProps({ index });
          return <Chip key={key} label={code} size="small" {...rest} />;
        })
      }
      renderInput={(params) => (
        <TextField
          {...params}
          label="Apply uploaded PDF to"
          placeholder="Add a locale"
          helperText="Which of this form's locales the next upload sets the Link URL for — defaults to all of them."
        />
      )}
    />
  );
}
