"""Port of `backend/src/routes/formBuilder.router.ts`.

Mounted at `/api/v1/admin/forms` (see `app/main.py`), `require_admin` on
every route (both `"admin"` and `"superadmin"`).
"""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile, status
from sqlalchemy.orm import Session

from app.db import get_db
from app.form_pipeline import ValidationResult
from app.models.form import FormOrigin, FormStatus
from app.schemas.form_builder import (
    ApproveAdHocBody,
    CreateFormBody,
    CreateFormWithQuestionsBody,
    DraftUpdateBody,
    PublishBody,
    ReviewNoteBody,
    UpdateGeneratedFileBody,
)
from app.security.deps import require_admin
from app.services import (
    form_builder_service,
    form_contribution_service,
    form_template_service,
    form_update_request_service,
    resource_check_service,
)
from app.services.preview_service import PreviewVariant, build_form_version_preview

router = APIRouter(dependencies=[Depends(require_admin)])

_FORM_STATUS_VALUES = {"draft", "published", "unpublished"}
_FORM_ORIGIN_VALUES = {"admin", "adhoc"}


@router.get("")
def list_forms(
    status_: Optional[str] = Query(default=None, alias="status"),
    subsidiaryId: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None),
    page: Optional[int] = Query(default=None),
    pageSize: Optional[int] = Query(default=None),
    pendingReview: Optional[str] = Query(default=None),
    origin: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
) -> dict:
    pending_review: Optional[bool] = None
    if pendingReview == "true":
        pending_review = True
    elif pendingReview == "false":
        pending_review = False

    return form_builder_service.list_forms(
        db,
        page=page,
        page_size=pageSize,
        status=status_ if status_ in _FORM_STATUS_VALUES else None,  # type: ignore[arg-type]
        subsidiary_id=subsidiaryId,
        search=search,
        pending_review=pending_review,
        origin=origin if origin in _FORM_ORIGIN_VALUES else None,  # type: ignore[arg-type]
    )


@router.post("", status_code=status.HTTP_201_CREATED)
def create_form(body: CreateFormBody, db: Session = Depends(get_db), auth: dict = Depends(require_admin)) -> dict:
    if body.copyFromFormId:
        source = form_builder_service.get_form_detail(db, body.copyFromFormId)
        if source is None:
            raise HTTPException(status_code=404, detail="Form to copy not found")
    if body.copyFromTemplateId:
        # Admin can use any template, so existence is the only check needed
        # here (is_admin=True — this route is require_admin-gated).
        template = form_template_service.get_template_if_visible(
            db, body.copyFromTemplateId, is_admin=True, subsidiary_name=None, user_id=auth["sub"]
        )
        if template is None:
            raise HTTPException(status_code=404, detail="Template not found")
    return form_builder_service.create_form(
        db,
        name=body.name,
        subsidiary_id=body.subsidiaryId,
        project_code=body.projectCode,
        user_id=auth["sub"],
        origin=body.origin,
        copy_from_form_id=body.copyFromFormId,
        copy_from_template_id=body.copyFromTemplateId,
    )


@router.post("/with-questions", status_code=status.HTTP_201_CREATED)
def create_form_with_questions(
    body: CreateFormWithQuestionsBody, db: Session = Depends(get_db), auth: dict = Depends(require_admin)
) -> dict:
    return form_builder_service.create_form(
        db,
        name=body.name,
        subsidiary_id=body.subsidiaryId,
        project_code=body.projectCode,
        user_id=auth["sub"],
        questions=body.questions,
    )


@router.get("/{id}")
def get_form(id: str, db: Session = Depends(get_db)) -> dict:
    detail = form_builder_service.get_form_detail(db, id)
    if detail is None:
        raise HTTPException(status_code=404, detail="form not found")
    return detail


@router.patch("/{id}/draft", status_code=status.HTTP_204_NO_CONTENT)
def update_draft(id: str, body: DraftUpdateBody, db: Session = Depends(get_db)) -> None:
    outcome = form_builder_service.update_draft(db, id, body.definition, body.config)
    if outcome == "not_found":
        raise HTTPException(status_code=404, detail="form not found")


