BEGIN;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF has_table_privilege(r,'public.shop_external_profiles','SELECT')
      OR has_table_privilege(r,'public.shop_external_profiles','INSERT')
      OR has_function_privilege(r,'public.upsert_collected_shop_profile(jsonb)','EXECUTE')
      OR has_function_privilege(r,'public.defer_collected_shop_profile(uuid,text,text,timestamptz,timestamptz)','EXECUTE')
      OR has_function_privilege(r,'public.shop_profile_identity(text,boolean)','EXECUTE')
      OR has_function_privilege(r,'public.register_collected_shop_with_profiles(jsonb)','EXECUTE')
      OR has_function_privilege(r,'public.get_shop_external_profiles(uuid)','EXECUTE') THEN
      RAISE EXCEPTION 'Private profile access leaked to %',r;
    END IF;
  END LOOP;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.shop_external_profiles'::regclass) THEN RAISE EXCEPTION 'Profile RLS missing'; END IF;
END $$;
SET LOCAL ROLE service_role;
DO $$
DECLARE
  v_shop uuid:=gen_random_uuid();
  v_other uuid:=gen_random_uuid();
  v_group bigint;
  v_place text:=(900000000000000+floor(random()*10000000))::bigint::text;
  v_place_b text:=(900000000000000+floor(random()*10000000))::bigint::text;
  v_base jsonb;
  v_instagram jsonb;
  v_result jsonb;
  v_new uuid;
  v_n integer;
