-- Adds Forms.lastDeployEnvironment, which SFTP environment
-- ("staging"/"production") a form's last successful Deploy actually
-- targeted -- backs the "Campaign Links" popup (Configuration page), which
-- needs to know which resourceTrackingBaseUrl to build links against even
-- if the active environment is switched after the fact. See
-- app/models/form.py and form_builder_service.deploy_form/get_deployed_links.
-- Idempotent: safe to run any number of times.
--
-- Run BEFORE starting a backend that includes this feature:
--   python scripts/run_sql_file.py scripts/form_last_deploy_environment_migration.sql

IF COL_LENGTH('fq.Forms', 'lastDeployEnvironment') IS NULL
    ALTER TABLE fq.Forms ADD lastDeployEnvironment NVARCHAR(20) NULL;
GO

-- Verify
SELECT 'Forms.lastDeployEnvironment column' AS [check],
       CASE WHEN COL_LENGTH('fq.Forms', 'lastDeployEnvironment') IS NOT NULL THEN 'ok' ELSE 'MISSING' END AS result;
GO
