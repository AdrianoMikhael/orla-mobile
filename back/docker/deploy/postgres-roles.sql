\getenv migrate_password ORLA_PG_MIGRATE_PASSWORD
\getenv app_password ORLA_PG_APP_PASSWORD
\getenv backup_password ORLA_PG_BACKUP_PASSWORD

BEGIN;
CREATE ROLE orla_migrate LOGIN PASSWORD :'migrate_password';
CREATE ROLE orla_app LOGIN PASSWORD :'app_password';
CREATE ROLE orla_backup LOGIN PASSWORD :'backup_password';
REVOKE ALL ON DATABASE :"db_name" FROM PUBLIC;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db_name" TO orla_migrate, orla_app, orla_backup;
ALTER SCHEMA public OWNER TO orla_migrate;
GRANT USAGE ON SCHEMA public TO orla_app, orla_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE orla_migrate IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO orla_app;
ALTER DEFAULT PRIVILEGES FOR ROLE orla_migrate IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO orla_app;
ALTER DEFAULT PRIVILEGES FOR ROLE orla_migrate IN SCHEMA public
  GRANT SELECT ON TABLES TO orla_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE orla_migrate IN SCHEMA public
  GRANT SELECT ON SEQUENCES TO orla_backup;
COMMIT;
