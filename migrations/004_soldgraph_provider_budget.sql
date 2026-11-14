-- Add Soldgraph to the same atomic, service-role-only budget reservation.
CREATE OR REPLACE FUNCTION reserve_provider_usage(
  p_customer_key text, p_provider text, p_year_month text,
  p_installation_cap integer, p_global_cap integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE g integer; i integer; global_key constant text := 'global:provider-budget';
BEGIN
  IF p_customer_key IS NULL OR p_provider IS NULL OR p_year_month IS NULL
     OR p_installation_cap IS NULL OR p_global_cap IS NULL
     OR btrim(p_customer_key) = '' OR p_customer_key = global_key
     OR p_provider NOT IN ('searchapi','serpapi','scrapingdog','gemini','soldgraph')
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
REVOKE ALL ON FUNCTION reserve_provider_usage(text,text,text,integer,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION reserve_provider_usage(text,text,text,integer,integer) TO service_role;
