-- Atomic service-role reservations for paid providers and installation bootstrap.
CREATE OR REPLACE FUNCTION reserve_provider_usage(
  p_customer_key text, p_provider text, p_year_month text,
  p_installation_cap integer, p_global_cap integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE g integer; i integer; global_key constant text := 'global:provider-budget';
BEGIN
  IF p_customer_key IS NULL OR p_provider IS NULL OR p_year_month IS NULL
     OR p_installation_cap IS NULL OR p_global_cap IS NULL
     OR btrim(p_customer_key) = '' OR p_customer_key = global_key
     OR p_provider NOT IN ('searchapi','serpapi','scrapingdog','gemini')
     OR p_year_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
     OR p_installation_cap <= 0 OR p_global_cap <= 0 THEN
    RAISE EXCEPTION 'invalid provider reservation arguments';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('provider:' || p_provider || ':' || p_year_month));
  SELECT call_count INTO g FROM provider_usage WHERE customer_key=global_key AND provider=p_provider AND year_month=p_year_month;
  SELECT call_count INTO i FROM provider_usage WHERE customer_key=p_customer_key AND provider=p_provider AND year_month=p_year_month;
  g := coalesce(g,0); i := coalesce(i,0);
  IF g >= p_global_cap OR i >= p_installation_cap THEN
    RETURN jsonb_build_object('allowed',false,'global_count',g,'installation_count',i);
  END IF;
  INSERT INTO provider_usage(customer_key,provider,year_month,call_count) VALUES(global_key,p_provider,p_year_month,1)
    ON CONFLICT(customer_key,provider,year_month) DO UPDATE SET call_count=provider_usage.call_count+1,updated_at=now();
  INSERT INTO provider_usage(customer_key,provider,year_month,call_count) VALUES(p_customer_key,p_provider,p_year_month,1)
    ON CONFLICT(customer_key,provider,year_month) DO UPDATE SET call_count=provider_usage.call_count+1,updated_at=now();
  RETURN jsonb_build_object('allowed',true,'global_count',g+1,'installation_count',i+1);
END $$;

CREATE TABLE IF NOT EXISTS installation_bootstrap_usage (
  minute_bucket timestamptz NOT NULL, scope text NOT NULL CHECK(scope IN ('global','device','source')),
  key_hmac text NOT NULL, call_count integer NOT NULL DEFAULT 0,
  PRIMARY KEY (minute_bucket, scope, key_hmac)
);
ALTER TABLE installation_bootstrap_usage ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION reserve_installation_bootstrap(
  p_device_key text, p_source_key text, p_device_cap integer, p_source_cap integer, p_global_cap integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE b timestamptz := date_trunc('minute', now()); d integer; s integer; g integer;
BEGIN
  IF p_device_key IS NULL OR p_source_key IS NULL OR p_device_cap IS NULL
     OR p_source_cap IS NULL OR p_global_cap IS NULL
     OR p_device_key !~ '^[0-9a-f]{64}$' OR p_source_key !~ '^[0-9a-f]{64}$'
     OR p_device_cap <= 0 OR p_source_cap <= 0 OR p_global_cap <= 0 THEN RAISE EXCEPTION 'invalid bootstrap reservation arguments'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('bootstrap:' || b::text));
  DELETE FROM installation_bootstrap_usage WHERE minute_bucket < b - interval '2 hours';
  SELECT call_count INTO d FROM installation_bootstrap_usage WHERE minute_bucket=b AND scope='device' AND key_hmac=p_device_key;
  SELECT call_count INTO s FROM installation_bootstrap_usage WHERE minute_bucket=b AND scope='source' AND key_hmac=p_source_key;
  SELECT call_count INTO g FROM installation_bootstrap_usage WHERE minute_bucket=b AND scope='global' AND key_hmac='global';
  d:=coalesce(d,0); s:=coalesce(s,0); g:=coalesce(g,0);
  IF d>=p_device_cap OR s>=p_source_cap OR g>=p_global_cap THEN RETURN jsonb_build_object('allowed',false); END IF;
  INSERT INTO installation_bootstrap_usage VALUES(b,'device',p_device_key,1) ON CONFLICT(minute_bucket,scope,key_hmac) DO UPDATE SET call_count=installation_bootstrap_usage.call_count+1;
  INSERT INTO installation_bootstrap_usage VALUES(b,'source',p_source_key,1) ON CONFLICT(minute_bucket,scope,key_hmac) DO UPDATE SET call_count=installation_bootstrap_usage.call_count+1;
  INSERT INTO installation_bootstrap_usage VALUES(b,'global','global',1) ON CONFLICT(minute_bucket,scope,key_hmac) DO UPDATE SET call_count=installation_bootstrap_usage.call_count+1;
  RETURN jsonb_build_object('allowed',true);
END $$;

REVOKE ALL ON FUNCTION increment_provider_usage(text,text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION reserve_provider_usage(text,text,text,integer,integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION reserve_installation_bootstrap(text,text,integer,integer,integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE installation_bootstrap_usage FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION reserve_provider_usage(text,text,text,integer,integer) TO service_role;
GRANT EXECUTE ON FUNCTION reserve_installation_bootstrap(text,text,integer,integer,integer) TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE installation_bootstrap_usage TO service_role;