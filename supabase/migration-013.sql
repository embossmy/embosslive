-- Migration 013: Transparent start button (invisible tap area over welcome
-- artwork that already includes its own button).
-- Run in Supabase SQL editor. Idempotent.

alter table event_templates
  add column if not exists start_button_transparent boolean default false,
  -- Custom text on the "Thank You" screen (used when the QR is hidden).
  add column if not exists thank_you_message text;
