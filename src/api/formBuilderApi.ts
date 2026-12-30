import type { BuilderConfig, FormDefinition, Issue, ValidationResult } from "@formbuilder/shared";
import { apiClient, ApiError } from "./apiClient";
import type { ContributionSummary } from "./subsidiaryFormsApi";

export type FormStatus = "draft" | "published" | "unpublished";
export type FormVersionStatus = "draft" | "published" | "archived";
export type FormOrigin = "admin" | "adhoc";

/** The calling standard user's own latest-contribution progress for a form — drives
 * the 4-stage status bar on "My Forms" (Submitted → Reviewed by admin → Approved →
 * Published). See ContributionStatusBar.tsx for how the fields map to bar state. */
export interface ContributionProgress {
  status: "pending" | "approved" | "rejected";
  submittedAt: string;
  reviewedAt: string | null;
  publishedAt: string | null;
}

export interface FormListItem {
  id: string;
  name: string;
  subsidiaryId: string;
  projectCode: string | null;
  status: FormStatus;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
  publishedVersionNumber: number | null;
  /** "admin" (HR Form Initiator) or "adhoc" (a subsidiary user's own My Forms
   * submission) — the `origin` param on listForms() is what splits
   * HrFormInitiatorListPage from AdHocFormInitiatorListPage (the Form Initiator
   * submenu's two pages); also read by formBuilderStore/FormBuilderEditorPage to
   * hide VariantConfigPanel for ad-hoc forms. */
  origin: FormOrigin;
  /** True while an adhoc submission awaits admin review — drives the "Pending
   * review" badge and AdHocReviewPanel. Always false for "admin"-origin forms. */
  pendingReview: boolean;
  submittedForReviewAt: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  /** Only populated by the subsidiary-user "My Forms" listing (`/api/v1/forms`) —
   * null if they've never submitted one. Always undefined from the admin listing. */
  myContributionProgress?: ContributionProgress | null;
  /** Whether this form's own project code is currently locked — same
   * subsidiary-listing-only, undefined-from-admin convention as
   * myContributionProgress above (admins stay exempt from the lock). */
  projectCodeLocked?: boolean;
  /** Whether this form's *currently published* content has actually been
   * deployed to Adobe over SFTP — only set on the subsidiary-accessible
   * detail (`getMyFormDetail`), same undefined-from-admin convention as
   * projectCodeLocked above. Drives MyFormTranslatePage's own lock banner —
   * distinct from `status === "published"` alone (see backend
   * `form_builder_service.is_edit_locked_post_deploy`'s own doc comment).
   * UX only; the server enforces this independently. */
  editLockedPostDeploy?: boolean;
}

export interface FormVersionContent {
  id: string;
  definition: FormDefinition;
  config: BuilderConfig;
}

export interface FormDetail extends FormListItem {
  draft: FormVersionContent | null;
  published: (FormVersionContent & { versionNumber: number }) | null;
}

export interface FormVersionSummary {
  id: string;
  versionNumber: number | null;
  status: FormVersionStatus;
  createdAt: string;
  publishedAt: string | null;
  unpublishedAt: string | null;
}

export interface PagedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

// A type alias (not an interface) — object type aliases get an implicit
// string index signature when every property is string/number/undefined,
// which is what lets buildQuery()'s `Record<string, ...>` parameter accept
// this directly below. An `interface` here would not (see adminApi.ts's own
// AdminListParams for the same convention).
export type ListFormsParams = {
  status?: FormStatus;
  subsidiaryId?: string;
  search?: string;
  page?: number;
  pageSize?: number;
  pendingReview?: boolean;
  origin?: FormOrigin;
};

function buildQuery(params: Record<string, string | number | boolean | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `?${query}` : "";
}

export function listForms(params: ListFormsParams = {}): Promise<PagedResult<FormListItem>> {
  return apiClient.get<PagedResult<FormListItem>>(`/api/v1/admin/forms${buildQuery(params)}`);
}

export interface CreateFormInput {
  name: string;
  subsidiaryId: string;
  projectCode?: string;
  /** "Copy from an existing form" — the id of a form whose current content
   * (draft or published, whichever is more current) is cloned as this new
   * form's starting definition/config. Any existing form is a valid source. */
  copyFromFormId?: string;
  /** "Use Existing Template" — the id of a saved template (templatesApi.ts)
   * whose content is cloned as this new form's starting definition/config
   * instead. Mutually exclusive with copyFromFormId (the backend rejects
   * both being set at once). */
  copyFromTemplateId?: string;
  /** "adhoc" starts a new ad-hoc campaign (Full Form only, listed under Ad-hoc
   * Forms); omitted means an ordinary admin/HR form. */
  origin?: FormOrigin;
}