@router.post("/{id}/publish")
def publish_form(id: str, body: PublishBody = PublishBody(), db: Session = Depends(get_db), auth: dict = Depends(require_admin)) -> dict:
    result = form_builder_service.publish_form(db, id, auth["sub"], force=body.force)
    if result["outcome"] == "not_found":
        raise HTTPException(status_code=404, detail="form not found")
    if result["outcome"] == "invalid":
        validation: ValidationResult = result["validation"]
        raise HTTPException(status_code=422, detail={"error": "form is not valid", "validation": validation.model_dump()})
    if result["outcome"] == "structural_conflict":
        raise HTTPException(
            status_code=409,
            detail={
                "error": "Publishing would reset hand-edited code in these files — confirm to continue",
                "affectedFiles": result["affectedFiles"],
            },
        )
    return {"validation": result["validation"]}


@router.post("/{id}/deploy")
def deploy_form(id: str, db: Session = Depends(get_db), auth: dict = Depends(require_admin)) -> dict:
    """The separate, explicit "push to Adobe over SFTP" action — requires the
    form to already be published (see form_builder_service.deploy_form)."""
    result = form_builder_service.deploy_form(db, id, auth["sub"])
    if result["outcome"] == "not_found":
        raise HTTPException(status_code=404, detail="form not found")
    if result["outcome"] == "not_published":
        raise HTTPException(status_code=409, detail="form is not currently published")
    if result["outcome"] == "no_files":
        raise HTTPException(status_code=409, detail="no generated files to deploy")
    return {"deployment": result["deployment"]}


@router.get("/{id}/deployed-links")
def get_deployed_links(id: str, db: Session = Depends(get_db)) -> dict:
    """"Campaign Links" popup data (Configuration page) — every FF/OC HTML
    page actually pushed to Adobe on this form's last successful deploy, as
    a live tracking URL (see form_builder_service.get_deployed_links)."""
    result = form_builder_service.get_deployed_links(db, id)
    if result["outcome"] == "not_found":
        raise HTTPException(status_code=404, detail="form not found")
    if result["outcome"] == "not_deployed":
        raise HTTPException(status_code=409, detail="this campaign has not been deployed yet")
    return {"environment": result["environment"], "links": result["links"]}


@router.post("/{id}/consent-documents")
async def upload_consent_document(
    id: str,
    kind: str = Form(...),
    file: UploadFile = File(...),
    locales: Optional[str] = Form(None),
    db: Session = Depends(get_db),
) -> dict:
    """Admin "upload a PDF for Terms & Conditions / Privacy Policy" action —
    admin can do this anytime the form has a draft (status aside), unlike
    the matching subsidiary_forms.py route, which is also gated by the
    ad-hoc edit window. `locales`, when sent, is a comma-separated list of
    locale codes to scope this upload to (e.g. "en_JO,ar_JO") instead of
    every locale on the form — see form_builder_service.upload_consent_document."""
    if kind not in ("termsAndConditions", "privacyPolicy"):
        raise HTTPException(status_code=400, detail="kind must be termsAndConditions or privacyPolicy")
    locale_list = [c.strip() for c in locales.split(",") if c.strip()] if locales else None
    data = await file.read()
    result = form_builder_service.upload_consent_document(db, id, kind, file.filename or "document.pdf", data, locale_list)  # type: ignore[arg-type]
    if result["outcome"] == "not_found":
        raise HTTPException(status_code=404, detail="form not found")
    if result["outcome"] == "invalid":
        raise HTTPException(status_code=400, detail=result["reason"])
    return {"fileName": result["fileName"], "url": result["url"]}


@router.get("/{id}/files")
def list_generated_files(id: str, db: Session = Depends(get_db)) -> list[dict]:
    """Edit Files window's file list — every file belonging to the form's
    currently-editable version (published if published, generated on first
    access from the draft otherwise), any type."""
    return form_builder_service.list_generated_files(db, id)


@router.get("/{id}/files/{fileId}")
def get_generated_file(id: str, fileId: str, db: Session = Depends(get_db)) -> dict:
    """One file's current on-disk content, for the Edit Files window's
    editor to load."""
    return form_builder_service.get_generated_file_content(db, id, fileId)


