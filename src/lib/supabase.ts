import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL as string;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string;

if (!url || !anon) {
  // Don't throw at import; pages may render setup hints.
  // eslint-disable-next-line no-console
  console.warn("Supabase env vars missing. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.");
}

export const supabase = createClient(url ?? "", anon ?? "", {
  realtime: { params: { eventsPerSecond: 10 } },
});

export type OrderStatus =
  | "waiting"
  | "engraving"
  | "ready"
  | "collected"
  | "issue"
  | "cancelled";

export const STATUS_LABEL: Record<OrderStatus, string> = {
  waiting: "Order received",
  engraving: "Now engraving",
  ready: "Ready for collection",
  collected: "Collected",
  issue: "Please speak to our crew",
  cancelled: "Cancelled",
};

// Short, single-word labels for compact UIs like the mobile status timeline,
// where full labels would wrap or truncate.
export const STATUS_SHORT: Record<OrderStatus, string> = {
  waiting: "Received",
  engraving: "Engraving",
  ready: "Ready",
  collected: "Collected",
  issue: "Attention",
  cancelled: "Cancelled",
};

export const STATUS_STEPS: OrderStatus[] = [
  "waiting",
  "engraving",
  "ready",
  "collected",
];

export interface EmbossEvent {
  id: string;
  event_name: string;
  client_name: string | null;
  event_date: string | null;
  venue: string | null;
  product_name: string | null;
  status: string;
  crew_password: string | null;
  created_at: string;
}

export interface EventTemplate {
  id: string;
  event_id: string;
  product_image_url: string | null;
  intro_image_url: string | null;
  welcome_title: string | null;
  welcome_subtitle: string | null;
  available_colours: string[] | null;
  available_fonts: string[] | null;
  preview_name_x: number;
  preview_name_y: number;
  preview_name_size: number;
  preview_name_colour: string;
  preview_name_rotation: number | null;
  preview_name_tilt_x: number | null;
  preview_name_tilt_y: number | null;
  max_name_length: number;
  start_button_text: string | null;
  start_button_bg: string | null;
  start_button_text_color: string | null;
  start_button_shape: "rect" | "pill" | "circle" | null;
  start_button_radius: number | null;
  start_button_width: number | null;
  start_button_height: number | null;
  start_button_font_size: number | null;
  start_button_pos_x: number | null;
  start_button_pos_y: number | null;
  start_button_font: string | null;
  start_button_transparent: boolean | null;
  minutes_per_order: number | null;
  auto_reset_enabled: boolean | null;
  auto_reset_seconds: number | null;
  // Door-gift dropoff step (optional)
  gift_required: boolean | null;
  gift_items: string[] | null;
  // Second engraving text (optional)
  name2_enabled: boolean | null;
  name2_label: string | null;
  preview_name2_x: number | null;
  preview_name2_y: number | null;
  preview_name2_size: number | null;
  preview_name2_colour: string | null;
  preview_name2_rotation: number | null;
  preview_name2_tilt_x: number | null;
  preview_name2_tilt_y: number | null;
  name_letters_only: boolean | null;
  guest_id_required: boolean | null;
  hide_qr_after_submit: boolean | null;
  thank_you_message: string | null;
  // Guest-selectable engraving text colour / finish (optional)
  text_finishes: TextFinish[] | null;
  finish_swatch_bg: string | null;
  finish_swatch_image_url: string | null;
  // Guest gift choice step (optional)
  gift_choice_enabled: boolean | null;
  gift_choices: GiftChoice[] | null;
}

export interface TextFinish {
  label: string;
  // Hex colour ("#B8861F") or finish keyword ("gold-foil", "silver-foil", "deboss")
  value: string;
}

export interface GiftChoice {
  name: string;
  image_url: string | null;
  description: string | null;
  stock: number | null; // null = unlimited
  // Colour options specific to this gift, same encoded format as
  // EventTemplate.available_colours ("Name:#hex@imageUrl||stock").
  // Empty / null = fall back to the event's colours.
  colours?: string[] | null;
  // Name placement for this gift. null = use the event's preview_name_* values.
  name_x?: number | null;
  name_y?: number | null;
  name_size?: number | null;
  name_rotation?: number | null;
  // Max engraving length for this gift. null = use the event's max_name_length.
  max_name_length?: number | null;
}

export interface Order {
  id: string;
  event_id: string;
  queue_number: string;
  guest_name: string;
  guest_name2: string | null;
  guest_id: string | null;
  gift_received: boolean | null;
  gift_items_selected: string[] | null;
  gift_items_received: string[] | null;
  chosen_gift: string | null;
  text_finish: string | null;
  selected_font: string | null;
  selected_colour: string | null;
  status: OrderStatus;
  notes: string | null;
  created_at: string;
  updated_at: string;
  engraving_started_at: string | null;
  ready_at: string | null;
  collected_at: string | null;
}
