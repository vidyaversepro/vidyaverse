-- Database-level backstop for the platform owner (super_admin) account.
--
-- Production has had this trigger since it was applied by hand; this migration
-- brings it into the history so new and staging databases get it too. It is
-- idempotent (see "Production" below).
--
-- The app's superAdminGuard (src/config/super-admin-guard.ts) checks the same
-- rules in Prisma, but its lookups run outside interactive transactions and it
-- cannot see raw SQL. This trigger sees every write.
--
-- Rules: nobody gets the role by INSERT or UPDATE, the owner keeps it, and the
-- owner row cannot be deleted. Break-glass (seeding a new database, rotating the
-- owner): connect as a database superuser and, in the same transaction,
--   SELECT set_config('app.allow_superadmin_change', 'on', true);
-- The app's own role is not a superuser, so the app cannot open it.
--
-- Production: the function was created by `postgres`, while migrations run as
-- the app role (owner of `users`, not of the function), and only an owner may
-- replace a function. So an existing function owned by someone else is left as
-- it is (production's was checked identical to this one on 2026-11-19); the
-- trigger is recreated either way, which the owner of `users` may do.

DO $migration$
DECLARE
  fn_owner oid;
BEGIN
  SELECT p.proowner INTO fn_owner
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'protect_super_admin' AND p.pronargs = 0;

  IF fn_owner IS NOT NULL
     AND fn_owner <> (SELECT oid FROM pg_roles WHERE rolname = current_user)
     AND NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN
    RAISE NOTICE 'protect_super_admin() exists and belongs to %; left unchanged', pg_get_userbyid(fn_owner);
  ELSE
    EXECUTE $create$
CREATE OR REPLACE FUNCTION public.protect_super_admin()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  owner_role CONSTANT text := 'super_admin';
  role_new text;
  role_old text;
BEGIN
  IF current_setting('is_superuser', true) = 'on'
     AND current_setting('app.allow_superadmin_change', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.global_role::text = owner_role THEN
      RAISE EXCEPTION 'the super-admin (owner) account cannot be deleted';
    END IF;
    RETURN OLD;
  END IF;

  role_new := NEW.global_role::text;
  IF TG_OP = 'UPDATE' THEN role_old := OLD.global_role::text; END IF;

  IF TG_OP = 'INSERT' AND role_new = owner_role THEN
    RAISE EXCEPTION 'the super-admin role cannot be granted to a new account';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF role_new = owner_role AND role_old IS DISTINCT FROM owner_role THEN
      RAISE EXCEPTION 'the super-admin role cannot be granted to another account';
    END IF;
    IF role_old = owner_role AND role_new IS DISTINCT FROM owner_role THEN
      RAISE EXCEPTION 'the super-admin role cannot be removed from the owner account';
    END IF;
  END IF;

  RETURN NEW;
END $function$
    $create$;
  END IF;
END
$migration$;

DROP TRIGGER IF EXISTS trg_protect_super_admin ON public.users;

CREATE TRIGGER trg_protect_super_admin
  BEFORE INSERT OR DELETE OR UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.protect_super_admin();