@router.put("/{id}/files/{fileId}")
def update_generated_file(
    id: str, fileId: str, body: UpdateGeneratedFileBody, db: Session = Depends(get_db), auth: dict = Depends(require_admin)
) -> dict:
    """Edit Files window's Save — overwrites the file in place; Preview,
    Download and Deploy all pick up the change on their next read, with no
    further wiring (see form_builder_service.update_generated_file_content)."""
    return form_builder_service.update_generated_file_content(db, id, fileId, body.content, auth["sub"])


@router.post("/{id}/files/regenerate")
def regenerate_generated_files(id: str, db: Session = Depends(get_db)) -> list[dict]:
    """"Regenerate from definition" — draft forms only; discards any
    hand-edits and rebuilds the file list fresh from the live definition
    (see form_builder_service.regenerate_draft_generated_files)."""
    return form_builder_service.regenerate_draft_generated_files(db, id)


@router.get("/{id}/resource-checks")
def list_resource_checks(id: str, db: Session = Depends(get_db)) -> dict:
    """The form's recent Adobe frontal-server availability checks (newest
    first, each with per-URL results) — see resource_check_service."""
    settings = resource_check_service.get_resource_check_settings(db)
    return {"enabled": settings.enabled, "checks": resource_check_service.list_checks_for_form(db, id)}


@router.post("/{id}/resource-checks", status_code=status.HTTP_202_ACCEPTED)
def start_resource_check(id: str, db: Session = Depends(get_db), auth: dict = Depends(require_admin)) -> dict:
    """"Check now": checks the published files right away, in the background."""
    check = resource_check_service.start_manual_check(db, id, auth["sub"])
    return resource_check_service.serialize_check(check, [])


@router.post("/{id}/unpublish", status_code=status.HTTP_204_NO_CONTENT)
def unpublish_form(id: str, db: Session = Depends(get_db)) -> None:
    outcome = form_builder_service.unpublish_form(db, id)
    if outcome == "not_found":
        raise HTTPException(status_code=404, detail="form not found")
    if outcome == "not_published":
        raise HTTPException(status_code=409, detail="form is not currently published")