export function createForm(input: CreateFormInput): Promise<FormListItem> {
  return apiClient.post<FormListItem>("/api/v1/admin/forms", input);
}

export interface QuestionSeed {
  id: string;
  order: number;
  headingByLocale: Record<string, string>;
  subheadingByLocale?: Record<string, string>;
  controlType: "radio" | "checkbox" | "text" | "shortText" | "dropdown";
  required: boolean;
  answers?: Array<{ id: string; order: number; textByLocale: Record<string, string> }>;
}

export function createFormWithQuestions(
  name: string,
  subsidiaryId: string,
  questions: QuestionSeed[],
  projectCode?: string,
): Promise<FormListItem> {
  return apiClient.post<FormListItem>("/api/v1/admin/forms/with-questions", { name, subsidiaryId, questions, projectCode });
}

export function getFormDetail(formId: string): Promise<FormDetail> {
  return apiClient.get<FormDetail>(`/api/v1/admin/forms/${formId}`);
}

export function updateDraft(formId: string, definition: FormDefinition, config: BuilderConfig): Promise<void> {
  return apiClient.patch<void>(`/api/v1/admin/forms/${formId}/draft`, { definition, config });
}

export interface PublishResponse {
  validation: ValidationResult;
}

export class FormInvalidError extends Error {
  readonly validation: ValidationResult;
  constructor(validation: ValidationResult) {
    super("Form is not valid");
    this.name = "FormInvalidError";
    this.validation = validation;
  }
}

/** Thrown on a 409 from publishForm/approveAdHocForm — a question/field was
 * added or removed since the draft's files were last generated, and at least
 * one hand-edited HTML/behavior-JS file would be reset to pick up that
 * structural change. Carries the affected file names so the caller can warn
 * the admin by name before retrying with `{ force: true }`. */
export class StructuralConflictError extends Error {
  readonly affectedFiles: string[];
  constructor(affectedFiles: string[]) {
    super("Publishing would reset hand-edited code in these files");
    this.name = "StructuralConflictError";
    this.affectedFiles = affectedFiles;
  }
}

/** Throws FormInvalidError (carrying the blocking Issue[]) on a 422, and
 * StructuralConflictError (carrying the affected file names) on a 409 —
 * every other failure surfaces as the usual ApiError from apiClient. Pass
 * `{ force: true }` (after the admin confirms) to publish anyway, resetting
 * only the files that are actually structurally stale; every other
 * hand-edited file (and any CSS, always) carries forward untouched — see
 * publish_form's own doc comment. Makes the campaign visible/downloadable
 * for subsidiary users — does NOT push anything to Adobe; see deployForm for
 * that, a separate explicit action. */
export async function publishForm(formId: string, options?: { force?: boolean }): Promise<PublishResponse> {
  try {
    return await apiClient.post<PublishResponse>(`/api/v1/admin/forms/${formId}/publish`, { force: options?.force ?? false });
  } catch (err) {
    if (err instanceof ApiError && err.status === 422) {
      const validation = (err.body as { validation?: ValidationResult } | undefined)?.validation;
      if (validation) throw new FormInvalidError(validation);
    }
    if (err instanceof ApiError && err.status === 409) {
      const affectedFiles = (err.body as { affectedFiles?: string[] } | undefined)?.affectedFiles;
      if (affectedFiles) throw new StructuralConflictError(affectedFiles);
    }
    throw err;
  }
}

export interface DeployResponse {
  /** Best-effort SFTP push to the Adobe Campaign drop folder. A failed
   * deployment doesn't mean the request itself failed; see backend's
   * sftp_service.py. */
  deployment: { ok: boolean; error?: string };
}

/** POST /api/v1/admin/forms/:id/deploy — pushes the CURRENT PUBLISHED
 * version's already-generated files to Adobe over SFTP (no regeneration).
 * Requires the form to already be published (see publishForm); a 409 means
 * it isn't, or there's nothing generated to push. */
export function deployForm(formId: string): Promise<DeployResponse> {
  return apiClient.post<DeployResponse>(`/api/v1/admin/forms/${formId}/deploy`);
}

