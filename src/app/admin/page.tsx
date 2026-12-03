"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  supabase,
  STATUS_LABEL,
  type EmbossEvent,
  type EventTemplate,
  type Order,
  type OrderStatus,
} from "@/lib/supabase";
import {
  fontClassFor,
  fontDisplayName,
  fontStyleFor,
  finishLabel,
  formatTime,
  parseColour,
  sanitizeName,
} from "@/lib/utils";
import GoogleFontsLoader from "@/components/GoogleFontsLoader";

// "To Do" groups everything still to be finished before ready.
const BEFORE_READY: OrderStatus[] = ["waiting", "engraving"];

const FILTERS: ({ key: "all" } | { key: "before_ready" } | { key: OrderStatus })[] = [
  { key: "all" },
  { key: "waiting" },
  { key: "engraving" },
  { key: "before_ready" },
  { key: "ready" },
  { key: "collected" },
  { key: "issue" },
];

const FILTER_LABEL: Record<string, string> = {
  all: "All",
  waiting: "Waiting",
  engraving: "Engraving",
  before_ready: "To Do",
  ready: "Ready",
  collected: "Collected",
  issue: "Issue",
};

const STATUS_BADGE: Record<OrderStatus, string> = {
  waiting:   "bg-amber-50 text-amber-700 border border-amber-200",
  engraving: "bg-blue-50 text-blue-700 border border-blue-200",
  ready:     "bg-emerald-50 text-emerald-700 border border-emerald-200",
  collected: "bg-stone-100 text-stone-600 border border-stone-200",
  issue:     "bg-red-50 text-red-700 border border-red-200",
  cancelled: "bg-stone-100 text-stone-400 border border-stone-200",
};

type ColKey =
  | "queue"
  | "guest"
  | "guest_len"
  | "guest_id"
  | "chosen_gift"
  | "font"
  | "colour"
  | "finish"
  | "status"
  | "gift_drop"
  | "created"
  | "notes";

const SELECT_COLS: ColKey[] = ["guest_len", "chosen_gift", "font", "colour", "finish", "status", "gift_drop", "created"];

type SortKey =
  | "newest"
  | "oldest"
  | "len_asc"
  | "len_desc"
  | "name_asc"
  | "name_desc"
  | "queue_asc"
  | "queue_desc";

const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: "newest", label: "Newest first" },
  { key: "oldest", label: "Oldest first" },
  { key: "len_asc", label: "Name length: lowest → highest" },
  { key: "len_desc", label: "Name length: highest → lowest" },
  { key: "name_asc", label: "Guest name: A → Z" },
  { key: "name_desc", label: "Guest name: Z → A" },
  { key: "queue_asc", label: "Queue: low → high" },
  { key: "queue_desc", label: "Queue: high → low" },
];

