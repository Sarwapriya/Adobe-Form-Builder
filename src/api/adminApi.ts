import { apiClient } from "./apiClient";
import type { ProjectCode } from "./projectCodesApi";
import type { Subsidiary, SubsidiaryCountry } from "./subsidiariesApi";
import type { SubsidiaryLocale } from "./subsidiaryLocalesApi";

export type { ProjectCode } from "./projectCodesApi";
export type { Subsidiary, SubsidiaryCountry } from "./subsidiariesApi";

export type AdminUserRole = "admin" | "standard" | "superadmin";

export interface CreateUserInput {
  username: string;
  email: string;
  password: string;
  role: AdminUserRole;
  /** Scopes a standard user to one subsidiary — see backend User.subsidiaryId's
   * own doc comment. Optional; meaningless (but harmless) on an admin account. */
  subsidiaryId?: string;
}

export interface CreatedUser {
  id: string;
  username: string;
  email: string;
  role: AdminUserRole;
  subsidiaryId: string | null;
}

export function createUser(input: CreateUserInput): Promise<CreatedUser> {
  return apiClient.post<CreatedUser>("/api/v1/admin/users", input);
}

export interface AdminUserListItem {
  id: string;
  username: string;
  email: string;
  role: AdminUserRole;
  subsidiaryId: string | null;
  isActive: boolean;
  /** Up to two separate addresses for notification purposes, distinct from
   * `email` (the login identity) — see backend User entity's own doc comment. */
  notificationEmail: string | null;
  notificationEmail2: string | null;
  /** Optional display name — see backend User.firstName/lastName's own doc comment. */
  firstName: string | null;
  lastName: string | null;
  createdAt: string;
}

/** GET /api/v1/admin/users — every provisioned account, for the User
 * Management page's list. */
export function listUsers(): Promise<AdminUserListItem[]> {
  return apiClient.get<AdminUserListItem[]>("/api/v1/admin/users");
}

/**
 * Enables or disables an account (blocks new logins immediately — enforced
 * server-side in authService.setUserActive). Same role-based restriction as
 * account creation: a plain admin may only act on standard accounts, only a
 * superadmin may act on an admin/superadmin account — and nobody may disable
 * their own account. Does not touch anything that account has already
 * uploaded/submitted.
 */
export function setUserActive(id: string, isActive: boolean): Promise<CreatedUser & { isActive: boolean }> {
  return apiClient.patch<CreatedUser & { isActive: boolean }>(`/api/v1/admin/users/${id}`, { isActive });
}

/**
 * Permanently deletes an account — only possible when it has no records
 * anywhere in the app's history (created forms, contributions, QA runs,
 * Question Master exports, AI assistant activity, ...); the backend rejects
 * with a 409 otherwise (see admin.router.py's `delete_user`), and the only
 * option for such an account is `setUserActive(id, false)` instead. Same
 * self-account and role-based restriction as `setUserActive`.
 */
export function deleteUser(id: string): Promise<void> {
  return apiClient.delete<void>(`/api/v1/admin/users/${id}`);
}

export interface UpdateUserProfileInput {
  username?: string;
  email?: string;
  role?: AdminUserRole;
  /** `null` clears it (only valid when the resulting role isn't "standard");
   * `undefined` (omit the key) leaves it as-is. */
  subsidiaryId?: string | null;
  /** `null`/blank clears it, `undefined` (omit the key) leaves it as-is. */
  firstName?: string | null;
  lastName?: string | null;
}

/**
 * Updates a user's account details (username/email/role/subsidiary) —
 * superadmin only, any target including themselves. Distinct from
 * setUserActive (isActive only) and setUserNotificationEmail (contact
 * address only) above — enforced server-side in admin.py's PATCH
 * /users/:id/profile.
 */
export function updateUserProfile(id: string, input: UpdateUserProfileInput): Promise<AdminUserListItem> {
  return apiClient.patch<AdminUserListItem>(`/api/v1/admin/users/${id}/profile`, input);
}

/**
 * Updates a user's own up-to-two separate notification-email addresses
 * (`null` or `""` clears a slot; an omitted field leaves it as-is). Any user
 * may update their own; only a superadmin may update someone else's —
 * enforced server-side in admin.py's PATCH
 * /users/:id/notification-email.
 */
