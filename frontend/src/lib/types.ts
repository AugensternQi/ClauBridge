export type Service = {
  status: string; provider: string; simulated: boolean;
  node: { code: string; name: string; region: string; status: string } | null;
  has_credential: boolean; credential_rotated_at: string | null; terminated_at: string | null;
  last_error?: string | null; external_ref?: string | null;
};

export type Subscription = {
  id: number; sub_no: string; label: string | null; status: string; grant_type?: "complimentary" | "offline_purchase" | "compensation" | null;
  plan: { id: number; name: string; period_months: number; price_cents: number };
  started_at: string; current_period_end: string; days_left: number; hours_left: number;
  renewal_reminders: boolean; suspended_reason: string | null; cancelled_at: string | null; expired_at: string | null;
  service: Service | null; is_demo: boolean;
  user?: { id: number; email: string; display_name: string };
};

export type Payment = { id: number; provider: string; provider_txn_id: string; amount_cents: number; status: string; note: string | null; created_at: string };
export type Refund = { id: number; refund_no: string; amount_cents: number; reason: string; status: string; terminate_subscription: boolean; created_at: string; order_id: number };

export type Order = {
  id: number; order_no: string; kind: "new" | "renewal"; status: string; amount_cents: number; refunded_cents: number;
  price_type: "regular" | "intro" | "launch_promo" | "campaign" | "manual"; regular_price_cents: number | null;
  currency: string; period_months: number; plan_name: string; plan_id: number; subscription_id: number | null;
  payment_method: string | null; created_at: string; expires_at: string; paid_at: string | null; customer_note: string | null;
  is_demo: boolean; seconds_to_expiry: number;
  cancelled_at?: string | null; cancel_reason?: string | null; created_by_staff?: boolean; manual_price_reason?: string | null;
  payments?: Payment[]; refunds?: Refund[];
  user?: { id: number; email: string; display_name: string };
};

export type SubEvent = { id: number; event: string; detail: any; created_at: string; by_staff: boolean; actor?: string | null };

export type Notification = { id: number; kind: string; title: string; body: string; link: string | null; read: boolean; created_at: string };

export type TicketMsg = { id: number; body: string; is_internal: boolean; created_at: string; from_staff: boolean; author_name: string };
export type Ticket = {
  id: number; ticket_no: string; subject: string; category: string; priority: string; status: string;
  subscription_id: number | null; order_id: number | null; created_at: string; updated_at: string;
  last_customer_message_at: string | null; last_staff_message_at: string | null;
  messages?: TicketMsg[];
  user?: { id: number; email: string; display_name: string };
  assignee?: { id: number; display_name: string } | null;
  is_demo?: boolean;
};

export type Announcement = { id: number; title: string; body: string; level: string; is_published: boolean; show_on_status_page: boolean;
  starts_at: string | null; ends_at: string | null; resolved_at: string | null; created_at: string; notified_at?: string | null;
  state?: "draft" | "scheduled" | "live" | "expired"; notify_on_publish?: boolean; updated_at?: string };

export type Paged<T> = { items: T[]; total: number; page: number; page_size: number };