export default function AdminDashboard() {
  const [events, setEvents] = useState<EmbossEvent[]>([]);
  const [eventId, setEventId] = useState<string>("");
  const [orders, setOrders] = useState<Order[]>([]);
  const [template, setTemplate] = useState<EventTemplate | null>(null);
  const [filter, setFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Order | null>(null);
  const [editName, setEditName] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [role, setRole] = useState<"admin" | "crew" | null>(null);
  const [lockedEventId, setLockedEventId] = useState<string | null>(null);
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [expandedActions, setExpandedActions] = useState<string | null>(null);
  const [highlightedRow, setHighlightedRow] = useState<string | null>(null);

  // Load current session
  useEffect(() => {
    fetch("/api/admin/me")
      .then((r) => r.json())
      .then((j) => {
        setRole(j.role ?? null);
        setLockedEventId(j.eventId ?? null);
        setSessionLoaded(true);
      })
      .catch(() => setSessionLoaded(true));
  }, []);

  // Load events (filter to locked event for crew)
  useEffect(() => {
    if (!sessionLoaded) return;
    (async () => {
      const base = supabase.from("events").select("*");
      const { data } =
        role === "crew" && lockedEventId
          ? await base.eq("id", lockedEventId)
          : await base.order("created_at", { ascending: false });
      const evs = (data as EmbossEvent[]) ?? [];
      setEvents(evs);
      if (role === "crew" && lockedEventId) {
        setEventId(lockedEventId);
      } else {
        const active = evs.find((e) => e.status === "active") ?? evs[0];
        if (active) setEventId(active.id);
      }
    })();
  }, [role, lockedEventId, sessionLoaded]);

  // Load template for the selected event (for minutes_per_order)
  useEffect(() => {
    if (!eventId) {
      setTemplate(null);
      return;
    }
    let alive = true;
    (async () => {
      const { data } = await supabase
        .from("event_templates")
        .select("*")
        .eq("event_id", eventId)
        .maybeSingle();
      if (!alive) return;
      setTemplate((data as EventTemplate) ?? null);
    })();
    return () => {
      alive = false;
    };
  }, [eventId]);

  // Load + subscribe orders for selected event
  const prevOrdersRef = useRef<Order[]>([]);
  useEffect(() => {
    if (!eventId) return;
    let alive = true;
    async function load() {
      const { data } = await supabase
        .from("orders")
        .select("*")
        .eq("event_id", eventId)
        .order("created_at", { ascending: false });
      if (!alive) return;
      const newOrders = (data as Order[]) ?? [];
      
      // Detect status changes for highlight animation
      const prevMap = new Map(prevOrdersRef.current.map((o: Order) => [o.id, o.status]));
      for (const order of newOrders) {
        const prevStatus = prevMap.get(order.id);
        if (prevStatus && prevStatus !== order.status) {
          setHighlightedRow(order.id);
          setTimeout(() => setHighlightedRow(null), 600);
        }
      }
      
      prevOrdersRef.current = newOrders;
      setOrders(newOrders);
    }
    load();
    const channel = supabase
      .channel(`admin-${eventId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "orders", filter: `event_id=eq.${eventId}` },
        () => load()
      )
      .subscribe();
    return () => {
      alive = false;
      supabase.removeChannel(channel);
    };
  }, [eventId]);

  const finishName = (v: string) =>
    template?.text_finishes?.find((f) => f.value === v)?.label?.trim() || finishLabel(v);
  // Value each column is filtered on (dropdown columns match exactly,
  // text columns match "contains").
  const colValue: Record<ColKey, (o: Order) => string> = {
    queue: (o) => o.queue_number,
    guest: (o) => `${o.guest_name} ${o.guest_name2 ?? ""}`,
    // Same count as the guest page's max-length rule (spaces included).
    guest_len: (o) => String(sanitizeName(o.guest_name).length),
    guest_id: (o) => o.guest_id ?? "",
    chosen_gift: (o) => o.chosen_gift ?? "",
    font: (o) => (o.selected_font ? fontDisplayName(o.selected_font) : ""),
    colour: (o) => (o.selected_colour ? parseColour(o.selected_colour).name : ""),
    finish: (o) => (o.text_finish ? finishName(o.text_finish) : ""),
    status: (o) => o.status,
    gift_drop: (o) => (o.gift_received ? "received" : "pending"),
    created: (o) => (o.created_at ? `${String(new Date(o.created_at).getHours()).padStart(2, "0")}:00` : ""),
    notes: (o) => o.notes ?? "",
  };
  const [colFilters, setColFilters] = useState<Partial<Record<ColKey, string>>>({});
  const setColFilter = (k: ColKey, v: string) => setColFilters((f) => ({ ...f, [k]: v }));
  const hasColFilters = Object.values(colFilters).some(Boolean);
  const hasFinishes = (template?.text_finishes?.length ?? 0) > 0;
  // Temporary toggle to compare filter layouts.
  const [filterStyle, setFilterStyle] = useState<"row" | "header">("header");
  const columns: {
    key: ColKey;
    label: string;
    title?: string;
    select?: boolean;
    optionLabel?: (v: string) => string;
  }[] = [
    { key: "queue", label: "Queue" },
    { key: "guest", label: "Guest" },
    ...(template?.guest_id_required ? [{ key: "guest_id" as const, label: "Guest ID" }] : []),
    ...(template?.gift_choice_enabled
      ? [{ key: "chosen_gift" as const, label: "Chosen gift", select: true }]
      : []),
    { key: "font", label: "Font", select: true },
    { key: "colour", label: "Colour", select: true },
    ...(hasFinishes ? [{ key: "finish" as const, label: "Finish", select: true }] : []),
    {
      key: "status",
      label: "Status",
      select: true,
      optionLabel: (v: string) => STATUS_LABEL[v as OrderStatus] ?? v,
    },
    ...(template?.gift_required
      ? [
          {
            key: "gift_drop" as const,
            label: "Gift",
            title: "Door gift dropoff",
            select: true,
            optionLabel: (v: string) => (v === "received" ? "Received" : "Pending"),
          },
        ]
      : []),
    {
      key: "created",
      label: "Created",
      select: true,
      optionLabel: (v: string) => `${v}–${v.slice(0, 2)}:59`,
    },
    { key: "notes", label: "Notes" },
  ];
  // Reset column filters when switching events.
  useEffect(() => setColFilters({}), [eventId]);

  const colOptions = useMemo(() => {
    const out = {} as Record<ColKey, string[]>;
    for (const k of SELECT_COLS) {
      const set = new Set<string>();
      for (const o of orders) {
        const v = colValue[k](o);
        if (v) set.add(v);
      }
      out[k] = Array.from(set).sort(
        k === "guest_len" ? (a, b) => Number(a) - Number(b) : undefined
      );
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orders, template]);

  const [sortBy, setSortBy] = useState<SortKey>("newest");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = orders.filter((o) => {
      if (filter === "before_ready") {
        if (!BEFORE_READY.includes(o.status)) return false;
      } else if (filter !== "all" && o.status !== filter) return false;
      for (const [k, v] of Object.entries(colFilters) as [ColKey, string][]) {
        if (!v) continue;
        const val = colValue[k](o);
        if (SELECT_COLS.includes(k) ? val !== v : !val.toLowerCase().includes(v.trim().toLowerCase()))
          return false;
      }
      if (!q) return true;
      return (
        o.guest_name.toLowerCase().includes(q) ||
        (o.guest_id ?? "").toLowerCase().includes(q) ||
        o.queue_number.toLowerCase().includes(q)
      );
    });
    // Orders arrive newest-first; ties fall back to that order (stable sort).
    const len = (o: Order) => sanitizeName(o.guest_name).length;
    const time = (o: Order) => new Date(o.created_at).getTime();
    const cmp: Record<SortKey, ((a: Order, b: Order) => number) | null> = {
      newest: null,
      oldest: (a, b) => time(a) - time(b),
      len_asc: (a, b) => len(a) - len(b),
      len_desc: (a, b) => len(b) - len(a),
      name_asc: (a, b) => a.guest_name.localeCompare(b.guest_name),
      name_desc: (a, b) => b.guest_name.localeCompare(a.guest_name),
      queue_asc: (a, b) => a.queue_number.localeCompare(b.queue_number, undefined, { numeric: true }),
      queue_desc: (a, b) => b.queue_number.localeCompare(a.queue_number, undefined, { numeric: true }),
    };
    const c = cmp[sortBy];
    return c ? [...list].sort(c) : list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orders, filter, search, colFilters, template, sortBy]);

  // Active queue = waiting + engraving. Wait-time estimate = depth * minutes_per_order.
  const waitEstimate = useMemo(() => {
    const mpo = Number(template?.minutes_per_order ?? 0);
    if (!mpo) return null;
    const active = orders.filter(
      (o) => o.status === "waiting" || o.status === "engraving"
    ).length;
    const minutes = Math.max(0, Math.round(active * mpo));
    return { minutes, active };
  }, [orders, template]);


  const orderFonts = useMemo(() => {
    const set = new Set<string>();
    for (const o of orders) if (o.selected_font) set.add(o.selected_font);
    return Array.from(set);
  }, [orders]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: orders.length };
    for (const o of orders) c[o.status] = (c[o.status] ?? 0) + 1;
    c.before_ready = BEFORE_READY.reduce((s, k) => s + (c[k] ?? 0), 0);
    return c;
  }, [orders]);

  // Summary counters + stock left. Cancelled orders are excluded everywhere,
  // matching how the guest page decides when a colour/gift is out of stock.
  const summary = useMemo(() => {
    const live = orders.filter((o) => o.status !== "cancelled");
    const status: Record<string, number> = {};
    const colourUsed: Record<string, number> = {};
    const giftUsed: Record<string, number> = {};
    for (const o of live) {
      status[o.status] = (status[o.status] ?? 0) + 1;
      if (o.chosen_gift) giftUsed[o.chosen_gift] = (giftUsed[o.chosen_gift] ?? 0) + 1;
      if (!o.selected_colour) continue;
      const name = parseColour(o.selected_colour).name;
      colourUsed[name] = (colourUsed[name] ?? 0) + 1;
      if (o.chosen_gift) {
        const k = `${o.chosen_gift}::${name}`;
        colourUsed[k] = (colourUsed[k] ?? 0) + 1;
      }
    }

    const toRows = (list: string[], prefix: string): StockRow[] =>
      list.map((c) => {
        const p = parseColour(c);
        const used = colourUsed[prefix + p.name] ?? 0;
        return {
          name: p.name,
          hex: p.hex,
          used,
          left: p.stock == null ? null : Math.max(0, p.stock - used),
        };
      });
    // Sum of remaining across stocked rows; null when nothing is capped.
    const sumLeft = (vals: (number | null)[]) =>
      vals.some((v) => v != null)
        ? vals.reduce<number>((s, v) => s + (v ?? 0), 0)
        : null;
    const minLeft = (a: number | null, b: number | null) =>
      a != null && b != null ? Math.min(a, b) : a ?? b;

    const groups: StockGroup[] = [];
    const gifts = template?.gift_choice_enabled
      ? (template.gift_choices ?? []).filter((g) => g?.name)
      : [];
    const sharedGiftLefts: (number | null)[] = [];
    let total: number | null = null;
    for (const g of gifts) {
      const used = giftUsed[g.name] ?? 0;
      const giftLeft = g.stock == null ? null : Math.max(0, g.stock - used);
      const own = g.colours?.length ? toRows(g.colours, `${g.name}::`) : [];
      if (!own.length) sharedGiftLefts.push(giftLeft);
      groups.push({ title: g.name, used, left: giftLeft, colours: own });
      if (own.length) {
        const l = minLeft(giftLeft, sumLeft(own.map((r) => r.left)));
        if (l != null) total = (total ?? 0) + l;
      }
    }
    // Event-level colours are shared by every gift without its own colours
    // (or by all orders when gift choice is off).
    const eventColours = template?.available_colours ?? [];
    if (eventColours.length && (!gifts.length || sharedGiftLefts.length)) {
      const rows = toRows(eventColours, "");
      groups.push({
        title: gifts.length ? "Shared colours" : null,
        used: null,
        left: null,
        colours: rows,
      });
      const giftsCap = sharedGiftLefts.every((v) => v != null)
        ? sumLeft(sharedGiftLefts)
        : null;
      const l = minLeft(giftsCap, sumLeft(rows.map((r) => r.left)));
      if (l != null) total = (total ?? 0) + l;
    } else if (sharedGiftLefts.length && sharedGiftLefts.every((v) => v != null)) {
      total = (total ?? 0) + (sumLeft(sharedGiftLefts) ?? 0);
    }

    return { total: live.length, status, groups, stockLeft: total };
  }, [orders, template]);

  function flash(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 1800);
  }

  async function logActivity(
    order: Order,
    action: string,
    newStatus?: OrderStatus
  ) {
    await supabase.from("order_activity").insert({
      order_id: order.id,
      action,
      old_status: order.status,
      new_status: newStatus ?? null,
    });
  }

  async function updateStatus(o: Order, newStatus: OrderStatus, action: string) {
    const patch: Record<string, any> = { status: newStatus };
    if (newStatus === "engraving" && !o.engraving_started_at)
      patch.engraving_started_at = new Date().toISOString();
    if (newStatus === "ready") patch.ready_at = new Date().toISOString();
    if (newStatus === "collected") patch.collected_at = new Date().toISOString();
    const { error } = await supabase.from("orders").update(patch).eq("id", o.id);
    if (error) {
      flash(`Error: ${error.message}`);
      return;
    }
    await logActivity(o, action, newStatus);
  }

  // Undo Start / Ready / Collected / Issue / Cancel: back to a fresh
  // "waiting" order with no progress timestamps. The activity log keeps a
  // "reset" entry for the audit trail.
  async function resetOrder(o: Order) {
    if (!confirm(`Reset "${o.guest_name}" (${o.queue_number}) back to Waiting? This clears its start/ready/collected progress.`))
      return;
    const { error } = await supabase
      .from("orders")
      .update({
        status: "waiting",
        engraving_started_at: null,
        ready_at: null,
        collected_at: null,
      })
      .eq("id", o.id);
    if (error) {
      flash(`Error: ${error.message}`);
      return;
    }
    await logActivity(o, "reset_to_waiting", "waiting");
    flash(`“${o.guest_name}” reset to Waiting`);
  }

  async function markGiftReceived(o: Order) {
    // For single-item / no-list orders, just flip the overall flag and
    // mark every selected item (if any) as received.
    const allItems = o.gift_items_selected ?? [];
    const { error } = await supabase
      .from("orders")
      .update({
        gift_received: true,
        gift_items_received: allItems,
      })
      .eq("id", o.id);
    if (error) {
      flash(`Error: ${error.message}`);
      return;
    }
    await logActivity(o, "gift_received");
    flash(`Gift received from “${o.guest_name}”`);
  }

  // Undo a misclick: flip the gift back to "pending dropoff".
  async function unmarkGiftReceived(o: Order) {
    const { error } = await supabase
      .from("orders")
      .update({ gift_received: false, gift_items_received: [] })
      .eq("id", o.id);
    if (error) {
      flash(`Error: ${error.message}`);
      return;
    }
    await logActivity(o, "gift_received_undone");
    flash(`Gift mark undone for “${o.guest_name}”`);
  }

  // Per-item toggle for orders with multiple selected gift items.
  // The overall gift_received flag is kept in sync: true only when every
  // selected item has been received.
  async function toggleGiftItemReceived(o: Order, item: string) {
    const selected = o.gift_items_selected ?? [];
    const received = o.gift_items_received ?? [];
    const isReceived = received.includes(item);
    const nextReceived = isReceived
      ? received.filter((x) => x !== item)
      : [...received, item];
    const allReceived =
      selected.length > 0 && selected.every((s) => nextReceived.includes(s));
    const { error } = await supabase
      .from("orders")
      .update({
        gift_items_received: nextReceived,
        gift_received: allReceived,
      })
      .eq("id", o.id);
    if (error) {
      flash(`Error: ${error.message}`);
      return;
    }
    await logActivity(
      o,
      isReceived ? `gift_item_undone:${item}` : `gift_item_received:${item}`
    );
    flash(
      isReceived
        ? `Undone “${item}” for ${o.guest_name}`
        : `Received “${item}” from ${o.guest_name}`
    );
  }

  async function copyName(o: Order) {
    try {
      await navigator.clipboard.writeText(o.guest_name);
      flash(`Copied “${o.guest_name}”`);
    } catch {
      flash("Copy failed — select & copy manually");
    }
    await logActivity(o, "copy_name");
  }

  // Start = copy guest name to clipboard AND move order to "engraving".
  async function startEngraving(o: Order) {
    if (template?.gift_required && o.gift_received !== true) {
      const ok = confirm(
        `Gift not yet marked as received from "${o.guest_name}". Start engraving anyway?`
      );
      if (!ok) return;
    }
    try {
      await navigator.clipboard.writeText(o.guest_name);
      flash(`Copied “${o.guest_name}” · started`);
    } catch {
      flash("Copy failed — name not copied, but order started");
    }
    if (o.status !== "engraving") {
      await updateStatus(o, "engraving", "start_engraving");
    }
  }

  async function saveEditName() {
    if (!editing) return;
    const trimmed = editName.trim();
    if (!trimmed) return;
    const oldName = editing.guest_name;
    const { error } = await supabase
      .from("orders")
      .update({
        guest_name: trimmed,
        notes: appendNote(editing.notes, `Name edited from "${oldName}" to "${trimmed}"`),
      })
      .eq("id", editing.id);
    if (error) {
      flash(`Error: ${error.message}`);
      return;
    }
    await logActivity(editing, `name_edited:${oldName}->${trimmed}`);
    setEditing(null);
    flash("Name updated");
  }

  async function logout() {
    await fetch("/api/admin/login", { method: "DELETE" });
    window.location.href = "/admin";
  }

  return (
    <main className="min-h-screen p-4 md:p-6 pb-10">
      <GoogleFontsLoader fonts={orderFonts} />
      <header className="flex flex-wrap items-center justify-between gap-3 mb-6 pb-4 border-b border-sand/50">
        <div>
          <p className="text-[10px] tracking-[0.5em] text-mocha uppercase mb-1">
            EMBOSS · {role === "admin" ? "Admin" : "Crew"}
          </p>
          <h1 className="font-serif text-2xl md:text-3xl flex items-center gap-2.5 flex-wrap">
            Production Dashboard
            {role && (
              <span
                className={`text-[10px] font-sans font-semibold tracking-widest px-2.5 py-1 rounded-full ${
                  role === "admin"
                    ? "bg-ink text-ivory"
                    : "bg-champagne text-mocha border border-sand"
                }`}
              >
                {role.toUpperCase()}
              </span>
            )}
            {waitEstimate && (
              <span
                className="text-[11px] font-sans px-3 py-1 rounded-full bg-gold/10 text-mocha border border-gold/30"
                title={`${waitEstimate.active} order(s) in queue × ${Number(
                  template?.minutes_per_order ?? 0
                )} min each`}
              >
                ⏱ Est. wait ~{waitEstimate.minutes} min
              </span>
            )}
          </h1>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <select
            className="input !py-2 !text-sm max-w-xs disabled:opacity-60 disabled:cursor-not-allowed"
            value={eventId}
            disabled={role === "crew"}
            onChange={(e) => setEventId(e.target.value)}
          >
            {events.length === 0 && <option value="">No events</option>}
            {events.map((e) => (
              <option key={e.id} value={e.id}>
                {e.event_name} {e.status === "active" ? "· active" : ""}
              </option>
            ))}
          </select>
          {role === "admin" && (
            <Link href="/admin/events" className="btn-secondary !py-2 !text-sm">
              Manage Events
            </Link>
          )}
          <button onClick={logout} className="btn-ghost !py-2 !text-sm">
            Sign Out
          </button>
        </div>
      </header>

      <SummaryPanel summary={summary} />

      <div className="flex flex-wrap items-center gap-2 mb-4">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            className={`chip !py-1.5 !px-3 !text-xs ${filter === f.key ? "chip-active" : ""}`}
            onClick={() => setFilter(f.key)}
          >
            {FILTER_LABEL[f.key]}
            <span className={`ml-1.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
              filter === f.key ? "bg-white/20" : "bg-sand/50 text-mocha"
            }`}>{counts[f.key] ?? 0}</span>
          </button>
        ))}
        <div className="ml-auto flex items-center gap-1 text-xs text-mocha">
          <span>Filter style:</span>
          {(["header", "row"] as const).map((s) => (
            <button
              key={s}
              className={`chip !py-1 !px-2.5 !text-xs ${filterStyle === s ? "chip-active" : ""}`}
              onClick={() => setFilterStyle(s)}
            >
              {s === "header" ? "In header" : "Separate row"}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-1.5 text-xs text-mocha">
          <span>Sort by:</span>
          <select
            className={`input !py-1.5 !text-xs !w-auto ${sortBy !== "newest" ? "!border-gold" : ""}`}
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
          >
            {SORT_OPTIONS.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <input
          className="input !py-2 !text-sm max-w-[200px]"
          placeholder="Search name or #"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div className="overflow-x-auto card">
        <table className="w-full text-sm">
          <thead className="bg-ivory sticky top-0 z-10">
            <tr className="text-left text-mocha uppercase text-[10px] tracking-[0.07em] border-b border-sand/60">
              {filterStyle === "header" ? (
                columns.map((c) => (
                  <HeaderFilter
                    key={c.key}
                    label={c.label}
                    title={c.title}
                    value={colFilters[c.key]}
                    options={c.select ? colOptions[c.key] : undefined}
                    optionLabel={c.optionLabel}
                    onChange={(v) => setColFilter(c.key, v)}
                    extra={
                      c.key === "guest" ? (
                        <LengthFilter
                          value={colFilters.guest_len}
                          options={colOptions.guest_len}
                          onChange={(v) => setColFilter("guest_len", v)}
                        />
                      ) : undefined
                    }
                  />
                ))
              ) : (
                columns.map((c) => (
                  <th key={c.key} className="px-4 py-3 font-semibold" title={c.title}>
                    {c.label}
                  </th>
                ))
              )}
              <th className="px-4 py-3 text-right font-semibold">
                {filterStyle === "header" && hasColFilters ? (
                  <button
                    className="normal-case tracking-normal text-xs text-gold hover:underline"
                    onClick={() => setColFilters({})}
                  >
                    Clear filters
                  </button>
                ) : (
                  "Actions"
                )}
              </th>
            </tr>
            {filterStyle === "row" && (
            <tr className="border-b border-sand/60 normal-case">
              <th className="px-2 py-2">
                <ColText value={colFilters.queue} onChange={(v) => setColFilter("queue", v)} />
              </th>
              <th className="px-2 py-2">
                <div className="flex gap-1">
                  <ColText value={colFilters.guest} onChange={(v) => setColFilter("guest", v)} />
                  <ColSelect
                    value={colFilters.guest_len}
                    options={colOptions.guest_len}
                    label={lengthLabel}
                    allLabel="Any length"
                    onChange={(v) => setColFilter("guest_len", v)}
                  />
                </div>
              </th>
              {template?.guest_id_required && (
                <th className="px-2 py-2">
                  <ColText value={colFilters.guest_id} onChange={(v) => setColFilter("guest_id", v)} />
                </th>
              )}
              {template?.gift_choice_enabled && (
                <th className="px-2 py-2">
                  <ColSelect value={colFilters.chosen_gift} options={colOptions.chosen_gift} onChange={(v) => setColFilter("chosen_gift", v)} />
                </th>
              )}
              <th className="px-2 py-2">
                <ColSelect value={colFilters.font} options={colOptions.font} onChange={(v) => setColFilter("font", v)} />
              </th>
              <th className="px-2 py-2">
                <ColSelect value={colFilters.colour} options={colOptions.colour} onChange={(v) => setColFilter("colour", v)} />
              </th>
              {hasFinishes && (
                <th className="px-2 py-2">
                  <ColSelect value={colFilters.finish} options={colOptions.finish} onChange={(v) => setColFilter("finish", v)} />
                </th>
              )}
              <th className="px-2 py-2">
                <ColSelect
                  value={colFilters.status}
                  options={colOptions.status}
                  label={(v) => STATUS_LABEL[v as OrderStatus] ?? v}
                  onChange={(v) => setColFilter("status", v)}
                />
              </th>
              {template?.gift_required && (
                <th className="px-2 py-2">
                  <ColSelect
                    value={colFilters.gift_drop}
                    options={colOptions.gift_drop}
                    label={(v) => (v === "received" ? "Received" : "Pending")}
                    onChange={(v) => setColFilter("gift_drop", v)}
                  />
                </th>
              )}
              <th className="px-2 py-2">
                <ColSelect
                  value={colFilters.created}
                  options={colOptions.created}
                  label={(v) => `${v}–${v.slice(0, 2)}:59`}
                  onChange={(v) => setColFilter("created", v)}
                />
              </th>
              <th className="px-2 py-2">
                <ColText value={colFilters.notes} onChange={(v) => setColFilter("notes", v)} />
              </th>
              <th className="px-2 py-2 text-right">
                {hasColFilters && (
                  <button className="btn-ghost !py-1 !px-2 !text-xs" onClick={() => setColFilters({})}>
                    Clear filters
                  </button>
                )}
              </th>
            </tr>
            )}
          </thead>
          <tbody>
            {filtered.length === 0 && (
              <tr>
                <td colSpan={8 + (template?.gift_required ? 1 : 0) + (template?.guest_id_required ? 1 : 0) + (template?.gift_choice_enabled ? 1 : 0) + (hasFinishes ? 1 : 0)} className="text-center py-16 text-mocha">
                  <p className="font-serif text-xl mb-1">No orders</p>
                  <p className="text-sm text-mocha/60">Matching orders will appear here.</p>
                </td>
              </tr>
            )}
            {filtered.map((o) => (
              <tr key={o.id} className={`border-t border-sand/30 hover:bg-champagne/10 transition-colors duration-100 ${highlightedRow === o.id ? 'animate-highlight' : ''}`}>
                <td className="px-4 py-3 font-serif text-xl tabular-nums">{o.queue_number}</td>
                <td className="px-4 py-3 text-ink">
                  <div className="font-semibold">{o.guest_name}</div>
                  {o.guest_name2 && (
                    <div className="text-xs text-mocha mt-0.5">
                      <span className="text-mocha/50 mr-1">+</span>{o.guest_name2}
                    </div>
                  )}
                </td>
                {template?.guest_id_required && (
                  <td className="px-4 py-3 font-semibold tabular-nums">{o.guest_id ?? "—"}</td>
                )}
                {template?.gift_choice_enabled && (
                  <td className="px-4 py-3 font-semibold text-ink">
                    {o.chosen_gift ?? <span className="text-mocha/40">—</span>}
                  </td>
                )}
                <td className="px-4 py-3">
                  {o.selected_font ? (
                    <span
                      className={`text-base leading-tight ${fontClassFor(o.selected_font)}`}
                      style={fontStyleFor(o.selected_font)}
                      title={fontDisplayName(o.selected_font)}
                    >
                      {fontDisplayName(o.selected_font)}
                    </span>
                  ) : (
                    <span className="text-mocha/40">—</span>
                  )}
                </td>
                <td className="px-4 py-3 text-sm text-mocha">{o.selected_colour ? parseColour(o.selected_colour).name : <span className="text-mocha/40">—</span>}</td>
                {hasFinishes && (
                  <td className="px-4 py-3 text-sm font-semibold text-ink">
                    {o.text_finish
                      ? template?.text_finishes?.find((f) => f.value === o.text_finish)?.label?.trim() ||
                        finishLabel(o.text_finish)
                      : <span className="text-mocha/40 font-normal">—</span>}
                  </td>
                )}
                <td className="px-4 py-3">
                  <span
                    className={`badge ${
                      STATUS_BADGE[o.status as OrderStatus]
                    }`}
                  >
                    {STATUS_LABEL[o.status as OrderStatus]}
                  </span>
                </td>
                {template?.gift_required && (
                  <td className="px-4 py-3">
                    <GiftCell
                      order={o}
                      onMarkAll={markGiftReceived}
                      onUnmarkAll={unmarkGiftReceived}
                      onToggleItem={toggleGiftItemReceived}
                    />
                  </td>
                )}
                <td className="px-4 py-3 text-xs text-mocha tabular-nums">{formatTime(o.created_at)}</td>
                <td className="px-4 py-3 max-w-[180px] truncate text-xs text-mocha" title={o.notes ?? ""}>
                  {o.notes ?? ""}
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-col items-end gap-2">
                    {/* Primary workflow actions */}
                    <div className="flex flex-wrap gap-1.5 justify-end">
                      <ActionButton
                        label="Start"
                        active={o.status === "engraving"}
                        variant="blue"
                        onClick={() => startEngraving(o)}
                        title="Copy name to clipboard and start engraving"
                      />
                      <ActionButton
                        label="Ready"
                        active={o.status === "ready"}
                        variant="emerald"
                        onClick={() => updateStatus(o, "ready", "mark_ready")}
                      />
                      <ActionButton
                        label="Collected"
                        active={o.status === "collected"}
                        variant="stone"
                        onClick={() => updateStatus(o, "collected", "mark_collected")}
                      />
                      {/* More actions toggle */}
                      <button
                        className={`btn btn-xs ${expandedActions === o.id ? 'bg-champagne/50 border-champagne' : 'btn-secondary'}`}
                        onClick={() => setExpandedActions(expandedActions === o.id ? null : o.id)}
                        title="More actions"
                      >
                        {expandedActions === o.id ? 'Less' : 'More'}
                        <svg className={`w-3 h-3 ml-1 transition-transform ${expandedActions === o.id ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 12 12" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M2 4l4 4 4-4" />
                        </svg>
                      </button>
                    </div>
                    
                    {/* Expanded secondary actions */}
                    {expandedActions === o.id && (
                      <div className="flex flex-wrap gap-1.5 justify-end animate-fade-in pt-1 border-t border-sand/40">
                        <button
                          className="btn btn-xs btn-secondary"
                          onClick={() => copyName(o)}
                          title="Copy name to clipboard"
                        >
                          Copy Name
                        </button>
                        {o.status !== "waiting" && (
                          <button
                            className="btn btn-xs btn-secondary"
                            onClick={() => resetOrder(o)}
                            title="Undo Start/Ready/Collected — back to Waiting"
                          >
                            ↺ Reset to Waiting
                          </button>
                        )}
                        <button
                          className="btn btn-xs bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100"
                          onClick={() => updateStatus(o, "issue", "mark_issue")}
                        >
                          Mark Issue
                        </button>
                        <button
                          className="btn btn-xs btn-ghost"
                          onClick={() => {
                            setEditing(o);
                            setEditName(o.guest_name);
                          }}
                        >
                          Edit Name
                        </button>
                        {o.status !== "cancelled" && (
                          <button
                            className="btn btn-xs text-red-600 hover:bg-red-50"
                            onClick={() => {
                              if (confirm("Cancel this order?"))
                                updateStatus(o, "cancelled", "cancel");
                            }}
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {eventId && (
        <p className="text-[11px] text-mocha/60 mt-4 flex flex-wrap gap-x-3 gap-y-1">
          <span>
            Collection:{" "}
            <Link className="underline hover:text-ink transition-colors" href={`/collection/${eventId}`}>
              /collection/{eventId}
            </Link>
          </span>
          <span>·</span>
          <span>
            Guest iPad:{" "}
            <Link className="underline hover:text-ink transition-colors" href={`/event/${eventId}`}>
              /event/{eventId}
            </Link>
          </span>
        </p>
      )}

      {editing && (
        <div className="fixed inset-0 bg-ink/50 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="card max-w-md w-full p-8 shadow-card">
            <h2 className="font-serif text-2xl mb-1">Edit Name</h2>
            <p className="text-mocha text-sm mb-5">Queue <strong>{editing.queue_number}</strong></p>
            <div className="border-t border-sand/50 mb-5" />
            <label className="label">Guest Name</label>
            <input
              className="input text-lg"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              autoFocus
            />
            <div className="flex gap-3 mt-6">
              <button className="btn-secondary flex-1" onClick={() => setEditing(null)}>
                Cancel
              </button>
              <button className="btn-primary flex-1" onClick={saveEditName}>
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 bg-ink text-ivory px-5 py-3 rounded-full shadow-card z-50 text-sm font-medium tracking-wide animate-fade-up">
          {toast}
        </div>
      )}
    </main>
  );
}

function appendNote(existing: string | null, line: string) {
  const ts = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const entry = `[${ts}] ${line}`;
  return existing ? `${existing}\n${entry}` : entry;
}

function GiftCell({
  order,
  onMarkAll,
  onUnmarkAll,
  onToggleItem,
}: {
  order: Order;
  onMarkAll: (o: Order) => void;
  onUnmarkAll: (o: Order) => void;
  onToggleItem: (o: Order, item: string) => void;
}) {
  const selected = order.gift_items_selected ?? [];
  const received = order.gift_items_received ?? [];

  // Single-item / no-list orders: keep the simple Pending ↔ Received toggle.
  if (selected.length < 2) {
    const itemLabel = selected[0] ?? null;
    return (
      <div className="flex flex-col items-start gap-1">
        {order.gift_received === true ? (
          <button
            className="badge bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 cursor-pointer transition-colors"
            onClick={() => {
              if (
                confirm(
                  `Undo gift received for "${order.guest_name}"? This sets it back to pending.`
                )
              ) {
                onUnmarkAll(order);
              }
            }}
            title="Click to undo (in case of misclick)"
          >
            ✓ Received{itemLabel ? `: ${itemLabel}` : ""}
          </button>
        ) : (
          <button
            className="btn btn-xs bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100"
            onClick={() => onMarkAll(order)}
            title="Mark gift as received from guest"
          >
            {itemLabel
              ? `Pending: ${itemLabel} → Mark received`
              : "Pending → Mark received"}
          </button>
        )}
      </div>
    );
  }

  // Multi-item: one toggle per gift item.
  return (
    <div className="flex flex-col items-start gap-1 min-w-[10rem]">
      {selected.map((item) => {
        const isReceived = received.includes(item);
        return (
          <button
            key={item}
            onClick={() => {
              if (isReceived) {
                if (
                  !confirm(
                    `Undo "${item}" received for ${order.guest_name}? This sets it back to pending.`
                  )
                )
                  return;
              }
              onToggleItem(order, item);
            }}
            className={`btn btn-xs w-full justify-start text-left transition-colors ${
              isReceived
                ? "bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100"
                : "bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100"
            }`}
            title={
              isReceived
                ? "Click to undo (in case of misclick)"
                : "Click to mark this item as received"
            }
          >
            <span className="mr-1">{isReceived ? "✓" : "○"}</span>
            <span className="truncate">{item}</span>
          </button>
        );
      })}
    </div>
  );
}

const colFilterClass =
  "w-full min-w-[5rem] rounded-md border bg-white px-2 py-1 text-xs font-normal text-ink focus:outline-none focus:border-gold";

function ColText({ value, onChange }: { value?: string; onChange: (v: string) => void }) {
  return (
    <input
      className={`${colFilterClass} ${value ? "border-gold" : "border-sand"}`}
      placeholder="Filter…"
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function ColSelect({
  value,
  options,
  onChange,
  label = (v) => v,
  allLabel = "All",
}: {
  value?: string;
  options: string[];
  onChange: (v: string) => void;
  label?: (v: string) => string;
  allLabel?: string;
}) {
  return (
    <select
      className={`${colFilterClass} ${value ? "border-gold" : "border-sand"}`}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{allLabel}</option>
      {options.map((o) => (
        <option key={o} value={o}>
          {label(o)}
        </option>
      ))}
    </select>
  );
}

const lengthLabel = (v: string) => `${v} character${v === "1" ? "" : "s"}`;

// Compact name-length dropdown shown beside the Guest header.
function LengthFilter({
  value,
  options,
  onChange,
}: {
  value?: string;
  options: string[];
  onChange: (v: string) => void;
}) {
  return (
    <span
      className={`relative inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 normal-case tracking-normal font-normal border ${
        value ? "border-gold bg-gold/15 text-ink" : "border-sand text-mocha"
      }`}
      title="Filter by number of characters in the name"
    >
      {value ? lengthLabel(value) : "# chars"}
      <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 12 12" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M2 4l4 4 4-4" />
      </svg>
      <select
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
        aria-label="Filter by name length"
      >
        <option value="">Any length</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {lengthLabel(o)}
          </option>
        ))}
      </select>
    </span>
  );
}

// Column header that doubles as its filter. Dropdown columns overlay an
// invisible native <select> on the label (opens the OS picker on iPad);
// text columns turn into an input when tapped.
function HeaderFilter({
  label,
  title,
  value,
  options,
  optionLabel = (v) => v,
  onChange,
  extra,
}: {
  label: string;
  title?: string;
  value?: string;
  options?: string[];
  optionLabel?: (v: string) => string;
  onChange: (v: string) => void;
  extra?: React.ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const active = !!value;
  const chevron = (
    <svg className="w-2.5 h-2.5 shrink-0" fill="none" viewBox="0 0 12 12" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M2 4l4 4 4-4" />
    </svg>
  );
  const labelEl = (
    <span className={`inline-flex items-center gap-1 ${active ? "text-gold" : ""}`}>
      {label}
      {active && (
        <span className="normal-case tracking-normal font-normal text-ink bg-gold/15 rounded px-1.5 py-0.5 max-w-[8rem] truncate">
          {options ? optionLabel(value!) : value}
        </span>
      )}
      {chevron}
    </span>
  );

  if (options) {
    return (
      <th className="px-4 py-3 font-semibold relative" title={title}>
        {labelEl}
        <select
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value)}
          aria-label={`Filter ${label}`}
        >
          <option value="">All</option>
          {options.map((o) => (
            <option key={o} value={o}>
              {optionLabel(o)}
            </option>
          ))}
        </select>
      </th>
    );
  }

  return (
    <th className="px-4 py-3 font-semibold" title={title}>
      <div className="flex items-center gap-2">
      {editing || active ? (
        <input
          autoFocus={editing}
          className="w-full min-w-[5rem] rounded-md border border-gold bg-white px-2 py-0.5 text-xs font-normal normal-case tracking-normal text-ink focus:outline-none"
          placeholder={label}
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => setEditing(false)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              onChange("");
              setEditing(false);
            }
          }}
        />
      ) : (
        <button
          type="button"
          className="uppercase tracking-[0.07em] font-semibold"
          onClick={() => setEditing(true)}
        >
          {labelEl}
        </button>
      )}
      {extra}
      </div>
    </th>
  );
}

interface StockRow {
  name: string;
  hex: string;
  used: number;
  left: number | null; // null = unlimited
}

interface StockGroup {
  title: string | null;
  used: number | null;
  left: number | null;
  colours: StockRow[];
}

function SummaryPanel({
  summary,
}: {
  summary: {
    total: number;
    status: Record<string, number>;
    groups: StockGroup[];
    stockLeft: number | null;
  };
}) {
  const s = summary.status;
  const tiles = [
    { label: "Total orders", value: summary.total, tone: "text-ink" },
    { label: "Not yet processed", value: s.waiting ?? 0, tone: "text-amber-700" },
    { label: "Ready", value: s.ready ?? 0, tone: "text-emerald-700" },
    {
      label: "Stock left",
      value: summary.stockLeft ?? "∞",
      tone: summary.stockLeft === 0 ? "text-red-700" : "text-ink",
    },
  ];
  const leftLabel = (left: number | null, used: number) =>
    left == null ? `${used} ordered` : `${left} left`;
  const leftTone = (left: number | null) =>
    left === 0 ? "text-red-700" : left != null && left <= 5 ? "text-amber-700" : "text-mocha";

  return (
    <section className="mb-5 space-y-3">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {tiles.map((t) => (
          <div key={t.label} className="card px-4 py-3">
            <p className="text-[10px] uppercase tracking-[0.12em] text-mocha">{t.label}</p>
            <p className={`font-serif text-3xl tabular-nums mt-1 ${t.tone}`}>{t.value}</p>
          </div>
        ))}
      </div>
      <p className="text-xs text-mocha">
        Engraving {s.engraving ?? 0} · Collected {s.collected ?? 0} · Issue {s.issue ?? 0}
        <span className="text-mocha/60"> — cancelled orders are excluded</span>
      </p>
      {summary.groups.some((g) => g.colours.length || g.left != null) && (
        <div className="card px-4 py-3 space-y-3">
          {summary.groups.map((g, i) => (
            <div key={g.title ?? i}>
              {g.title && (
                <p className="text-sm font-semibold text-ink mb-1.5">
                  {g.title}
                  {g.used != null && (
                    <span className={`ml-2 text-xs font-normal ${leftTone(g.left)}`}>
                      {leftLabel(g.left, g.used)}
                      {g.left != null && ` · ${g.used} ordered`}
                    </span>
                  )}
                </p>
              )}
              {g.colours.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {g.colours.map((c) => (
                    <span
                      key={c.name}
                      className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full border border-sand bg-white"
                      title={`${c.used} ordered${c.left != null ? `, ${c.left} left` : ""}`}
                    >
                      <span
                        className="w-3 h-3 rounded-full border border-black/10"
                        style={{ backgroundColor: c.hex }}
                      />
                      <span className="text-ink">{c.name}</span>
                      <span className={`font-semibold tabular-nums ${leftTone(c.left)}`}>
                        {leftLabel(c.left, c.used)}
                      </span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

interface ActionButtonProps {
  label: string;
  active: boolean;
  variant: "blue" | "emerald" | "stone";
  onClick: () => void;
  title?: string;
}

function ActionButton({ label, active, variant, onClick, title }: ActionButtonProps) {
  const variantStyles = {
    blue: active
      ? "bg-blue-200 text-blue-800 border border-blue-300 cursor-default"
      : "bg-blue-600 text-white hover:bg-blue-700 shadow-sm",
    emerald: active
      ? "bg-emerald-200 text-emerald-800 border border-emerald-300 cursor-default"
      : "bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm",
    stone: active
      ? "bg-stone-300 text-stone-700 border border-stone-400 cursor-default"
      : "bg-stone-700 text-white hover:bg-stone-800 shadow-sm",
  };

  return (
    <button
      className={`btn btn-xs font-semibold transition-all duration-150 ${variantStyles[variant]}`}
      disabled={active}
      onClick={onClick}
      title={title}
    >
      {active ? (
        <span className="flex items-center gap-1">
          <svg className="w-3 h-3" fill="none" viewBox="0 0 12 12" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M3 6l2 2 4-4" />
          </svg>
          {label}
        </span>
      ) : (
        label
      )}
    </button>
  );
}