export function setUserNotificationEmail(
  id: string,
  notificationEmail: string | null | undefined,
  notificationEmail2: string | null | undefined
): Promise<AdminUserListItem> {
  return apiClient.patch<AdminUserListItem>(`/api/v1/admin/users/${id}/notification-email`, {
    notificationEmail,
    notificationEmail2,
  });
}

/** GET /api/v1/admin/project-codes — every project code, open and closed
 * alike (the admin management list). The upload form's own dropdown uses the
 * open-only projectCodesApi.listOpenProjectCodes instead. */
export function listAllProjectCodes(): Promise<ProjectCode[]> {
  return apiClient.get<ProjectCode[]>("/api/v1/admin/project-codes");
}

/** `startDate`/`endDate`/`cutoffDate` are "YYYY-MM-DD" strings (an
 * <input type="date">'s own value format) or omitted. `startDate`/`endDate`
 * are purely descriptive; `cutoffDate` isn't enforced here either but is
 * meaningful — see backend ProjectCode entity's own doc comment. `category`
 * defaults to "adhoc" server-side when omitted. */
export function createProjectCode(
  code: string,
  startDate?: string,
  endDate?: string,
  cutoffDate?: string,
  category?: "adhoc" | "handRaiser",
): Promise<ProjectCode> {
  return apiClient.post<ProjectCode>("/api/v1/admin/project-codes", { code, startDate, endDate, cutoffDate, category });
}

/** Closing a project code blocks new uploads against it (enforced server-side
 * in uploadService.createUpload) — it does not affect uploads already made
 * under that code. */
export function setProjectCodeOpen(id: string, isOpen: boolean): Promise<ProjectCode> {
  return apiClient.patch<ProjectCode>(`/api/v1/admin/project-codes/${id}`, { isOpen });
}

/** Locking a project code blocks subsidiary (non-admin) uploads and Form Builder
 * contributions against it, and becomes the precondition for generating a Question
 * Master (see `ProjectCode.isLocked`'s own doc comment) — a separate, more permanent
 * freeze from `setProjectCodeOpen` above. Admins stay exempt. */
export function setProjectCodeLocked(id: string, isLocked: boolean): Promise<ProjectCode> {
  return apiClient.patch<ProjectCode>(`/api/v1/admin/project-codes/${id}`, { isLocked });
}

/** Re-categorizes a project code between "adhoc" (open to subsidiary
 * self-service campaigns) and "handRaiser" (reserved for HR Form Initiator/
 * admin-authored campaigns — see `ProjectCode.category`'s own doc comment).
 * Independent of open/closed and locked/unlocked. */
export function setProjectCodeCategory(id: string, category: "adhoc" | "handRaiser"): Promise<ProjectCode> {
  return apiClient.patch<ProjectCode>(`/api/v1/admin/project-codes/${id}`, { category });
}

/** Renames a project code's own text value (server rejects an exact
 * case-insensitive duplicate with a 409). Does not retroactively change
 * anything already uploaded under the old value — see backend
 * projectCodeService.setProjectCodeValue's own doc comment. */
export function setProjectCodeValue(id: string, code: string): Promise<ProjectCode> {
  return apiClient.patch<ProjectCode>(`/api/v1/admin/project-codes/${id}`, { code });
}

/** Updates the campaign dates (and/or the cutoff date) — `null` clears a
 * bound, `undefined` (simply omit the key) leaves it as-is. Independent of
 * setProjectCodeOpen above; the two are never sent in the same request from
 * this UI. */
export function setProjectCodeDateRange(
  id: string,
  startDate: string | null | undefined,
  endDate: string | null | undefined,
  cutoffDate?: string | null,
): Promise<ProjectCode> {
  return apiClient.patch<ProjectCode>(`/api/v1/admin/project-codes/${id}`, { startDate, endDate, cutoffDate });
}

/** GET /api/v1/admin/subsidiaries — every subsidiary, active and inactive
 * alike (the admin management list — needs to see disabled ones too, to
 * re-enable them). The upload/user-creation forms' own dropdowns use the
 * active-only subsidiariesApi.listSubsidiaries instead. */