export interface ConsentDocumentUploadResult {
  fileName: string;
  /** A *sample* URL — only resolves once the next Deploy actually pushes
   * this file to Adobe over SFTP (see deploy_form). */
  url: string;
}

export type ConsentDocumentKind = "termsAndConditions" | "privacyPolicy";

/** POST /api/v1/admin/forms/:id/consent-documents — uploads a PDF backing
 * the form's Terms & Conditions / Privacy Policy Link URL, validated and
 * renamed server-side (see backend's consent_document_service.py). Admin
 * can do this anytime the form has a draft. `locales`, when given, scopes
 * the uploaded URL to just those locale codes (e.g. a SELV-style form
 * wanting one PDF for en_JO/ar_JO and a different one, or none yet, for the
 * rest) instead of every locale on the form. */
export function uploadConsentDocument(
  formId: string,
  kind: ConsentDocumentKind,
  file: File,
  locales?: string[],
): Promise<ConsentDocumentUploadResult> {
  const formData = new FormData();
  formData.append("kind", kind);
  formData.append("file", file);
  if (locales && locales.length > 0) formData.append("locales", locales.join(","));
  return apiClient.postForm<ConsentDocumentUploadResult>(`/api/v1/admin/forms/${formId}/consent-documents`, formData);
}

/** One post-deployment availability check of a published form's files on the
 * Adobe Campaign frontal servers — see backend's resource_check_service.py. */
export type ResourceCheckStatus = "scheduled" | "running" | "passed" | "failed" | "error";

export interface ResourceCheckUrlResult {
  fileName: string;
  host: string;
  url: string;
  statusCode: number | null;
  ok: boolean;
  elapsedMs: number | null;
  error: string | null;
}

export interface ResourceCheck {
  id: string;
  trigger: "scheduled" | "recheck" | "manual";
  status: ResourceCheckStatus;
  /** Which SFTP environment this check's deploy actually targeted — the
   * hosts checked are always that environment's, never a mixed list. */
  environment: "staging" | "production";
  scheduledFor: string | null;
  startedAt: string | null;
  completedAt: string | null;
  fileNames: string[];
  hosts: string[];
  totalUrls: number;
  okUrls: number;
  failedUrls: number;
  errorMessage: string | null;
  notifiedAt: string | null;
  results: ResourceCheckUrlResult[];
}

export interface ResourceChecksResponse {
  enabled: boolean;
  /** Newest first. */
  checks: ResourceCheck[];
}

export function getResourceChecks(formId: string): Promise<ResourceChecksResponse> {
  return apiClient.get<ResourceChecksResponse>(`/api/v1/admin/forms/${formId}/resource-checks`);
}

/** "Check now" — runs in the background; poll getResourceChecks for the result. */
export function startResourceCheck(formId: string): Promise<ResourceCheck> {
  return apiClient.post<ResourceCheck>(`/api/v1/admin/forms/${formId}/resource-checks`);
}

export interface DeployedLinkGroup {
  /** The deployed file name with its _FF.html/_OC.html suffix removed — one row per
   * locale (and project/variant naming), not a translated display label. */
  label: string;
  /** Null only if this variant wasn't enabled/deployed for this locale. */
  ffUrl: string | null;
  ocUrl: string | null;
}

export interface DeployedLinksResponse {
  /** Which SFTP environment the form's last successful Deploy actually targeted —
   * the links below are built from that environment's resourceTrackingBaseUrl, not
   * necessarily whichever environment is active right now. */
  environment: "staging" | "production";
  /** One entry per locale, sorted by file-name prefix. */
  links: DeployedLinkGroup[];
}

/** "Campaign Links" popup (Configuration page) — every FF/OC page actually pushed to
 * Adobe on this form's last successful deploy, as a live tracking URL. 409s if the
 * form has never been deployed. */
export function getDeployedLinks(formId: string): Promise<DeployedLinksResponse> {
  return apiClient.get<DeployedLinksResponse>(`/api/v1/admin/forms/${formId}/deployed-links`);
}

export function unpublishForm(formId: string): Promise<void> {
  return apiClient.post<void>(`/api/v1/admin/forms/${formId}/unpublish`);
}

export function deleteForm(formId: string): Promise<void> {
  return apiClient.delete<void>(`/api/v1/admin/forms/${formId}`);
}