BEGIN
  INSERT INTO public.shops(id,name,address,lat,lng) VALUES
    (v_shop,'외부프로필 회귀검증 A','서울특별시 검증로 123 101호',37.5,127),
    (v_other,'외부프로필 회귀검증 B','서울특별시 검증로 124 102호',37.5,127);
  v_base:=jsonb_build_object('shop_id',v_shop,'provider','naver','status','verified',
    'profile_url','https://m.place.naver.com/place/'||v_place||'/home','external_id',v_place,
    'display_name','외부프로필 회귀검증 A','address','서울특별시 검증로 123 101호','category','장난감',
    'source_url','https://search.naver.com/search.naver?query=regression','source_name','외부프로필 회귀검증 A',
    'source_address','서울특별시 검증로 123 101호','source_lat',37.5,'source_lng',127,
    'evidence_kind','naver_public_search','source_fingerprint',repeat('a',64),
    'checked_at',now(),'next_check_at',now()+interval '14 days');
  IF public.upsert_collected_shop_profile(v_base)<>'saved' THEN RAISE EXCEPTION 'Naver profile initial save failed'; END IF;
  IF public.upsert_collected_shop_profile(v_base)<>'unchanged' THEN RAISE EXCEPTION 'Naver profile replay not idempotent'; END IF;
  IF public.upsert_collected_shop_profile(v_base||jsonb_build_object('source_address','서울 검증로 123 101호'))<>'unchanged' THEN RAISE EXCEPTION 'Equivalent province alias rejected'; END IF;
  BEGIN
    PERFORM public.upsert_collected_shop_profile(v_base||jsonb_build_object('source_address','서울 검증로 123 102호'));
    RAISE EXCEPTION 'Different unit accepted through alias';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM='Different unit accepted through alias' THEN RAISE; END IF; END;
  IF (SELECT count(*) FROM public.get_shop_external_profiles(v_shop))<>1 THEN RAISE EXCEPTION 'Verified public profile missing'; END IF;
  IF EXISTS(SELECT 1 FROM public.get_shop_external_profiles(v_shop) p WHERE to_jsonb(p)?'source_fingerprint' OR to_jsonb(p)?'pending_profile') THEN
    RAISE EXCEPTION 'Private evidence exposed';
  END IF;
  BEGIN
    PERFORM public.upsert_collected_shop_profile(v_base||jsonb_build_object('shop_id',v_other));
    RAISE EXCEPTION 'Wrong branch accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM='Wrong branch accepted' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.upsert_collected_shop_profile(v_base||'{"profile_url":"https://evil.invalid/"}'::jsonb);
    RAISE EXCEPTION 'Untrusted profile URL accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM='Untrusted profile URL accepted' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.upsert_collected_shop_profile(v_base||jsonb_build_object('checked_at',now()+interval '1 day'));
    RAISE EXCEPTION 'Future proof accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM='Future proof accepted' THEN RAISE; END IF; END;

  -- Manual/rejected decisions cannot be undone by another automatic sync.
  UPDATE public.shop_external_profiles SET managed_by='manual' WHERE shop_id=v_shop AND provider='naver';
  IF public.upsert_collected_shop_profile(v_base)<>'protected' THEN RAISE EXCEPTION 'Manual profile overwritten'; END IF;
  PERFORM public.defer_collected_shop_profile(v_shop,'naver','no_unambiguous_place',now()+interval '7 days');
  IF (SELECT status FROM public.shop_external_profiles WHERE shop_id=v_shop AND provider='naver')<>'verified' THEN RAISE EXCEPTION 'Manual profile deferred'; END IF;
  UPDATE public.shop_external_profiles SET managed_by='collector',status='rejected' WHERE shop_id=v_shop AND provider='naver';
  IF public.upsert_collected_shop_profile(v_base)<>'protected' THEN RAISE EXCEPTION 'Rejected profile resurrected'; END IF;
  UPDATE public.shop_external_profiles SET status='verified' WHERE shop_id=v_shop AND provider='naver';

  -- A changed external identity requires review on every replay, not just once.
  FOR v_n IN 1..2 LOOP
    IF public.upsert_collected_shop_profile(v_base||jsonb_build_object('external_id',v_place_b,
      'profile_url','https://m.place.naver.com/place/'||v_place_b||'/home','source_fingerprint',repeat('b',64))) NOT IN ('needs_review','stale') THEN
      RAISE EXCEPTION 'Changed profile auto-approved';
    END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM public.get_shop_external_profiles(v_shop)) THEN RAISE EXCEPTION 'Held profile published'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.shop_external_profiles WHERE shop_id=v_shop AND external_id=v_place AND pending_profile IS NOT NULL) THEN
    RAISE EXCEPTION 'Original profile proof lost';
  END IF;
  UPDATE public.shop_external_profiles SET status='verified',pending_profile=NULL WHERE shop_id=v_shop AND provider='naver';

  v_instagram:=v_base||jsonb_build_object('provider','instagram','external_id','registry_regression',
    'profile_url','https://www.instagram.com/registry_regression/','source_url','https://m.place.naver.com/place/'||v_place||'/home',
    'evidence_kind','naver_local_link','source_fingerprint',repeat('c',64));
  IF public.upsert_collected_shop_profile(v_instagram)<>'saved' THEN RAISE EXCEPTION 'Instagram profile missing'; END IF;
  PERFORM public.upsert_collected_shop_profile(v_base||jsonb_build_object('shop_id',v_other,'source_name','외부프로필 회귀검증 B',
    'source_address','서울특별시 검증로 124 102호','address','서울특별시 검증로 124 102호','external_id',v_place_b,
    'profile_url','https://m.place.naver.com/place/'||v_place_b||'/home','source_fingerprint',repeat('d',64)));
  PERFORM public.upsert_collected_shop_profile(v_instagram||jsonb_build_object('shop_id',v_other,'source_name','외부프로필 회귀검증 B',
    'source_address','서울특별시 검증로 124 102호','source_url','https://m.place.naver.com/place/'||v_place_b||'/home','source_fingerprint',repeat('e',64)));
  IF NOT EXISTS(SELECT 1 FROM public.get_shop_external_profiles(v_shop) WHERE provider='instagram' AND is_shared) THEN RAISE EXCEPTION 'Shared account hidden or mislabelled'; END IF;
  PERFORM public.defer_collected_shop_profile(v_shop,'instagram','rate_limit',now()+interval '6 hours');
  IF NOT EXISTS(SELECT 1 FROM public.get_shop_external_profiles(v_shop) WHERE provider='instagram') THEN RAISE EXCEPTION 'Quota deleted a verified link'; END IF;

  INSERT INTO public.candidate_groups(representative_name,representative_address,representative_lat,representative_lng)
    VALUES('등록 트랜잭션 검증','서울특별시 검증로 125',37.5,127) RETURNING id INTO v_group;
  v_result:=public.register_collected_shop_with_profiles(jsonb_build_object('candidate_group_id',v_group,'name','등록 트랜잭션 검증',
    'address','서울특별시 검증로 125','lat',37.5,'lng',127));
  v_new:=(v_result->>'shop_id')::uuid;
  IF NOT (v_result->>'created')::boolean OR (SELECT count(*) FROM public.shop_external_profiles WHERE shop_id=v_new)<>2 THEN
    RAISE EXCEPTION 'New shop created without its source reconciliation records';
  END IF;
  v_result:=public.register_collected_shop_with_profiles(jsonb_build_object('candidate_group_id',v_group,'name','등록 트랜잭션 검증',
    'address','서울특별시 검증로 125','lat',37.5,'lng',127));
  IF (v_result->>'created')::boolean OR (v_result->>'shop_id')::uuid<>v_new THEN RAISE EXCEPTION 'Duplicate registration created another shop'; END IF;
  IF (SELECT is_authorized FROM public.shops WHERE id=v_new) THEN RAISE EXCEPTION 'Profile link conferred owner authorization'; END IF;
  UPDATE public.shops SET status='hidden' WHERE id=v_new;
  v_result:=public.register_collected_shop_with_profiles(jsonb_build_object('candidate_group_id',v_group,'name','등록 트랜잭션 검증',
    'address','서울특별시 검증로 125','lat',37.5,'lng',127));
  IF (v_result->>'created')::boolean OR (SELECT status FROM public.shops WHERE id=v_new)<>'hidden' THEN
    RAISE EXCEPTION 'Hidden shop was reactivated or duplicated';
  END IF;

END $$;

DO $$
DECLARE
 v_shop uuid:=gen_random_uuid();
 v_place text:=(900000000000000+floor(random()*10000000))::bigint::text;
 v_base jsonb; v_ig jsonb; v_ig_id text:='regression_'||replace(gen_random_uuid()::text,'-','');