export function listAllSubsidiaries(): Promise<Subsidiary[]> {
  return apiClient.get<Subsidiary[]>("/api/v1/admin/subsidiaries");
}

export function createSubsidiary(name: string): Promise<Subsidiary> {
  return apiClient.post<Subsidiary>("/api/v1/admin/subsidiaries", { name });
}

/** Disabling a subsidiary blocks *every* project code for it in one step
 * (enforced server-side in uploadService.createUpload), independent of any
 * single (subsidiary, project code) block — the reversible option; see
 * deleteSubsidiary below for the permanent one. Does not affect uploads
 * already made under it. */
export function setSubsidiaryActive(id: string, isActive: boolean): Promise<Subsidiary> {
  return apiClient.patch<Subsidiary>(`/api/v1/admin/subsidiaries/${id}`, { isActive });
}

/** Updates a subsidiary's up-to-two extra notification recipient addresses —
 * `null` (or `""`, normalized server-side) clears a slot, `undefined` (simply
 * omit the key) leaves it as-is. Independent of setSubsidiaryActive above. */
export function setSubsidiaryNotificationEmails(
  id: string,
  notificationEmail1: string | null | undefined,
  notificationEmail2: string | null | undefined,
): Promise<Subsidiary> {
  return apiClient.patch<Subsidiary>(`/api/v1/admin/subsidiaries/${id}`, { notificationEmail1, notificationEmail2 });
}

/** Sets (or clears, with `null`) this subsidiary's Adobe Analytics Report
 * Suite ID — see Subsidiary.reportSuiteId's own doc comment. */
export function setSubsidiaryReportSuiteId(id: string, reportSuiteId: string | null): Promise<Subsidiary> {
  return apiClient.patch<Subsidiary>(`/api/v1/admin/subsidiaries/${id}`, { reportSuiteId });
}

/** Permanently removes a subsidiary (and any subsidiary-project blocks
 * naming it). Uploads/users already scoped to it keep their own
 * (denormalized) subsidiary value regardless — see backend
 * subsidiaryService.deleteSubsidiary. */
export function deleteSubsidiary(id: string): Promise<void> {
  return apiClient.delete(`/api/v1/admin/subsidiaries/${id}`);
}

/** Replaces a subsidiary's full country assignment (order matters — it
 * drives both display order and the generated logo's wedge arrangement).
 * Purely metadata: never touches logoSource/regenerates anything — see
 * regenerateSubsidiaryLogo below for the separate, explicit action that
 * does. */
export function setSubsidiaryCountries(id: string, countryIds: string[]): Promise<Subsidiary> {
  return apiClient.put<Subsidiary>(`/api/v1/admin/subsidiaries/${id}/countries`, { countryIds });
}

/** Explicitly (re)generates a circular flag-composite SVG badge from this
 * subsidiary's current country assignment and switches it to
 * logoSource="generated" going forward — a one-way action for any of the
 * nine originally-supplied "upload" logos, since it replaces the
 * hand-authored PNG with a generated one. */
export function regenerateSubsidiaryLogo(id: string): Promise<Subsidiary> {
  return apiClient.post<Subsidiary>(`/api/v1/admin/subsidiaries/${id}/logo/regenerate`, {});
}

/** GET /api/v1/admin/countries — every country (active and inactive), for
 * the admin country-management surface. Read-only "active countries only"
 * access for any authenticated user (the country multi-select) lives at
 * /api/v1/subsidiaries/countries instead (see countriesApi.ts). */
export function listAllCountries(): Promise<SubsidiaryCountry[]> {
  return apiClient.get<SubsidiaryCountry[]>("/api/v1/admin/countries");
}

export function createCountry(isoCode: string, countryName: string): Promise<SubsidiaryCountry> {
  return apiClient.post<SubsidiaryCountry>("/api/v1/admin/countries", { isoCode, countryName });
}

export function setCountryActive(id: string, isActive: boolean): Promise<SubsidiaryCountry> {
  return apiClient.patch<SubsidiaryCountry>(`/api/v1/admin/countries/${id}`, { isActive });
}

export interface SubsidiaryProjectBlock {
  id: string;
  subsidiaryName: string;
  projectCode: string;
  createdAt: string;
}

