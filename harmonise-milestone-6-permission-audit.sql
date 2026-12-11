-- Fail before inspecting privileges on an unintended target.
DO $guard$
BEGIN
  IF current_user <> 'neondb_owner'
     OR session_user <> 'neondb_owner'
     OR current_database() <> 'neondb'
     OR current_setting('neon.project_id', true)
          IS DISTINCT FROM 'snowy-frog-04228173'
     OR current_setting('neon.branch_id', true)
          IS DISTINCT FROM 'br-shy-flower-bjkkupp1'
  THEN
    RAISE EXCEPTION
      'Audit refused: wrong or unverifiable test target or owner role';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname = 'harmonise_test_runtime'
  ) THEN
    RAISE EXCEPTION 'Audit refused: runtime role not found';
  END IF;
END;
$guard$;

-- Server version.
SELECT current_setting('server_version') AS server_version,
       current_setting('server_version_num')::integer AS server_version_num;

-- Runtime attributes and database/schema access.
SELECT r.rolname, r.rolsuper, r.rolcreatedb, r.rolcreaterole,
       r.rolreplication, r.rolbypassrls, r.rolinherit, r.rolcanlogin,
       pg_catalog.has_database_privilege(r.oid, current_database(), 'CONNECT')
         AS database_connect,
       pg_catalog.has_schema_privilege(r.oid, 'public', 'USAGE')
         AS public_schema_usage,
       pg_catalog.has_schema_privilege(r.oid, 'public', 'CREATE')
         AS public_schema_create
FROM pg_catalog.pg_roles r
WHERE r.rolname = 'harmonise_test_runtime';

-- Reachable roles: MEMBER is membership, USAGE is immediately inherited.
SELECT r.rolname AS reachable_role,
       pg_catalog.pg_has_role(t.oid, r.oid, 'MEMBER') AS member,
       pg_catalog.pg_has_role(t.oid, r.oid, 'USAGE') AS inherited,
       CASE
         WHEN current_setting('server_version_num')::integer >= 160000
           THEN pg_catalog.pg_has_role(t.oid, r.oid, 'SET')
         ELSE pg_catalog.pg_has_role(t.oid, r.oid, 'MEMBER')
       END AS can_set_role
FROM pg_catalog.pg_roles t
CROSS JOIN pg_catalog.pg_roles r
WHERE t.rolname = 'harmonise_test_runtime'
  AND (r.oid = t.oid OR pg_catalog.pg_has_role(t.oid, r.oid, 'MEMBER'))
ORDER BY r.rolname;

-- Membership edges, including non-inheriting edges and grantors.
SELECT member_role.rolname AS member,
       parent_role.rolname AS granted_role,
       grantor.rolname AS grantor,
       m.admin_option,
       member_role.rolinherit AS member_role_inherit,
       (to_jsonb(m)->>'inherit_option')::boolean AS inherit_option,
       (to_jsonb(m)->>'set_option')::boolean AS set_option
FROM pg_catalog.pg_auth_members m
JOIN pg_catalog.pg_roles member_role ON member_role.oid = m.member
JOIN pg_catalog.pg_roles parent_role ON parent_role.oid = m.roleid
JOIN pg_catalog.pg_roles grantor ON grantor.oid = m.grantor
CROSS JOIN pg_catalog.pg_roles t
WHERE t.rolname = 'harmonise_test_runtime'
  AND (m.member = t.oid OR pg_catalog.pg_has_role(t.oid, m.member, 'MEMBER'))
ORDER BY member_role.rolname, parent_role.rolname;

-- Owned objects in this database and shared catalogs, not other databases.
SELECT d.dbid, d.classid::regclass AS catalog,
       pg_catalog.pg_describe_object(d.classid, d.objid, d.objsubid) AS object
FROM pg_catalog.pg_shdepend d
JOIN pg_catalog.pg_roles r ON r.oid = d.refobjid
WHERE d.refclassid = 'pg_catalog.pg_authid'::regclass
  AND d.deptype = 'o'
  AND r.rolname = 'harmonise_test_runtime'
  AND d.dbid IN (
    0, (SELECT oid FROM pg_catalog.pg_database WHERE datname = current_database())
  )
