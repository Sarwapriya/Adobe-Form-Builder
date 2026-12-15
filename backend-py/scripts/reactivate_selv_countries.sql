-- Reactivates Jordan/Iraq/Lebanon in the admin-managed country picklist
-- (fq.Countries) and re-ensures their SELV pairings exist. There is
-- currently no admin UI to toggle a country's isActive flag back on (the
-- backend/API support it -- country_service.set_country_active,
-- PATCH /admin/countries/{id} -- but no frontend screen calls it), so a row
-- that ends up isActive=0 can only be fixed by hand like this. The
-- Countries picker on Configuration > Subsidiaries only lists active
-- countries (GET /api/v1/subsidiaries/countries), which is why these three
-- can disappear from it while other countries still show. Idempotent: safe
-- to run any number of times.
--
--   python scripts/run_sql_file.py scripts/reactivate_selv_countries.sql

UPDATE fq.Countries
SET isActive = 1, updatedAt = SYSDATETIMEOFFSET()
WHERE isoCode IN ('JO', 'IQ', 'LB') AND isActive = 0;
GO

-- Re-ensure the SELV pairings exist (only inserts a pairing that doesn't
-- already exist -- same MERGE pattern as the original seed migration).
MERGE fq.SubsidiaryCountries AS target
USING (
    SELECT s.id AS subsidiaryId, c.id AS countryId, v.sortOrder
    FROM (VALUES
        ('SELV', 'JO', 0),
        ('SELV', 'IQ', 1),
        ('SELV', 'LB', 2)
    ) AS v (subsidiaryName, isoCode, sortOrder)
    JOIN fq.Subsidiaries s ON s.name = v.subsidiaryName
    JOIN fq.Countries c ON c.isoCode = v.isoCode
) AS src
ON target.subsidiaryId = src.subsidiaryId AND target.countryId = src.countryId
WHEN NOT MATCHED THEN
    INSERT (subsidiaryId, countryId, sortOrder) VALUES (src.subsidiaryId, src.countryId, src.sortOrder);
GO

-- Verify
SELECT isoCode, countryName, isActive FROM fq.Countries WHERE isoCode IN ('JO', 'IQ', 'LB');
GO
