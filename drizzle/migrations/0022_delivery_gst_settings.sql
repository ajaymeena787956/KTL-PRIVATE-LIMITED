-- Admin-configurable delivery and GST settings
ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS delivery_charge numeric(12,2) NOT NULL DEFAULT 0
    CHECK (delivery_charge >= 0),
  ADD COLUMN IF NOT EXISTS free_delivery_threshold numeric(12,2) NOT NULL DEFAULT 0
    CHECK (free_delivery_threshold >= 0),
  ADD COLUMN IF NOT EXISTS gst_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS gst_rate numeric(5,2) NOT NULL DEFAULT 0
    CHECK (gst_rate >= 0 AND gst_rate <= 100);