/** GET /api/v1/admin/subsidiary-project-blocks — every (subsidiary, project
 * code) pair currently blocked from new uploads — e.g. "F2H26" closed for
 * "SGE" specifically while every other subsidiary can still upload it.
 * Independent of, and layered on top of, a project code's own global
 * open/closed state (see ProjectCodeManager / setProjectCodeOpen above). */
export function listSubsidiaryProjectBlocks(): Promise<SubsidiaryProjectBlock[]> {
  return apiClient.get<SubsidiaryProjectBlock[]>("/api/v1/admin/subsidiary-project-blocks");
}

export function createSubsidiaryProjectBlock(subsidiaryName: string, projectCode: string): Promise<SubsidiaryProjectBlock> {
  return apiClient.post<SubsidiaryProjectBlock>("/api/v1/admin/subsidiary-project-blocks", {
    subsidiaryName,
    projectCode,
  });
}

/** Unblocking (deleting the row) is the only thing that lets that subsidiary
 * upload that project code again (enforced server-side in
 * uploadService.createUpload). */
export function deleteSubsidiaryProjectBlock(id: string): Promise<void> {
  return apiClient.delete(`/api/v1/admin/subsidiary-project-blocks/${id}`);
}

/** GET /api/v1/admin/subsidiary-locales — every subsidiary's master locale list,
 * for the Configuration page's SubsidiaryLocaleManager. Read-only "which locales
 * can this subsidiary's users pick" access for any authenticated user lives at
 * /api/v1/subsidiary-locales instead (see subsidiaryLocalesApi.ts). */
export function listAllSubsidiaryLocales(): Promise<SubsidiaryLocale[]> {
  return apiClient.get<SubsidiaryLocale[]>("/api/v1/admin/subsidiary-locales");
}

export interface CreateSubsidiaryLocaleInput {
  subsidiaryName: string;
  code: string;
  langSubtag: string;
  isRtl: boolean;
  label: string;
  isFallback: boolean;
}

export function addSubsidiaryLocale(input: CreateSubsidiaryLocaleInput): Promise<SubsidiaryLocale> {
  return apiClient.post<SubsidiaryLocale>("/api/v1/admin/subsidiary-locales", input);
}

export function deleteSubsidiaryLocale(id: string): Promise<void> {
  return apiClient.delete(`/api/v1/admin/subsidiary-locales/${id}`);
}

/** Admin management of the subsidiary+locale -> Privacy Policy URL reference
 * table (Configuration > Access & Locales) — read-only lookup for any
 * authenticated user lives at /api/v1/subsidiary-privacy-links instead (see
 * subsidiaryPrivacyLinksApi.ts). Row presence is the whole record — no soft
 * delete, same as a subsidiary-project-code block. */
export interface SubsidiaryPrivacyLink {
  id: string;
  subsidiaryName: string;
  localeCode: string;
  url: string;
  createdAt: string;
}

export function listAllSubsidiaryPrivacyLinks(): Promise<SubsidiaryPrivacyLink[]> {
  return apiClient.get<SubsidiaryPrivacyLink[]>("/api/v1/admin/subsidiary-privacy-links");
}

export function upsertSubsidiaryPrivacyLink(subsidiaryName: string, localeCode: string, url: string): Promise<SubsidiaryPrivacyLink> {
  return apiClient.post<SubsidiaryPrivacyLink>("/api/v1/admin/subsidiary-privacy-links", { subsidiaryName, localeCode, url });
}

export function deleteSubsidiaryPrivacyLink(id: string): Promise<void> {
  return apiClient.delete(`/api/v1/admin/subsidiary-privacy-links/${id}`);
}

/** Admin management of the subsidiary -> Google reCAPTCHA site key reference
 * table (Configuration > Access & Locales) — read-only lookup for any
 * authenticated user lives at /api/v1/subsidiary-recaptcha-configs instead
 * (see subsidiaryRecaptchaConfigsApi.ts). One key per subsidiary (not per
 * locale — reCAPTCHA site keys are domain-scoped, not language-scoped).
 * Row presence is the whole record — no soft delete, same as the
 * privacy-link table above. */
export interface SubsidiaryRecaptchaConfig {
  id: string;
  subsidiaryName: string;
  siteKey: string;
  createdAt: string;
}

