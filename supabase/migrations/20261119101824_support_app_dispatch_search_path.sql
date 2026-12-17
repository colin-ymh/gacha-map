-- enqueue_notification is a legacy function with unqualified public table references.
-- Fixed public before pg_temp preserves that function's contract without changing it globally.
ALTER FUNCTION public.deliver_support_app_notification(uuid) SET search_path = public, pg_temp;