/**
 * Backs the admin "Dashboard" landing page — see backend's dashboardService.ts
 * for the exact status-bucketing rule (Form.status and FormContribution.status
 * are independent lifecycles, so every count/donut segment below is derived
 * via a fixed priority: Pending Review > Approved > Published > Draft).
 */
export interface AdminDashboardCounts {
  total: number;
  draft: number;
  pendingReview: number;
  approved: number;
  published: number;
}

export interface MonthlyActivity {
  /** Short month label, e.g. "Mar" — the 6 most recent calendar months, oldest first. */
  month: string;
  created: number;
  published: number;
}

/** Per-subsidiary counts, split the same way the stat cards are — lets the
 * "Subsidiary Activity" charts re-scope to whichever stat card is currently
 * selected (see AdminOverviewDashboardPage.tsx) while always summing back to
 * that card's own total. */
export interface SubsidiaryBucketBreakdown {
  subsidiaryId: string;
  total: number;
  draft: number;
  pendingReview: number;
  approved: number;
  published: number;
}

export type PendingApprovalType = "adhoc_review" | "contribution";

export interface PendingApprovalItem {
  formId: string;
  formName: string;
  subsidiaryId: string;
  type: PendingApprovalType;
  submittedAt: string;
}

export type RecentActivityKind = "submitted_for_review" | "published" | "contribution_approved" | "contribution_rejected" | "user_created";

export interface RecentActivityItem {
  kind: RecentActivityKind;
  message: string;
  occurredAt: string;
}

export interface AdminDashboardSummary {
  counts: AdminDashboardCounts;
  activityByMonth: MonthlyActivity[];
  /** Admin-authored (HR / "Full Form") campaigns and subsidiary-initiated
   * ad-hoc campaigns are charted separately. */
  subsidiaryBreakdownByOrigin: {
    fullForm: SubsidiaryBucketBreakdown[];
    adhoc: SubsidiaryBucketBreakdown[];
  };
  /** Only the latest few — the rest are behind `*HasMore` / the full-list pages. */
  pendingApprovals: PendingApprovalItem[];
  pendingApprovalsHasMore: boolean;
  recentActivity: RecentActivityItem[];
  recentActivityHasMore: boolean;
}

export function getAdminDashboardSummary(): Promise<AdminDashboardSummary> {
  return apiClient.get<AdminDashboardSummary>("/api/v1/admin/dashboard-summary");
}

/** Every pending approval, newest first — behind the dashboard's "Action Required" Show more. */
export function listAllPendingApprovals(): Promise<PendingApprovalItem[]> {
  return apiClient.get<PendingApprovalItem[]>("/api/v1/admin/dashboard-summary/pending-approvals");
}

/** The full recent-activity feed, newest first — behind the dashboard's "Recent Activity" Show more. */
export function listAllRecentActivity(): Promise<RecentActivityItem[]> {
  return apiClient.get<RecentActivityItem[]>("/api/v1/admin/dashboard-summary/recent-activity");
}

export function listFormVersions(formId: string): Promise<FormVersionSummary[]> {
  return apiClient.get<FormVersionSummary[]>(`/api/v1/admin/forms/${formId}/versions`);
}

export function previewForm(formId: string, variant: "ff" | "oc" = "ff"): Promise<Blob> {
  return apiClient.getBlob(`/api/v1/admin/forms/${formId}/preview?variant=${variant}`);
}

export function downloadFormZip(formId: string): Promise<Blob> {
  return apiClient.getBlob(`/api/v1/admin/forms/${formId}/download`);
}

export type GeneratedFileType = "html" | "js" | "css" | "data-js";

/** One file belonging to a form's *published* version — the Edit Files
 * window's list (see FormFilesEditorPage.tsx). `editedAt`/`editedByUserId`
 * are null until an admin saves a hand-edit here. */
export interface GeneratedFileSummary {
  id: string;
  fileName: string;
  fileType: GeneratedFileType;
  editedAt: string | null;
  editedByUserId: string | null;
}

export interface GeneratedFileContent extends GeneratedFileSummary {
  content: string;
}

/** GET /api/v1/admin/forms/:id/files — every generated file for the
 * published version, any type (html/js/css/data-js). 400 if the form has
 * never been published. */
export function listGeneratedFiles(formId: string): Promise<GeneratedFileSummary[]> {
  return apiClient.get<GeneratedFileSummary[]>(`/api/v1/admin/forms/${formId}/files`);
}