@router.delete("/{id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_form(id: str, db: Session = Depends(get_db)) -> None:
    outcome = form_builder_service.delete_form(db, id)
    if outcome == "not_found":
        raise HTTPException(status_code=404, detail="form not found")


@router.get("/{id}/versions")
def list_form_versions(id: str, db: Session = Depends(get_db)) -> list[dict]:
    return form_builder_service.list_form_versions(db, id)


@router.get("/{id}/preview")
def preview_form(id: str, variant: Optional[str] = Query(default=None), db: Session = Depends(get_db)) -> Response:
    resolved_variant: PreviewVariant = "oc" if variant == "oc" else "ff"
    result = build_form_version_preview(db, id, resolved_variant)
    if result["outcome"] == "not_found":
        raise HTTPException(status_code=404, detail="form not found or not published")
    if result["outcome"] == "no_files":
        raise HTTPException(status_code=409, detail="this form has no generated files")
    return Response(content=result["html"], media_type="text/html")


@router.get("/{id}/download")
def download_form(id: str, db: Session = Depends(get_db)) -> Response:
    result = form_builder_service.build_form_zip(db, id)
    if result["outcome"] == "not_found":
        raise HTTPException(status_code=404, detail="form not found")
    if result["outcome"] in ("unpublished", "no_files"):
        raise HTTPException(status_code=409, detail="this form has no published generated files")
    return Response(
        content=result["buffer"],
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{result["fileName"]}"'},
    )


@router.get("/{id}/contributions")
def list_contributions(id: str, db: Session = Depends(get_db)) -> list[dict]:
    return form_contribution_service.list_contributions_for_form(db, id)


@router.post("/{id}/adhoc/approve", status_code=status.HTTP_204_NO_CONTENT)
def approve_adhoc(id: str, body: ApproveAdHocBody, db: Session = Depends(get_db), auth: dict = Depends(require_admin)) -> None:
    result = form_builder_service.approve_adhoc_form(db, id, body.projectCode, auth["sub"], force=body.force)
    if result["outcome"] == "not_found":
        raise HTTPException(status_code=404, detail="form not found")
    if result["outcome"] == "not_adhoc":
        raise HTTPException(status_code=409, detail="This form was not created via My Forms")
    if result["outcome"] == "not_pending":
        raise HTTPException(status_code=409, detail="This form isn't currently awaiting review")
    if result["outcome"] == "no_project_code":
        raise HTTPException(status_code=400, detail="This form has no project code — choose one to approve it")
    if result["outcome"] == "invalid":
        validation: ValidationResult = result["validation"]
        raise HTTPException(status_code=422, detail={"error": "form is not valid", "validation": validation.model_dump()})
    if result["outcome"] == "structural_conflict":
        raise HTTPException(
            status_code=409,
            detail={
                "error": "Approving would reset hand-edited code in these files — confirm to continue",
                "affectedFiles": result["affectedFiles"],
            },
        )


@router.post("/{id}/adhoc/reject", status_code=status.HTTP_204_NO_CONTENT)
def reject_adhoc(id: str, body: ReviewNoteBody, db: Session = Depends(get_db)) -> None:
    outcome = form_builder_service.reject_adhoc_form(db, id, body.reviewNote)
    if outcome == "not_found":
        raise HTTPException(status_code=404, detail="form not found")
    if outcome == "not_adhoc":
        raise HTTPException(status_code=409, detail="This form was not created via My Forms")
    if outcome == "not_pending":
        raise HTTPException(status_code=409, detail="This form isn't currently awaiting review")


@router.post("/{id}/contributions/{contributionId}/approve", status_code=status.HTTP_204_NO_CONTENT)
def approve_contribution(
    id: str, contributionId: str, body: ReviewNoteBody, db: Session = Depends(get_db), auth: dict = Depends(require_admin)
) -> None:
    result = form_contribution_service.approve_contribution(db, contributionId, auth["sub"], body.reviewNote)
    if result["outcome"] == "not_found":
        raise HTTPException(status_code=404, detail="contribution not found")
    if result["outcome"] == "not_pending":
        raise HTTPException(status_code=409, detail="contribution has already been reviewed")


@router.post("/{id}/contributions/{contributionId}/reject", status_code=status.HTTP_204_NO_CONTENT)
def reject_contribution(
    id: str, contributionId: str, body: ReviewNoteBody, db: Session = Depends(get_db), auth: dict = Depends(require_admin)
) -> None:
    outcome = form_contribution_service.reject_contribution(db, contributionId, auth["sub"], body.reviewNote)
    if outcome == "not_found":
        raise HTTPException(status_code=404, detail="contribution not found")
    if outcome == "not_pending":
        raise HTTPException(status_code=409, detail="contribution has already been reviewed")


@router.get("/{id}/update-requests")
def list_update_requests(id: str, db: Session = Depends(get_db)) -> list[dict]:
    """Every "Request Update" a subsidiary user has made against this form,
    newest first — see form_update_request_service.list_requests_for_form."""
    return form_update_request_service.list_requests_for_form(db, id)


@router.post("/{id}/update-requests/{requestId}/approve", status_code=status.HTTP_204_NO_CONTENT)
def approve_update_request(
    id: str, requestId: str, body: ReviewNoteBody, db: Session = Depends(get_db), auth: dict = Depends(require_admin)
) -> None:
    outcome = form_update_request_service.approve_request(db, requestId, auth["sub"], body.reviewNote)
    if outcome == "not_found":
        raise HTTPException(status_code=404, detail="update request not found")
    if outcome == "not_pending":
        raise HTTPException(status_code=409, detail="update request has already been reviewed")


@router.post("/{id}/update-requests/{requestId}/reject", status_code=status.HTTP_204_NO_CONTENT)
def reject_update_request(
    id: str, requestId: str, body: ReviewNoteBody, db: Session = Depends(get_db), auth: dict = Depends(require_admin)
) -> None:
    outcome = form_update_request_service.reject_request(db, requestId, auth["sub"], body.reviewNote)
    if outcome == "not_found":
        raise HTTPException(status_code=404, detail="update request not found")
    if outcome == "not_pending":
        raise HTTPException(status_code=409, detail="update request has already been reviewed")