ORDER BY d.classid::regclass::text, object;

-- Effective relation privileges. Missing objects are explicitly reported.
WITH expected(name) AS (
  VALUES ('user_accounts'), ('profiles'), ('band_profiles'),
         ('promoter_profiles'), ('venue_profiles'), ('events'),
         ('performance_slots'), ('gig_applications'), ('confirmed_bookings'),
         ('venue_availability'), ('venue_booking_requests'),
         ('accepted_event_venues'), ('ticket_reservations'),
         ('ticket_availability')
)
SELECT e.name, c.relkind, owner.rolname AS owner,
       CASE WHEN c.oid IS NULL THEN 'MISSING' ELSE 'PRESENT' END AS status,
       CASE WHEN c.oid IS NOT NULL THEN
         pg_catalog.has_table_privilege(t.oid, c.oid, 'SELECT') END AS select_priv,
       CASE WHEN c.oid IS NOT NULL THEN
         pg_catalog.has_table_privilege(t.oid, c.oid, 'INSERT') END AS insert_priv,
       CASE WHEN c.oid IS NOT NULL THEN
         pg_catalog.has_table_privilege(t.oid, c.oid, 'UPDATE') END AS update_priv,
       CASE WHEN c.oid IS NOT NULL THEN
         pg_catalog.has_table_privilege(t.oid, c.oid, 'DELETE') END AS delete_priv,
       CASE WHEN c.oid IS NOT NULL THEN
         pg_catalog.has_table_privilege(t.oid, c.oid, 'TRUNCATE') END AS truncate_priv,
       CASE WHEN c.oid IS NOT NULL THEN
         pg_catalog.has_table_privilege(t.oid, c.oid, 'REFERENCES') END AS references_priv,
       CASE WHEN c.oid IS NOT NULL THEN
         pg_catalog.has_table_privilege(t.oid, c.oid, 'TRIGGER') END AS trigger_priv
FROM expected e
CROSS JOIN pg_catalog.pg_roles t
LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = 'public'
LEFT JOIN pg_catalog.pg_class c ON c.relnamespace = n.oid AND c.relname = e.name
LEFT JOIN pg_catalog.pg_roles owner ON owner.oid = c.relowner
WHERE t.rolname = 'harmonise_test_runtime'
ORDER BY e.name;

-- Effective per-column access includes applicable table-level grants.
SELECT c.relname AS relation, a.attnum, a.attname AS column_name,
       pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
       pg_catalog.has_column_privilege(t.oid, c.oid, a.attnum, 'SELECT') AS select_priv,
       pg_catalog.has_column_privilege(t.oid, c.oid, a.attnum, 'INSERT') AS insert_priv,
       pg_catalog.has_column_privilege(t.oid, c.oid, a.attnum, 'UPDATE') AS update_priv,
       pg_catalog.has_column_privilege(t.oid, c.oid, a.attnum, 'REFERENCES') AS references_priv
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
CROSS JOIN pg_catalog.pg_roles t
WHERE n.nspname = 'public'
  AND c.relname IN (
    'user_accounts', 'profiles', 'band_profiles', 'promoter_profiles',
    'venue_profiles', 'events', 'performance_slots', 'gig_applications',
    'confirmed_bookings', 'venue_availability', 'venue_booking_requests',
    'accepted_event_venues', 'ticket_reservations', 'ticket_availability'
  )
  AND a.attnum > 0 AND NOT a.attisdropped
  AND t.rolname = 'harmonise_test_runtime'
ORDER BY c.relname, a.attnum;

-- Cancellation columns may legitimately be absent before migration.
WITH expected(relation, column_name) AS (
  VALUES ('events', 'cancelled_at'),
         ('events', 'status_before_cancellation'),
         ('gig_applications', 'status_before_cancellation'),
         ('confirmed_bookings', 'status'),
         ('confirmed_bookings', 'cancelled_venue_id'),
         ('venue_booking_requests', 'status_before_cancellation')
)
SELECT e.relation, e.column_name,
       CASE WHEN a.attnum IS NULL THEN 'MISSING' ELSE 'PRESENT' END AS status
