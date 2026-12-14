-- Removes US (United States) and IN (India) from the admin-managed country
-- picklist (fq.Countries) and any subsidiary assignment of them
-- (fq.SubsidiaryCountries), in case either was ever seeded or added via the
-- admin UI on this database. Neither is part of the original 17-country
-- seed in countries_and_subsidiary_countries_migration.sql, so this is a
-- no-op on a database where they were never added. Idempotent: safe to run
-- any number of times.
--
--   python scripts/run_sql_file.py scripts/remove_us_in_countries.sql

DELETE sc
FROM fq.SubsidiaryCountries sc
JOIN fq.Countries c ON c.id = sc.countryId
WHERE c.isoCode IN ('US', 'IN');
GO

DELETE FROM fq.Countries WHERE isoCode IN ('US', 'IN');
GO
