"""Port of `backend/src/entities/QuestionMasterVersion.ts`."""

from __future__ import annotations

from typing import Literal, Optional

from sqlalchemy import Integer
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, datetimeoffset_now, datetimeoffset_nullable, nvarchar, uuid_col, uuid_pk

QuestionMasterSource = Literal["form_builder", "excel_upload"]


class QuestionMasterVersion(Base):
    __tablename__ = "QuestionMasterVersions"

    id: Mapped[str] = uuid_pk()
    projectCode: Mapped[str] = nvarchar(100)
    version: Mapped[int] = mapped_column(Integer)
    division: Mapped[str] = nvarchar(50)
    filePath: Mapped[str] = nvarchar(500)
    subsidiaryCount: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    # Named totalRows, not rowCount — ROWCOUNT is a reserved T-SQL keyword.
    totalRows: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    generatedByUserId: Mapped[str] = uuid_col()
    generatedAt = datetimeoffset_now()
    source: Mapped[QuestionMasterSource] = nvarchar(20, default="form_builder")
    # Plain, unencrypted CSV of the same rows as `filePath`'s .xlsx — the file
    # actually pushed to Adobe's SFTP QuestionMaster ingest folder (see
    # sftp_service.deploy_question_master_file). NULL on versions generated
    # before this column existed; those can't be deployed until regenerated.
    csvFilePath: Mapped[Optional[str]] = nvarchar(500, nullable=True)
    lastDeployedAt = datetimeoffset_nullable()
    # Which SFTP environment ("staging"/"production") the most recent deploy
    # actually targeted — see sftp_settings_service.SftpEnvironment.
    lastDeployEnvironment: Mapped[Optional[str]] = nvarchar(20, nullable=True)