export function listAllSubsidiaryRecaptchaConfigs(): Promise<SubsidiaryRecaptchaConfig[]> {
  return apiClient.get<SubsidiaryRecaptchaConfig[]>("/api/v1/admin/subsidiary-recaptcha-configs");
}

export function upsertSubsidiaryRecaptchaConfig(subsidiaryName: string, siteKey: string): Promise<SubsidiaryRecaptchaConfig> {
  return apiClient.post<SubsidiaryRecaptchaConfig>("/api/v1/admin/subsidiary-recaptcha-configs", { subsidiaryName, siteKey });
}

export function deleteSubsidiaryRecaptchaConfig(id: string): Promise<void> {
  return apiClient.delete(`/api/v1/admin/subsidiary-recaptcha-configs/${id}`);
}

/** Admin management of the locale -> default "page error" copy reference
 * table (Configuration > Access & Locales) — automatically written into
 * every published form's master data JS file (`page_error[locale].hrErr`)
 * for each locale that form has, instead of being hand-edited in after every
 * publish. Purely locale-keyed (not per-subsidiary) — see backend
 * form_builder_service._resolve_page_error_updates. Row presence is the
 * whole record — no soft delete, same as the privacy-link table above. */
export interface PageErrorLocaleDefault {
  id: string;
  localeCode: string;
  heading: string;
  subHeading: string;
  subHeadingUrl: string;
  subHeadingUrlText: string;
  createdAt: string;
}

export function listPageErrorDefaults(): Promise<PageErrorLocaleDefault[]> {
  return apiClient.get<PageErrorLocaleDefault[]>("/api/v1/admin/page-error-defaults");
}

export function upsertPageErrorDefault(
  localeCode: string,
  heading: string,
  subHeading: string,
  subHeadingUrl: string,
  subHeadingUrlText: string,
): Promise<PageErrorLocaleDefault> {
  return apiClient.post<PageErrorLocaleDefault>("/api/v1/admin/page-error-defaults", {
    localeCode,
    heading,
    subHeading,
    subHeadingUrl,
    subHeadingUrlText,
  });
}

export function deletePageErrorDefault(id: string): Promise<void> {
  return apiClient.delete(`/api/v1/admin/page-error-defaults/${id}`);
}

/** DB-stored SMTP connection settings for outgoing notification email (see
 * backend's smtpSettingsService.ts) — `hasPassword` reflects whether one is
 * currently saved; the real password is never sent to the browser. */
export interface SmtpSettings {
  host: string;
  port: number;
  secure: boolean;
  user: string | null;
  from: string | null;
  hasPassword: boolean;
}

export interface SaveSmtpSettingsInput {
  host: string;
  port: number;
  secure: boolean;
  user: string | null;
  /** Omit or leave blank to keep whatever password is already saved. */
  password?: string;
  from: string | null;
}

export function getSmtpSettings(): Promise<SmtpSettings> {
  return apiClient.get<SmtpSettings>("/api/v1/admin/smtp-settings");
}

export function saveSmtpSettings(input: SaveSmtpSettingsInput): Promise<SmtpSettings> {
  return apiClient.patch<SmtpSettings>("/api/v1/admin/smtp-settings", input);
}

export function sendSmtpTestEmail(): Promise<{ ok: true; sentTo: string }> {
  return apiClient.post<{ ok: true; sentTo: string }>("/api/v1/admin/smtp-settings/test");
}

/** DB-stored connection settings for the FabriX OpenAPI chat endpoint
 * (POST /openapi/chat/v1/messages — see backend's fabrixSettingsService.ts,
 * mirroring smtpSettingsService.ts's own shape). `hasClientHeader`/
 * `hasOpenApiToken` reflect whether each secret is currently saved; the real
 * values are never sent to the browser. Which model(s) are actually used
 * lives in the separate FabrixModel catalog below (Configuration > AI
 * Assistant > Models), not here — `enabledModelCount` just reflects it. */