export function getGeneratedFileContent(formId: string, fileId: string): Promise<GeneratedFileContent> {
  return apiClient.get<GeneratedFileContent>(`/api/v1/admin/forms/${formId}/files/${fileId}`);
}

/** Overwrites the file in place. Preview, Download and Deploy all read this
 * same on-disk file already — no further action needed for the change to
 * reach them. */
export function updateGeneratedFileContent(formId: string, fileId: string, content: string): Promise<GeneratedFileContent> {
  return apiClient.put<GeneratedFileContent>(`/api/v1/admin/forms/${formId}/files/${fileId}`, { content });
}

/** "Regenerate from definition" — draft forms only. Discards any hand-edits
 * and rebuilds the file list fresh from the current form definition. */
export function regenerateGeneratedFiles(formId: string): Promise<GeneratedFileSummary[]> {
  return apiClient.post<GeneratedFileSummary[]>(`/api/v1/admin/forms/${formId}/files/regenerate`);
}

// Subsidiary-user contribution review — see subsidiaryFormsApi.ts's own
// ContributionSummary for the submitting side; re-exported here so both sides share
// one shape rather than two independently-drifting copies.
export type { ContributionSummary, ContributionStatus } from "./subsidiaryFormsApi";

export function listFormContributions(formId: string): Promise<ContributionSummary[]> {
  return apiClient.get(`/api/v1/admin/forms/${formId}/contributions`);
}

export function approveContribution(formId: string, contributionId: string, reviewNote?: string): Promise<void> {
  return apiClient.post<void>(`/api/v1/admin/forms/${formId}/contributions/${contributionId}/approve`, { reviewNote });
}

export function rejectContribution(formId: string, contributionId: string, reviewNote?: string): Promise<void> {
  return apiClient.post<void>(`/api/v1/admin/forms/${formId}/contributions/${contributionId}/reject`, { reviewNote });
}

// Update requests — a subsidiary user's "Request Update" action on a form
// that's currently locked for their own editing (see subsidiaryFormsApi.ts's
// own createUpdateRequest/getUpdateRequest for the submitting side). Re-uses
// UpdateRequestSummary from there so both sides share one shape.
export type { UpdateRequestStatus, UpdateRequestSummary } from "./subsidiaryFormsApi";

export function listUpdateRequests(formId: string): Promise<import("./subsidiaryFormsApi").UpdateRequestSummary[]> {
  return apiClient.get(`/api/v1/admin/forms/${formId}/update-requests`);
}

export function approveUpdateRequest(formId: string, requestId: string, reviewNote?: string): Promise<void> {
  return apiClient.post<void>(`/api/v1/admin/forms/${formId}/update-requests/${requestId}/approve`, { reviewNote });
}

export function rejectUpdateRequest(formId: string, requestId: string, reviewNote?: string): Promise<void> {
  return apiClient.post<void>(`/api/v1/admin/forms/${formId}/update-requests/${requestId}/reject`, { reviewNote });
}

/** Admin review queue actions for a subsidiary user's own "ad-hoc" submission
 * (see AdHocReviewPanel.tsx) — distinct from the contribution approve/reject
 * above. Approve is the one point a project code gets attached (never asked of
 * the subsidiary), and reuses the same 422/FormInvalidError and
 * 409/StructuralConflictError shapes publishForm already throws, since it
 * calls the same publish path server-side. */
export async function approveAdHocForm(formId: string, projectCode: string, options?: { force?: boolean }): Promise<void> {
  try {
    await apiClient.post<void>(`/api/v1/admin/forms/${formId}/adhoc/approve`, { projectCode, force: options?.force ?? false });
  } catch (err) {
    if (err instanceof ApiError && err.status === 422) {
      const validation = (err.body as { validation?: ValidationResult } | undefined)?.validation;
      if (validation) throw new FormInvalidError(validation);
    }
    if (err instanceof ApiError && err.status === 409) {
      const affectedFiles = (err.body as { affectedFiles?: string[] } | undefined)?.affectedFiles;
      if (affectedFiles) throw new StructuralConflictError(affectedFiles);
    }
    throw err;
  }
}

export function rejectAdHocForm(formId: string, reviewNote?: string): Promise<void> {
  return apiClient.post<void>(`/api/v1/admin/forms/${formId}/adhoc/reject`, { reviewNote });
}

export type { Issue, ValidationResult };
