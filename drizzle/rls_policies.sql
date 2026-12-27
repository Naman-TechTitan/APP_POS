-- SmartBill Multi-Tenant SaaS — PostgreSQL Row-Level Security (RLS) Policies
-- Apply with the database owner / admin migration role when hardening production clusters.
-- All policies strictly isolate rows by app.current_business_id while supporting explicit platform-admin bypass.

DO $$
DECLARE
  tbl text;
  tenant_tables text[] := ARRAY[
    'business_settings',
    'branches',
    'employees',
    'devices',
    'device_sessions',
    'device_pairing_requests',
    'device_activity_logs',
    'product_categories',
    'products',
    'inventory',
    'stock_movements',
    'customers',
    'suppliers',
    'invoices',
    'payments',
    'payment_transactions',
    'purchases',
    'expenses',
    'returns',
    'credit_notes',
    'notifications',
    'audit_logs',
    'product_qr_codes',
    'qr_scan_events',
    'business_feature_permissions',
    'user_activity_logs',
    'migration_runs',
    'migration_record_map'
  ];
BEGIN
  FOREACH tbl IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I;', tbl || '_tenant_isolation', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (
        current_setting(''app.rls_bypass'', true) = ''on''
        OR business_id = NULLIF(current_setting(''app.current_business_id'', true), '''')::int
      ) WITH CHECK (
        current_setting(''app.rls_bypass'', true) = ''on''
        OR business_id = NULLIF(current_setting(''app.current_business_id'', true), '''')::int
      );',
      tbl || '_tenant_isolation',
      tbl
    );
  END LOOP;
END $$;