FROM expected e
LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = 'public'
LEFT JOIN pg_catalog.pg_class c ON c.relnamespace = n.oid AND c.relname = e.relation
LEFT JOIN pg_catalog.pg_attribute a
  ON a.attrelid = c.oid AND a.attname = e.column_name
 AND a.attnum > 0 AND NOT a.attisdropped
ORDER BY e.relation, e.column_name;

-- All non-system sequences, so unexpected sequence dependencies are visible.
SELECT n.nspname AS schema_name, c.relname AS sequence_name,
       owner.rolname AS owner,
       pg_catalog.has_sequence_privilege(t.oid, c.oid, 'USAGE') AS usage_priv,
       pg_catalog.has_sequence_privilege(t.oid, c.oid, 'SELECT') AS select_priv,
       pg_catalog.has_sequence_privilege(t.oid, c.oid, 'UPDATE') AS update_priv
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_roles owner ON owner.oid = c.relowner
CROSS JOIN pg_catalog.pg_roles t
WHERE c.relkind = 'S'
  AND n.nspname NOT IN ('pg_catalog', 'information_schema')
  AND n.nspname NOT LIKE 'pg_toast%'
  AND n.nspname NOT LIKE 'pg_temp_%'
  AND t.rolname = 'harmonise_test_runtime'
ORDER BY n.nspname, c.relname;

-- Explicit/default relation and sequence ACL entries. Inherited shows whether
-- a grantee role's privileges are immediately available to the runtime role.
SELECT n.nspname AS schema_name, c.relname, c.relkind,
       grantor.rolname AS grantor,
       COALESCE(grantee.rolname, 'PUBLIC') AS grantee,
       x.privilege_type, x.is_grantable,
       CASE WHEN x.grantee = 0 OR x.grantee = t.oid THEN true
            ELSE pg_catalog.pg_has_role(t.oid, x.grantee, 'USAGE')
       END AS applies_immediately
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN pg_catalog.pg_roles t
CROSS JOIN LATERAL pg_catalog.aclexplode(
  COALESCE(c.relacl, pg_catalog.acldefault(
    CASE WHEN c.relkind = 'S' THEN 'S'::"char" ELSE 'r'::"char" END,
    c.relowner
  ))
) x
JOIN pg_catalog.pg_roles grantor ON grantor.oid = x.grantor
LEFT JOIN pg_catalog.pg_roles grantee ON grantee.oid = x.grantee
WHERE t.rolname = 'harmonise_test_runtime'
  AND (
    (n.nspname = 'public' AND c.relname IN (
      'user_accounts', 'profiles', 'band_profiles', 'promoter_profiles',
      'venue_profiles', 'events', 'performance_slots', 'gig_applications',
      'confirmed_bookings', 'venue_availability', 'venue_booking_requests',
      'accepted_event_venues', 'ticket_reservations', 'ticket_availability'
    ))
    OR (c.relkind = 'S'
        AND n.nspname NOT IN ('pg_catalog', 'information_schema')
        AND n.nspname NOT LIKE 'pg_toast%'
        AND n.nspname NOT LIKE 'pg_temp_%')
  )
ORDER BY n.nspname, c.relname, grantee, x.privilege_type;

-- Explicit column ACL entries; effective privileges are shown above.
SELECT c.relname AS relation, a.attname AS column_name,
       grantor.rolname AS grantor,
       COALESCE(grantee.rolname, 'PUBLIC') AS grantee,
       x.privilege_type, x.is_grantable,
       CASE WHEN x.grantee = 0 OR x.grantee = t.oid THEN true
            ELSE pg_catalog.pg_has_role(t.oid, x.grantee, 'USAGE')
       END AS applies_immediately
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
CROSS JOIN pg_catalog.pg_roles t
CROSS JOIN LATERAL pg_catalog.aclexplode(a.attacl) x
JOIN pg_catalog.pg_roles grantor ON grantor.oid = x.grantor
LEFT JOIN pg_catalog.pg_roles grantee ON grantee.oid = x.grantee
WHERE n.nspname = 'public'
  AND c.relname IN (
    'user_accounts', 'profiles', 'band_profiles', 'promoter_profiles',
    'venue_profiles', 'events', 'performance_slots', 'gig_applications',
    'confirmed_bookings', 'venue_availability', 'venue_booking_requests',
    'accepted_event_venues', 'ticket_reservations', 'ticket_availability'
  )
  AND a.attnum > 0 AND NOT a.attisdropped
  AND t.rolname = 'harmonise_test_runtime'
