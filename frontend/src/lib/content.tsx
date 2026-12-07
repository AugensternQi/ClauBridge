import { useQuery } from "@tanstack/react-query";
import { Fragment, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { type PublicConfig, useConfig } from "../components/brand";
import { api } from "./api";
import { useAuth } from "./auth";

/** Owner-editable site content (see the backend's content_defaults registry). */
export type SiteContent = Record<string, any>;
export type ContentMeta = Record<string, { version: number; published_at: string | null; draft: boolean }>;
type Bundle = { content: SiteContent; meta: ContentMeta };

const PREVIEW_KEY = "claubridge:cms-preview";

/** Preview mode is switched on by opening any public page with ?cms_preview=1 (owners only). */
export function previewRequested(): boolean {
  if (typeof window === "undefined") return false;
  const sp = new URLSearchParams(window.location.search);
  if (sp.get("cms_preview") === "1") sessionStorage.setItem(PREVIEW_KEY, "1");
  if (sp.get("cms_preview") === "0") sessionStorage.removeItem(PREVIEW_KEY);
  return sessionStorage.getItem(PREVIEW_KEY) === "1";
}

export function exitPreview() {
  sessionStorage.removeItem(PREVIEW_KEY);
  const url = new URL(window.location.href);
  url.searchParams.delete("cms_preview");
  window.location.replace(url.toString());
}

export function useContentPreview(): boolean {
  const { can } = useAuth();
  return previewRequested() && can("content.manage");
}

export function useSiteContent() {
  const preview = useContentPreview();
  return useQuery({
    queryKey: ["site-content", preview],
    queryFn: () => api<Bundle>(preview ? "/api/admin/content/preview" : "/api/public/content"),
    staleTime: preview ? 0 : 60_000,
  });
}

/** One document, or undefined while loading. */
export function useDoc<T = any>(key: string): T | undefined {
  return useSiteContent().data?.content[key] as T | undefined;
}

/** Values for {placeholders} in site copy, taken from the live settings. */
export function contentVars(cfg: PublicConfig | undefined): Record<string, string> {
  return {
    site_name: cfg?.site_name ?? "ClauBridge",
    support_hours: cfg?.support_hours ?? "",
    support_email: cfg?.support_email ?? "",
    refund_days: String(cfg?.refund_window_days ?? 3),
    reminder_days: (cfg?.reminder_days ?? [7, 3, 1]).join(" / "),
    planned_suffix: cfg?.product_claims_verified ? "" : "（当前为产品规划，正式规格以开售公告为准。）",
  };
}

export function fill(text: string | undefined | null, vars: Record<string, string>): string {
  return (text ?? "").replace(/\{([a-z_]+)\}/g, (m, k) => (k in vars ? vars[k] : m));
}

/** Fills placeholders using the current site settings. */
export function useFill() {
  const cfg = useConfig().data;
  const vars = contentVars(cfg);
  return (t: string | undefined | null) => fill(t, vars);
}

/** Text with author line breaks ("\n") rendered as <br />. */
export function Lines({ text }: { text: string }) {
  const parts = text.split("\n");
  return <>{parts.map((p, i) => <Fragment key={i}>{i > 0 && <br />}{p}</Fragment>)}</>;
}

/** A link from content: internal paths stay in the SPA, https links open in a new tab. */
export function ContentLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  if (href.startsWith("/") && !href.startsWith("//")) return <Link to={href} className={className}>{children}</Link>;
  if (href.startsWith("https://")) return <a href={href} className={className} target="_blank" rel="noopener noreferrer">{children}</a>;
  return <>{children}</>;
}

/** Inline markup: **bold** and [label](href). Everything else is plain text (no HTML is ever injected). */
function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|\[([^\]\n]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] !== undefined) out.push(<strong key={`${keyBase}-${i++}`}>{m[1]}</strong>);
    else out.push(<ContentLink key={`${keyBase}-${i++}`} href={m[3]} className="linkish">{m[2]}</ContentLink>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** One line of copy with **bold** and [label](/path) links. */
export function Inline({ text }: { text: string }) {
  return <>{inline(text, "i")}</>;
}

/** Legal-document markup: "## " heading, "- " list items, blank line between paragraphs. */
export function Markup({ text }: { text: string }) {
  const blocks = text.replace(/\r\n/g, "\n").split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  return (
    <>
      {blocks.map((b, bi) => {
        const lines = b.split("\n");
        if (lines.length === 1 && b.startsWith("## ")) return <h2 key={bi}>{inline(b.slice(3), `h${bi}`)}</h2>;
        if (lines.every((l) => l.startsWith("- "))) {
          return <ul key={bi}>{lines.map((l, li) => <li key={li}>{inline(l.slice(2), `l${bi}-${li}`)}</li>)}</ul>;
        }
        // A heading directly followed by text without a blank line.
        if (lines[0].startsWith("## ")) {
          return <Fragment key={bi}><h2>{inline(lines[0].slice(3), `h${bi}`)}</h2><Markup text={lines.slice(1).join("\n")} /></Fragment>;
        }
        return <p key={bi}>{lines.map((l, li) => <Fragment key={li}>{li > 0 && <br />}{inline(l, `p${bi}-${li}`)}</Fragment>)}</p>;
      })}
    </>
  );
}

export const mediaUrl = (id: number | null | undefined) => (id ? `/api/public/media/${id}` : null);