BEGIN
 v_ig_id:=left(v_ig_id,30);
 IF public.shop_profile_identity('서울 중구 테스트길 1-2',true)=public.shop_profile_identity('서울특별시 중구 테스트길 12',true)
   OR public.shop_profile_identity('서울 중구 테스트길 1 2',true)=public.shop_profile_identity('서울특별시 중구 테스트길 12',true)
   OR public.shop_profile_identity('서울 중구 테스트길 101-2호',true)=public.shop_profile_identity('서울특별시 중구 테스트길 1012호',true) THEN RAISE EXCEPTION 'Numeric address boundary lost'; END IF;
 IF NOT public.shop_profile_names_match('ガチャ屋 ＡＢＣ','ガチャ屋 ABC') THEN RAISE EXCEPTION 'Unicode name mismatch'; END IF;
 INSERT INTO public.shops(id,name,address,lat,lng) VALUES(v_shop,'ガチャ屋 ＡＢＣ','서울 중구 테스트길 １－２',37.5,127);
 v_base:=jsonb_build_object('shop_id',v_shop,'provider','naver','status','verified','profile_url','https://m.place.naver.com/place/'||v_place||'/home','external_id',v_place,
  'display_name','ガチャ屋 ABC','address','서울특별시 중구 테스트길 1-2','source_name','ガチャ屋 ABC','source_address','서울특별시 중구 테스트길 1-2',
  'source_url','https://search.naver.com/search.naver?query=regression','source_lat',37.5,'source_lng',127,'evidence_kind','naver_public_search',
  'source_fingerprint',repeat('e',64),'checked_at',now(),'next_check_at',now()+interval '14 days');
 IF public.upsert_collected_shop_profile(v_base)<>'saved' THEN RAISE EXCEPTION 'Unicode fixture rejected'; END IF;
 BEGIN
  PERFORM public.upsert_collected_shop_profile(v_base||jsonb_build_object('source_address','서울특별시 중구 테스트길 12'));
  RAISE EXCEPTION 'Different building accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM='Different building accepted' THEN RAISE; END IF; END;
 PERFORM public.defer_collected_shop_profile(v_shop,'naver','no_unambiguous_place',now()+interval '7 days',now()-interval '1 minute');
 IF (SELECT status FROM public.shop_external_profiles WHERE shop_id=v_shop AND provider='naver')<>'verified' THEN RAISE EXCEPTION 'Stale failure hid fresh success'; END IF;
 PERFORM public.defer_collected_shop_profile(v_shop,'naver','no_section',now()+interval '6 hours');
 IF public.upsert_collected_shop_profile(v_base)<>'stale' THEN RAISE EXCEPTION 'Identical old success erased retry'; END IF;
 IF (SELECT last_error FROM public.shop_external_profiles WHERE shop_id=v_shop AND provider='naver')<>'no_section' THEN RAISE EXCEPTION 'Retry state erased'; END IF;
 UPDATE public.shop_external_profiles SET last_error=NULL WHERE shop_id=v_shop AND provider='naver';
 v_ig:=v_base||jsonb_build_object('provider','instagram','external_id',v_ig_id,'profile_url','https://www.instagram.com/'||v_ig_id||'/',
   'source_url','https://m.place.naver.com/place/'||v_place||'/home','evidence_kind','naver_local_link','source_fingerprint',repeat('f',64));
 IF public.upsert_collected_shop_profile(v_ig)<>'saved' THEN RAISE EXCEPTION 'Instagram fixture failed'; END IF;
 IF (SELECT count(*) FROM public.get_shop_external_profiles(v_shop))<>2 THEN RAISE EXCEPTION 'Published fixtures missing'; END IF;
 IF public.upsert_collected_shop_profile(v_base||jsonb_build_object('external_id',v_place||'1','profile_url','https://m.place.naver.com/place/'||v_place||'1/home'))<>'needs_review' THEN RAISE EXCEPTION 'Changed parent not held'; END IF;
 IF EXISTS(SELECT 1 FROM public.get_shop_external_profiles(v_shop)) THEN RAISE EXCEPTION 'Dependent Instagram published through held Naver'; END IF;
 UPDATE public.shop_external_profiles SET managed_by='manual' WHERE shop_id=v_shop AND provider='instagram';
 IF (SELECT count(*) FROM public.get_shop_external_profiles(v_shop))<>1 THEN RAISE EXCEPTION 'Independent manual profile hidden'; END IF;
 -- A delayed successful source response cannot undo a newer hold.
 UPDATE public.shop_external_profiles SET checked_at=now()-interval '2 minutes',updated_at=now() WHERE shop_id=v_shop AND provider='naver';
 IF public.upsert_collected_shop_profile(v_base||jsonb_build_object('checked_at',now()-interval '1 minute'))<>'stale' THEN RAISE EXCEPTION 'Stale success undid newer hold'; END IF;
 -- The original four-argument RPC call stays compatible via the default observation time.
 PERFORM public.defer_collected_shop_profile(v_shop,'naver','no_section',now()+interval '6 hours');
END $$;
ROLLBACK;