ORDER BY c.relname, a.attname, grantee, x.privilege_type;

-- Exact expected function signatures, effective EXECUTE, mode and definition.
-- Trigger functions are included for inspection; firing a trigger does not
-- itself require the caller to have EXECUTE on its trigger function.
WITH expected(signature) AS (
  VALUES
    ('public.publish_event(uuid,text,text,text,text,integer,integer,jsonb,json)'),
    ('public.edit_event(uuid,text,text,text,text,integer,integer,jsonb,json)'),
    ('public.complete_event(uuid,json)'),
    ('public.cancel_event(uuid,json)'),
    ('public.apply_to_slot(uuid,uuid,text,json)'),
    ('public.invite_application(uuid,json)'),
    ('public.respond_to_invitation(uuid,text,json)'),
    ('public.decline_applications(uuid[],json)'),
    ('public.save_venue_availability(boolean,date[],json)'),
    ('public.request_venue(uuid,uuid,text,json)'),
    ('public.respond_to_venue_request(uuid,text,json)'),
    ('public.assert_venue_available(text,date)'),
    ('public.protect_offered_terms()'),
    ('public.protect_confirmed_booking()'),
    ('public.protect_event_cancellation()'),
    ('public.prevent_event_capacity_below_reservations()')
)
SELECT e.signature,
       CASE WHEN p.oid IS NULL THEN 'MISSING' ELSE 'PRESENT' END AS status,
       owner.rolname AS owner,
       CASE WHEN p.oid IS NOT NULL THEN
         pg_catalog.has_function_privilege(t.oid, p.oid, 'EXECUTE') END AS execute_priv,
       p.prosecdef AS security_definer,
       p.proconfig AS function_settings,
       CASE WHEN p.oid IS NOT NULL THEN
         pg_catalog.pg_get_functiondef(p.oid) END AS definition
FROM expected e
CROSS JOIN pg_catalog.pg_roles t
LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(e.signature)
LEFT JOIN pg_catalog.pg_roles owner ON owner.oid = p.proowner
WHERE t.rolname = 'harmonise_test_runtime'
ORDER BY e.signature;

-- Function ACLs, including PUBLIC and inherited-role grants.
WITH expected(signature) AS (
  VALUES
    ('public.publish_event(uuid,text,text,text,text,integer,integer,jsonb,json)'),
    ('public.edit_event(uuid,text,text,text,text,integer,integer,jsonb,json)'),
    ('public.complete_event(uuid,json)'), ('public.cancel_event(uuid,json)'),
    ('public.apply_to_slot(uuid,uuid,text,json)'), ('public.invite_application(uuid,json)'),
    ('public.respond_to_invitation(uuid,text,json)'), ('public.decline_applications(uuid[],json)'),
    ('public.save_venue_availability(boolean,date[],json)'),
    ('public.request_venue(uuid,uuid,text,json)'), ('public.respond_to_venue_request(uuid,text,json)'),
    ('public.assert_venue_available(text,date)'), ('public.protect_offered_terms()'),
    ('public.protect_confirmed_booking()'), ('public.protect_event_cancellation()'),
    ('public.prevent_event_capacity_below_reservations()')
)
SELECT e.signature, grantor.rolname AS grantor,
       COALESCE(grantee.rolname, 'PUBLIC') AS grantee,
       x.privilege_type, x.is_grantable,
       CASE WHEN x.grantee = 0 OR x.grantee = t.oid THEN true
            ELSE pg_catalog.pg_has_role(t.oid, x.grantee, 'USAGE')
       END AS applies_immediately
FROM expected e
JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(e.signature)
CROSS JOIN pg_catalog.pg_roles t
CROSS JOIN LATERAL pg_catalog.aclexplode(
  COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))
) x
JOIN pg_catalog.pg_roles grantor ON grantor.oid = x.grantor
LEFT JOIN pg_catalog.pg_roles grantee ON grantee.oid = x.grantee
WHERE t.rolname = 'harmonise_test_runtime'
ORDER BY e.signature, grantee, x.privilege_type;

