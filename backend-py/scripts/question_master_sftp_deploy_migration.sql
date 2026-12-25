-- Adds the columns needed to deploy a generated Question Master straight to
-- Adobe's SFTP QuestionMaster ingest folder as a plain CSV (Configuration >
-- Question Master page's new "Deploy" action). See
-- app/models/question_master_version.py, app/services/question_master_service.py
-- and app/services/sftp_service.deploy_question_master_file.
-- Idempotent: safe to run any number of times.
--
-- Run BEFORE starting a backend that includes this feature:
--   python scripts/run_sql_file.py scripts/question_master_sftp_deploy_migration.sql

-- Plain, unencrypted CSV of the same rows as filePath's .xlsx — the file
-- actually pushed over SFTP. NULL on versions generated before this column
-- existed; those can't be deployed until regenerated.
IF COL_LENGTH('fq.QuestionMasterVersions', 'csvFilePath') IS NULL
    ALTER TABLE fq.QuestionMasterVersions ADD csvFilePath NVARCHAR(500) NULL;
GO

IF COL_LENGTH('fq.QuestionMasterVersions', 'lastDeployedAt') IS NULL
    ALTER TABLE fq.QuestionMasterVersions ADD lastDeployedAt DATETIMEOFFSET NULL;
GO

-- Which SFTP environment ("staging"/"production") the most recent deploy of
-- this version actually targeted.
IF COL_LENGTH('fq.QuestionMasterVersions', 'lastDeployEnvironment') IS NULL
    ALTER TABLE fq.QuestionMasterVersions ADD lastDeployEnvironment NVARCHAR(20) NULL;
GO

-- The Question-Master remote SFTP path (per environment) is stored as a
-- plain fq.AdminSettings row (sftpStagingQuestionMasterRemotePath /
-- sftpProductionQuestionMasterRemotePath, see sftp_settings_service.py) —
-- that table already exists and needs no schema change; it's keyed by a
-- free-text setting name, so a never-saved key just falls back to this
-- feature's own default (/incoming/ACC/Operations/QuestionMaster/ToProcess)
-- in code until an admin saves one from Configuration > Deployment.

-- Verify
SELECT 'QuestionMasterVersions.csvFilePath column' AS [check],
       CASE WHEN COL_LENGTH('fq.QuestionMasterVersions', 'csvFilePath') IS NOT NULL THEN 'ok' ELSE 'MISSING' END AS result
UNION ALL
SELECT 'QuestionMasterVersions.lastDeployedAt column',
       CASE WHEN COL_LENGTH('fq.QuestionMasterVersions', 'lastDeployedAt') IS NOT NULL THEN 'ok' ELSE 'MISSING' END
UNION ALL
SELECT 'QuestionMasterVersions.lastDeployEnvironment column',
       CASE WHEN COL_LENGTH('fq.QuestionMasterVersions', 'lastDeployEnvironment') IS NOT NULL THEN 'ok' ELSE 'MISSING' END;
GO