export interface FabrixSettings {
  baseUrl: string;
  enabled: boolean;
  /** Optional `x-generative-ai-user-email` header value — not a secret. */
  userEmail: string;
  /** Whether the required x-fabrix-client / x-openapi-token auth headers are
   * currently set. Neither value is ever sent to the browser. */
  hasClientHeader: boolean;
  hasOpenApiToken: boolean;
  /** How many models are currently enabled in the FabrixModel catalog. Zero
   * means the assistant is unusable even if everything else here is set. */
  enabledModelCount: number;
}

export interface SaveFabrixSettingsInput {
  baseUrl: string;
  enabled: boolean;
  userEmail?: string;
  /** Omit or leave blank to keep whatever value is already saved, for each
   * of these two secrets. */
  clientHeader?: string;
  openApiToken?: string;
}

export function getFabrixSettings(): Promise<FabrixSettings> {
  return apiClient.get<FabrixSettings>("/api/v1/admin/fabrix-settings");
}

export function saveFabrixSettings(input: SaveFabrixSettingsInput): Promise<FabrixSettings> {
  return apiClient.patch<FabrixSettings>("/api/v1/admin/fabrix-settings", input);
}

export function sendFabrixTestMessage(): Promise<{ ok: boolean; error?: string }> {
  return apiClient.post<{ ok: boolean; error?: string }>("/api/v1/admin/fabrix-settings/test");
}

/** One selectable FabriX LLM — see backend's FabrixModel entity. Every
 * enabled row (sortOrder ascending) is sent together as the chat request's
 * modelIds array, so FabriX can route around/fall back past one that's
 * unavailable or token/rate-limited. */
export interface FabrixModel {
  id: string;
  name: string;
  modelId: string;
  isEnabled: boolean;
  sortOrder: number;
  createdAt: string;
}

export function listFabrixModels(): Promise<FabrixModel[]> {
  return apiClient.get<FabrixModel[]>("/api/v1/admin/fabrix-models");
}

export function createFabrixModel(name: string, modelId: string): Promise<FabrixModel> {
  return apiClient.post<FabrixModel>("/api/v1/admin/fabrix-models", { name, modelId });
}

export function updateFabrixModel(
  id: string,
  input: { name?: string; modelId?: string; isEnabled?: boolean },
): Promise<FabrixModel> {
  return apiClient.patch<FabrixModel>(`/api/v1/admin/fabrix-models/${id}`, input);
}

export function moveFabrixModel(id: string, direction: "up" | "down"): Promise<FabrixModel> {
  return apiClient.post<FabrixModel>(`/api/v1/admin/fabrix-models/${id}/move`, { direction });
}

/** One admin-added "other" AI provider — any OpenAI-compatible chat
 * completions endpoint (see backend's ai_providers_service.py), tried in
 * `sortOrder` after FabriX whenever FabriX is disabled or unreachable (see
 * backend's aiProviderService.py). The API key is write-only: the browser only
 * ever learns whether one is set. Providers are never deleted, only disabled. */
export interface AiProvider {
  id: string;
  /** The admin's own label, e.g. "Groq" or "OpenAI - team key". */
  name: string;
  /** Up to (not including) `/chat/completions`, e.g. https://api.groq.com/openai/v1 */
  baseUrl: string;
  model: string;
  isEnabled: boolean;
  hasApiKey: boolean;
  sortOrder: number;
  createdAt: string;
}

export interface CreateAiProviderInput {
  name: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  isEnabled?: boolean;
}

export interface UpdateAiProviderInput {
  name?: string;
  baseUrl?: string;
  model?: string;
  isEnabled?: boolean;
  /** Omit or leave blank to keep whatever key is already saved. */
  apiKey?: string;
}

export function listAiProviders(): Promise<AiProvider[]> {
  return apiClient.get<AiProvider[]>("/api/v1/admin/ai-providers");
}

export function createAiProvider(input: CreateAiProviderInput): Promise<AiProvider> {
  return apiClient.post<AiProvider>("/api/v1/admin/ai-providers", input);
}

export function updateAiProvider(id: string, input: UpdateAiProviderInput): Promise<AiProvider> {
  return apiClient.patch<AiProvider>(`/api/v1/admin/ai-providers/${id}`, input);
}

export function sendAiProviderTestMessage(id: string): Promise<{ ok: boolean; error?: string }> {
  return apiClient.post<{ ok: boolean; error?: string }>(`/api/v1/admin/ai-providers/${id}/test`);
}