-- View ownership and options. Absent security_invoker means PostgreSQL's
-- default owner-privilege behavior; inspect security_barrier separately.
SELECT c.relname, owner.rolname AS owner, c.relkind, c.reloptions,
       COALESCE('security_invoker=true' = ANY(c.reloptions), false)
         AS security_invoker,
       pg_catalog.pg_get_viewdef(c.oid, true) AS definition
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_roles owner ON owner.oid = c.relowner
WHERE n.nspname = 'public'
  AND c.relname IN ('accepted_event_venues', 'ticket_availability')
  AND c.relkind = 'v'
ORDER BY c.relname;

-- Database and public-schema ACLs.
SELECT 'database' AS object_type, d.datname AS object_name,
       grantor.rolname AS grantor, COALESCE(grantee.rolname, 'PUBLIC') AS grantee,
       x.privilege_type, x.is_grantable,
       CASE WHEN x.grantee = 0 OR x.grantee = t.oid THEN true
            ELSE pg_catalog.pg_has_role(t.oid, x.grantee, 'USAGE')
       END AS applies_immediately
FROM pg_catalog.pg_database d
CROSS JOIN pg_catalog.pg_roles t
CROSS JOIN LATERAL pg_catalog.aclexplode(
  COALESCE(d.datacl, pg_catalog.acldefault('d', d.datdba))
) x
JOIN pg_catalog.pg_roles grantor ON grantor.oid = x.grantor
LEFT JOIN pg_catalog.pg_roles grantee ON grantee.oid = x.grantee
WHERE d.datname = current_database() AND t.rolname = 'harmonise_test_runtime'
UNION ALL
SELECT 'schema', n.nspname, grantor.rolname,
       COALESCE(grantee.rolname, 'PUBLIC'), x.privilege_type, x.is_grantable,
       CASE WHEN x.grantee = 0 OR x.grantee = t.oid THEN true
            ELSE pg_catalog.pg_has_role(t.oid, x.grantee, 'USAGE')
       END
FROM pg_catalog.pg_namespace n
CROSS JOIN pg_catalog.pg_roles t
CROSS JOIN LATERAL pg_catalog.aclexplode(
  COALESCE(n.nspacl, pg_catalog.acldefault('n', n.nspowner))
) x
JOIN pg_catalog.pg_roles grantor ON grantor.oid = x.grantor
LEFT JOIN pg_catalog.pg_roles grantee ON grantee.oid = x.grantee
WHERE n.nspname = 'public' AND t.rolname = 'harmonise_test_runtime'
ORDER BY object_type, grantee, privilege_type;

-- Configured global and public-schema default ACLs for every creator role.
-- No row means no configured override; PostgreSQL hard-wired defaults
-- still apply. Schema-specific defaults add to global defaults.
SELECT creator.rolname AS creator,
       COALESCE(n.nspname, '(global)') AS schema_scope,
       d.defaclobjtype, grantor.rolname AS grantor,
       COALESCE(grantee.rolname, 'PUBLIC') AS grantee,
       x.privilege_type, x.is_grantable,
       CASE WHEN x.grantee = 0 OR x.grantee = t.oid THEN true
            ELSE pg_catalog.pg_has_role(t.oid, x.grantee, 'USAGE')
       END AS applies_immediately
FROM pg_catalog.pg_default_acl d
JOIN pg_catalog.pg_roles creator ON creator.oid = d.defaclrole
LEFT JOIN pg_catalog.pg_namespace n ON n.oid = d.defaclnamespace
CROSS JOIN pg_catalog.pg_roles t
CROSS JOIN LATERAL pg_catalog.aclexplode(d.defaclacl) x
JOIN pg_catalog.pg_roles grantor ON grantor.oid = x.grantor
LEFT JOIN pg_catalog.pg_roles grantee ON grantee.oid = x.grantee
WHERE t.rolname = 'harmonise_test_runtime'
  AND (d.defaclnamespace = 0 OR n.nspname = 'public')
ORDER BY creator.rolname, schema_scope, d.defaclobjtype, grantee, x.privilege_type;