/** DB-stored SFTP deployment config (Configuration > Deployment) — see
 * backend's sftpSettingsService.ts. Staging and production are both always
 * present; `activeEnvironment` is whichever one Publish/Deploy actually
 * pushes generated files to. `privateKeyPath` is stored in the database and is
 * a path as seen by the backend process (inside the container under Docker),
 * not the key's contents; `privateKeyFound` is the backend's live check that a
 * file really exists there. */
export type SftpEnvironment = "staging" | "production";

export interface SftpTargetConfig {
  host: string;
  port: number;
  username: string;
  privateKeyPath: string;
  remotePath: string;
  /** Adobe Campaign ingest endpoint baked into the published form's master
   * data JS file (`param.apiEndpoint`) at publish time for this environment —
   * see backend form_builder_service._resolve_analytics_param_updates. */
  apiEndpoint: string;
  /** Adobe Campaign frontal-server base URL an uploaded Terms & Conditions /
   * Privacy Policy PDF resolves under for this environment (see
   * ConsentDocumentUpload.tsx / backend consent_document_service.py) —
   * resolved at upload time against whichever environment is active, same
   * tradeoff apiEndpoint above already accepts. */
  resourceTrackingBaseUrl: string;
  /** Remote SFTP folder a generated Question Master CSV deploys to for this
   * environment — same host/credentials as `remotePath` above, but a
   * separate, independently-editable ingest folder (see
   * QuestionMasterPage.tsx / backend sftp_service.deploy_question_master_file). */
  questionMasterRemotePath: string;
}

export interface SftpTargetView extends SftpTargetConfig {
  privateKeyFound: boolean;
}

export interface SftpDeploymentSettings {
  activeEnvironment: SftpEnvironment;
  staging: SftpTargetView;
  production: SftpTargetView;
}

export function getDeploymentSettings(): Promise<SftpDeploymentSettings> {
  return apiClient.get<SftpDeploymentSettings>("/api/v1/admin/deployment-settings");
}

export function saveDeploymentTarget(environment: SftpEnvironment, input: SftpTargetConfig): Promise<SftpDeploymentSettings> {
  return apiClient.patch<SftpDeploymentSettings>(`/api/v1/admin/deployment-settings/${environment}`, input);
}

export function setActiveDeploymentEnvironment(environment: SftpEnvironment): Promise<SftpDeploymentSettings> {
  return apiClient.post<SftpDeploymentSettings>("/api/v1/admin/deployment-settings/active", { environment });
}

/** Fetches one file straight off the currently active SFTP deployment target
 * (staging/production) by its full remote path — the "SFTP Browser" page's
 * one action. Lets an admin confirm exactly what's deployed on Adobe's
 * server without a separate SSH/SFTP client. Read-only. */
export function downloadSftpFile(remotePath: string): Promise<Blob> {
  return apiClient.getBlob(`/api/v1/admin/deployment-settings/sftp-download?path=${encodeURIComponent(remotePath)}`);
}

/** Post-deployment availability check settings (Configuration > Deployment) —
 * see backend's resource_check_service.py. `staging`/`production` are each an
 * independent list of Adobe Campaign server names (`<host>.campaign.adobe.com`)
 * or full host names — a check always runs against the SAME environment the
 * deploy it follows actually targeted (see SftpEnvironment above), never a
 * mixed or hardcoded list. */
export interface ResourceCheckSettings {
  enabled: boolean;
  staging: string[];
  production: string[];
  /** First check: minutes after the SFTP deploy (default 20). */
  delayMinutes: number;
  /** Re-check: minutes after a failed first check completed (default 5). */
  recheckDelayMinutes: number;
  defaultStagingHosts: string[];
  defaultProductionHosts: string[];
}

export function getResourceCheckSettings(): Promise<ResourceCheckSettings> {
  return apiClient.get<ResourceCheckSettings>("/api/v1/admin/resource-check-settings");
}

export function saveResourceCheckSettings(
  input: Omit<ResourceCheckSettings, "defaultStagingHosts" | "defaultProductionHosts">,
): Promise<ResourceCheckSettings> {
  return apiClient.patch<ResourceCheckSettings>("/api/v1/admin/resource-check-settings", input);
}
