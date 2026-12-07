import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Button, Callout, ConfirmDialog, ErrorState, Field, LoadingBlock, Modal, PageHead, errMsg, useToast } from "../../components/ui";
import { useConfig } from "../../components/brand";
import { ApiError, api, del, post, put } from "../../lib/api";
import { dateTime } from "../../lib/format";
import { Markup, contentVars, fill } from "../../lib/content";

/* ------------------------------------------------------------------ types (mirror backend content_defaults) */
type FieldSpec = {
  name: string; label: string; type: "text" | "textarea" | "markup" | "image" | "bool" | "list" | "strings" | "choice";
  max?: number; hint?: string | null; optional?: boolean; item?: FieldSpec[]; max_items?: number; min_items?: number;
  choices?: Record<string, string>;
};
type Version = { id: number; version: number; status: "draft" | "published" | "superseded"; note: string | null; created_at: string;
  updated_at: string | null; published_at: string | null; created_by: string | null; published_by: string | null };
type Detail = { key: string; label: string; group: string; help: string | null; fields: FieldSpec[]; vars: string[];
  default: any; published: any | null; draft: any | null; versions: Version[] };
type Item = { key: string; group: string; label: string; published_version: number; published_at: string | null; has_draft: boolean; draft_updated_at: string | null };
type Media = { id: number; filename: string; content_type: string; size: number; width: number | null; height: number | null; url: string; created_at: string; used_by: string[] };

const STATUS: Record<Version["status"], [string, string]> = { draft: ["草稿", "amber"], published: ["当前发布", "green"], superseded: ["历史版本", ""] };
const MEDIA_TAB = "__media";

function previewPath(key: string): string | null {
  if (key.startsWith("legal.")) return `/legal/${key.slice(6)}?cms_preview=1`;
  if (key.startsWith("home.") || key.startsWith("site.")) return `/?cms_preview=1`;
  return null;
}

/* ------------------------------------------------------------------ page */
export default function ContentManager() {
  const [sp, setSp] = useSearchParams();
  const q = useQuery({ queryKey: ["cms-items"], queryFn: () => api<{ groups: Record<string, string>; items: Item[] }>("/api/admin/content") });
  const current = sp.get("key") ?? "home.hero";
  const select = (k: string) => setSp({ key: k }, { replace: true });
  return (
    <>
      <PageHead title="内容管理" desc="编辑官网文案、图片、法律文本与邮件模板。保存为草稿后可预览，发布后立即对客户生效，无需重新部署。每次发布都会保留历史版本，可随时恢复。" />
      {q.isLoading && <div className="card"><LoadingBlock rows={6} /></div>}
      {q.isError && <div className="card"><ErrorState error={q.error} /></div>}
      {q.data && (
        <div className="cms-layout">
          <nav className="card cms-nav" aria-label="内容列表" style={{ padding: "6px 6px 12px" }}>
            {Object.entries(q.data.groups).map(([g, gl]) => (
              <div key={g}>
                <h4>{gl}</h4>
                {q.data!.items.filter((i) => i.group === g).map((i) => (
                  <button key={i.key} type="button" aria-current={current === i.key} onClick={() => select(i.key)}>
                    <span>{i.label}</span>
                    <span className="row" style={{ ["--gap" as any]: "4px" }}>
                      {i.has_draft && <span className="badge amber">草稿</span>}
                      <span className="tiny muted num">{i.published_version ? `v${i.published_version}` : "默认"}</span>
                    </span>
                  </button>
                ))}
              </div>
            ))}
            <h4>素材</h4>
            <button type="button" aria-current={current === MEDIA_TAB} onClick={() => select(MEDIA_TAB)}><span>图片库</span></button>
            <h4>其他位置</h4>
            <Link className="small linkish" style={{ display: "block", padding: "4px 14px" }} to="/admin/plans">产品描述与权益 →</Link>
            <Link className="small linkish" style={{ display: "block", padding: "4px 14px" }} to="/admin/settings">站点名称、客服与邮箱 →</Link>
          </nav>
          <div>{current === MEDIA_TAB ? <MediaLibrary /> : <Editor key={current} contentKey={current} onChanged={() => q.refetch()} />}</div>
        </div>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ editor */
function Editor({ contentKey, onChanged }: { contentKey: string; onChanged: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const cfg = useConfig().data;
  const q = useQuery({ queryKey: ["cms", contentKey], queryFn: () => api<Detail>(`/api/admin/content/${contentKey}`) });
  const [data, setData] = useState<any>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [confirm, setConfirm] = useState<null | "publish" | "discard" | { rollback: number }>(null);
  const [viewing, setViewing] = useState<{ version: number; data: any } | null>(null);
  const [emailPreview, setEmailPreview] = useState(false);
  const d = q.data;
  const base = d ? (d.draft ?? d.published ?? d.default) : null;
  useEffect(() => { if (d) { setData(structuredClone(d.draft ?? d.published ?? d.default)); setNote(""); setErr(""); } }, [d]);
  const dirty = useMemo(() => data !== null && JSON.stringify(data) !== JSON.stringify(base), [data, base]);

  if (q.isLoading || !d || data === null) return <div className="card"><LoadingBlock rows={8} /></div>;
  const refresh = (next: Detail) => { qc.setQueryData(["cms", contentKey], next); qc.invalidateQueries({ queryKey: ["site-content"] }); onChanged(); };
  const run = async (fn: () => Promise<Detail>, ok: string) => {
    setBusy(true); setErr("");
    try { refresh(await fn()); toast(ok); return true; } catch (e) { setErr(errMsg(e)); return false; } finally { setBusy(false); }
  };
  const saveDraft = () => run(() => put<Detail>(`/api/admin/content/${contentKey}/draft`, { data, note: note.trim() || null }), "草稿已保存");
  const preview = async () => {
    const path = previewPath(contentKey);
    if (dirty && !(await saveDraft())) return;
    if (path) window.open(path, "_blank", "noopener");
    else setEmailPreview(true);
  };
  const publish = async () => {
    if (dirty && !(await saveDraft())) throw new ApiError(400, "save_failed", "保存草稿失败，请检查表单");
    const ok = await run(() => post<Detail>(`/api/admin/content/${contentKey}/publish`), "已发布，客户现在看到的是新内容");
    if (!ok) throw new ApiError(400, "publish_failed", "发布失败");
  };
  const pub = d.versions.find((v) => v.status === "published");
  const isLegal = d.group === "legal";

  return (
    <div className="stack" style={{ ["--gap" as any]: "20px" }}>
      <div className="card">
        <div className="card-head">
          <div>
            <h3>{d.label}</h3>
            <div className="tiny muted" style={{ marginTop: 4 }}>
              {pub ? <>当前发布 v{pub.version} · {dateTime(pub.published_at)}{pub.published_by && ` · ${pub.published_by}`}</> : "当前显示默认内容（尚未发布过自定义版本）"}
              {d.draft && <> · <span style={{ color: "var(--ochre)" }}>有未发布的草稿</span></>}
              {dirty && <> · <strong>有未保存的修改</strong></>}
            </div>
          </div>
          <div className="row wrap" style={{ ["--gap" as any]: "6px" }}>
            <Button size="sm" variant="ghost" onClick={preview} disabled={busy}>{previewPath(contentKey) ? "预览" : "预览邮件"}</Button>
            <Button size="sm" onClick={saveDraft} loading={busy} disabled={!dirty}>保存草稿</Button>
            <Button size="sm" variant="primary" onClick={() => setConfirm("publish")} disabled={busy || (!dirty && !d.draft)}>发布</Button>
          </div>
        </div>
        <div className="card-body stack">
          {d.help && <Callout tone="info">{d.help}</Callout>}
          {isLegal && <Callout tone="warn">法律文本的每个已发布版本都会永久保留在版本历史中。发布新版本后，页面显示的“最近更新”日期会自动变为发布日期。重大变更请同时通过公告或邮件告知客户。</Callout>}
          {d.vars.length > 0 && <div className="tiny muted">可用占位符：{d.vars.map((v) => <code key={v} style={{ marginRight: 6 }}>{`{${v}}`}</code>)}</div>}
          {d.fields.map((f) => <FieldEditor key={f.name} spec={f} value={data[f.name]} onChange={(v) => setData({ ...data, [f.name]: v })} />)}
          {isLegal && <details><summary className="small linkish" style={{ cursor: "pointer" }}>查看正文排版效果</summary>
            <article className="prose" style={{ marginTop: 12, padding: 16, border: "1px solid var(--line)", borderRadius: 12 }}><Markup text={fill(data.body, contentVars(cfg))} /></article></details>}
          <Field label="版本说明（可选）" hint="例如：更新退款时限；会显示在版本历史中"><input className="input" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} /></Field>
          {err && <Callout tone="danger">{err}</Callout>}
          <div className="row wrap" style={{ ["--gap" as any]: "6px" }}>
            {dirty && <Button size="sm" variant="ghost" onClick={() => setData(structuredClone(base))}>撤销未保存的修改</Button>}
            {d.draft && <Button size="sm" variant="ghost" onClick={() => setConfirm("discard")}>丢弃草稿</Button>}
            <Button size="sm" variant="ghost" onClick={() => setConfirm({ rollback: 0 })}>以默认内容为草稿</Button>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head"><h3>版本历史</h3><span className="tiny muted">已发布的版本永久保留</span></div>
        {d.versions.length === 0 ? <p className="small muted" style={{ padding: 22 }}>还没有版本。保存草稿后会出现在这里。</p> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>版本</th><th>状态</th><th>说明</th><th>编辑</th><th>发布</th><th className="right">操作</th></tr></thead>
            <tbody>{d.versions.map((v) => (
              <tr key={v.id}>
                <td className="num">v{v.version}</td>
                <td><span className={`badge ${STATUS[v.status][1]}`}>{STATUS[v.status][0]}</span></td>
                <td className="small">{v.note ?? <span className="muted">—</span>}</td>
                <td className="small muted nowrap">{dateTime(v.updated_at ?? v.created_at)}{v.created_by && <div className="tiny">{v.created_by}</div>}</td>
                <td className="small muted nowrap">{v.published_at ? dateTime(v.published_at) : "—"}{v.published_by && <div className="tiny">{v.published_by}</div>}</td>
                <td className="right nowrap">
                  <Button size="sm" variant="ghost" onClick={async () => setViewing({ version: v.version, data: (await api<{ data: any }>(`/api/admin/content/${contentKey}/versions/${v.version}`)).data })}>查看</Button>
                  {v.status !== "draft" && <Button size="sm" variant="ghost" onClick={() => setConfirm({ rollback: v.version })}>恢复为草稿</Button>}
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>

      <ConfirmDialog open={confirm === "publish"} onClose={() => setConfirm(null)} title={`发布「${d.label}」？`} confirmText="发布"
        body={<>{dirty ? "将先保存当前修改为草稿，然后发布。" : ""}发布后客户立即看到新内容；当前发布的版本会转为历史版本并保留，可随时恢复。{isLegal && " 这是法律文本，请确认已经过审阅。"}</>}
        onConfirm={publish} />
      <ConfirmDialog open={confirm === "discard"} onClose={() => setConfirm(null)} danger title="丢弃草稿？" confirmText="丢弃"
        body="草稿中未发布的修改将被删除，此操作不可撤销。已发布的版本不受影响。"
        onConfirm={async () => { const r = await del<Detail>(`/api/admin/content/${contentKey}/draft`); refresh(r); toast("草稿已丢弃"); }} />
      <ConfirmDialog open={typeof confirm === "object" && confirm !== null} onClose={() => setConfirm(null)} title="恢复为草稿？" confirmText="恢复为草稿"
        body={confirm && typeof confirm === "object" ? <>将用{confirm.rollback === 0 ? "系统默认内容" : ` v${confirm.rollback} 的内容`}覆盖当前草稿{dirty ? "（未保存的修改会丢失）" : ""}。客户看到的内容不会改变，直到你发布草稿。</> : null}
        onConfirm={async () => { const v = (confirm as { rollback: number }).rollback; const r = await post<Detail>(`/api/admin/content/${contentKey}/rollback`, { version: v }); refresh(r); toast("已恢复为草稿，确认后可发布"); }} />
      <Modal wide open={!!viewing} onClose={() => setViewing(null)} title={`${d.label} · v${viewing?.version ?? ""}`}>
        {viewing && <ReadOnly fields={d.fields} data={viewing.data} />}
      </Modal>
      <Modal wide open={emailPreview} onClose={() => setEmailPreview(false)} title="邮件预览（示例数据）">
        <EmailPreview contentKey={contentKey} data={data} siteName={cfg?.site_name ?? "ClauBridge"} />
      </Modal>
    </div>
  );
}

/* ------------------------------------------------------------------ fields */
function FieldEditor({ spec, value, onChange }: { spec: FieldSpec; value: any; onChange: (v: any) => void }) {
  const counter = spec.max ? <span className="tiny muted">{String(value ?? "").length} / {spec.max}</span> : null;
  const label = <>{spec.label}{spec.optional && <span className="muted">（可选）</span>}</>;
  switch (spec.type) {
    case "bool":
      return <label className="check"><input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />{spec.label}</label>;
    case "text":
      return <Field label={<span className="row between" style={{ width: "100%" }}><span>{label}</span>{counter}</span>} hint={spec.hint ?? undefined}>
        <input className="input" value={value ?? ""} maxLength={spec.max} onChange={(e) => onChange(e.target.value)} /></Field>;
    case "textarea":
    case "markup":
      return <Field label={<span className="row between" style={{ width: "100%" }}><span>{label}</span>{counter}</span>} hint={spec.hint ?? undefined}>
        <textarea className="textarea" style={{ minHeight: spec.type === "markup" ? 420 : (spec.max ?? 0) > 300 ? 140 : 72, fontFamily: spec.type === "markup" ? "var(--font-mono, monospace)" : undefined, fontSize: spec.type === "markup" ? 13 : undefined }}
          value={value ?? ""} maxLength={spec.max} onChange={(e) => onChange(e.target.value)} /></Field>;
    case "choice":
      return <Field label={label}><select className="select" value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
        <option value="">请选择…</option>{Object.entries(spec.choices ?? {}).map(([k, l]) => <option key={k} value={k}>{l}（{k}）</option>)}</select></Field>;
    case "image":
      return <ImageField spec={spec} value={value ?? null} onChange={onChange} />;
    case "list":
      return <ListField spec={spec} value={value ?? []} onChange={onChange} />;
    default:
      return null;
  }
}

function blankItem(item: FieldSpec[]) {
  return Object.fromEntries(item.map((f) => [f.name, f.type === "bool" ? false : f.type === "image" ? null : f.type === "list" ? [] : ""]));
}

function ListField({ spec, value, onChange }: { spec: FieldSpec; value: any[]; onChange: (v: any[]) => void }) {
  const set = (i: number, v: any) => onChange(value.map((x, j) => (j === i ? v : x)));
  const move = (i: number, d: number) => { const n = [...value]; [n[i], n[i + d]] = [n[i + d], n[i]]; onChange(n); };
  return (
    <div className="stack" style={{ ["--gap" as any]: "10px" }}>
      <div className="row between"><span className="label">{spec.label}</span><span className="tiny muted">{value.length} / {spec.max_items}</span></div>
      {spec.hint && <span className="tiny muted">{spec.hint}</span>}
      {value.map((it, i) => (
        <div key={i} className="cms-list-item stack" style={{ ["--gap" as any]: "10px" }}>
          <div className="row between">
            <span className="tiny muted">第 {i + 1} 项</span>
            <span className="row" style={{ ["--gap" as any]: "2px" }}>
              <Button size="sm" variant="ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label="上移">↑</Button>
              <Button size="sm" variant="ghost" disabled={i === value.length - 1} onClick={() => move(i, 1)} aria-label="下移">↓</Button>
              <Button size="sm" variant="ghost" disabled={value.length <= (spec.min_items ?? 0)} onClick={() => onChange(value.filter((_, j) => j !== i))}>删除</Button>
            </span>
          </div>
          {spec.item!.map((f) => <FieldEditor key={f.name} spec={f} value={it[f.name]} onChange={(v) => set(i, { ...it, [f.name]: v })} />)}
        </div>
      ))}
      {value.length < (spec.max_items ?? 20) && <div><Button size="sm" onClick={() => onChange([...value, blankItem(spec.item!)])}>添加一项</Button></div>}
    </div>
  );
}

function ReadOnly({ fields, data }: { fields: FieldSpec[]; data: any }) {
  return (
    <dl className="kv" style={{ gridTemplateColumns: "140px minmax(0,1fr)" }}>
      {fields.map((f) => (
        <FragmentRow key={f.name} label={f.label}>
          {f.type === "list" ? (
            <ol style={{ margin: 0, paddingLeft: 18 }}>{(data?.[f.name] ?? []).map((it: any, i: number) => (
              <li key={i} className="small" style={{ marginBottom: 6 }}>{f.item!.map((x) => <div key={x.name}><span className="muted">{x.label}：</span>{String(it[x.name] ?? "")}</div>)}</li>
            ))}</ol>
          ) : f.type === "image" ? (data?.[f.name] ? <img src={`/api/public/media/${data[f.name]}`} alt="" style={{ maxHeight: 120 }} /> : "—")
            : f.type === "bool" ? (data?.[f.name] ? "是" : "否")
            : <span className="small" style={{ whiteSpace: "pre-wrap" }}>{String(data?.[f.name] ?? "") || "—"}</span>}
        </FragmentRow>
      ))}
    </dl>
  );
}

function FragmentRow({ label, children }: { label: string; children: React.ReactNode }) {
  return <><dt>{label}</dt><dd>{children}</dd></>;
}

/* ------------------------------------------------------------------ email preview */
const SAMPLE: Record<string, string> = {
  title: "订阅已开通", content: "你的订阅 S2026120700001（月付）已开通，有效期至 2027-01-07。", name: "张三",
  link: `${window.location.origin}/app/subscriptions/1`, code: "123456", minutes: "10", email: "customer@example.com",
  url: `${window.location.origin}/forgot-password`,
};

function EmailPreview({ contentKey, data, siteName }: { contentKey: string; data: any; siteName: string }) {
  const vars = { ...SAMPLE, site_name: siteName, ...(contentKey === "email.code.setup" ? { minutes: "24" } : {}) };
  const blocks = [{ label: "通用模板", subject: data.subject, body: data.body },
    ...((data.overrides ?? []) as any[]).map((o) => ({ label: `覆盖：${o.kind}`, subject: o.subject, body: o.body }))];
  return (
    <div className="stack">
      <p className="tiny muted">以下使用示例数据渲染；实际发送时 {"{content}"} 等占位符会替换为真实的订阅号、日期与金额。</p>
      {blocks.map((b, i) => (
        <div key={i} className="cms-list-item stack" style={{ ["--gap" as any]: "6px" }}>
          <span className="tiny muted">{b.label}</span>
          <strong>{fill(b.subject, vars)}</strong>
          <pre className="small" style={{ whiteSpace: "pre-wrap", margin: 0, fontFamily: "inherit" }}>{fill(b.body, vars)}</pre>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ images */
async function uploadImage(file: File): Promise<Media> {
  if (file.size > 4 * 1024 * 1024) throw new ApiError(400, "file_too_large", "图片不能超过 4 MB");
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) throw new ApiError(400, "unsupported_type", "只支持 PNG、JPEG 或 WebP 图片");
  let res: Response;
  try {
    res = await fetch("/api/admin/media", {
      method: "POST", credentials: "same-origin", body: file,
      headers: { "X-Requested-With": "ClauBridge", "Content-Type": file.type, "X-Filename": encodeURIComponent(file.name) },
    });
  } catch { throw new ApiError(0, "network", "网络连接异常，请稍后重试"); }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, body?.error?.code ?? "upload_failed", body?.error?.message ?? (res.status === 413 ? "图片太大" : "上传失败"));
  return body.media as Media;
}

function useMedia(enabled = true) {
  return useQuery({ queryKey: ["cms-media"], enabled, queryFn: () => api<{ items: Media[] }>("/api/admin/media") });
}

function UploadButton({ onUploaded, label = "上传图片" }: { onUploaded: (m: Media) => void; label?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <>
      <input ref={ref} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={async (e) => {
        const file = e.target.files?.[0]; e.target.value = "";
        if (!file) return;
        setBusy(true);
        try { onUploaded(await uploadImage(file)); toast("图片已上传"); } catch (err) { toast(errMsg(err), "error"); } finally { setBusy(false); }
      }} />
      <Button size="sm" loading={busy} onClick={() => ref.current?.click()}>{label}</Button>
    </>
  );
}

function ImageField({ spec, value, onChange }: { spec: FieldSpec; value: number | null; onChange: (v: number | null) => void }) {
  const [picking, setPicking] = useState(false);
  const media = useMedia(picking);
  const qc = useQueryClient();
  return (
    <Field label={<>{spec.label}</>} hint={spec.hint ?? undefined}>
      <div className="row wrap" style={{ ["--gap" as any]: "10px", alignItems: "center" }}>
        {value ? <img src={`/api/public/media/${value}`} alt="" style={{ height: 72, maxWidth: 200, objectFit: "contain", border: "1px solid var(--line)", borderRadius: 8, background: "var(--bg-sunk)" }} />
          : <span className="small muted">未设置</span>}
        <Button size="sm" onClick={() => setPicking(true)}>{value ? "更换图片" : "选择图片"}</Button>
        {value && <Button size="sm" variant="ghost" onClick={() => onChange(null)}>移除</Button>}
      </div>
      <Modal wide open={picking} onClose={() => setPicking(false)} title="选择图片"
        footer={<><UploadButton onUploaded={(m) => { qc.invalidateQueries({ queryKey: ["cms-media"] }); onChange(m.id); setPicking(false); }} label="上传新图片" /><Button variant="ghost" onClick={() => setPicking(false)}>关闭</Button></>}>
        {media.isLoading && <LoadingBlock />}
        {media.data && (media.data.items.length === 0 ? <p className="small muted">图片库还没有图片，点击「上传新图片」。</p> : (
          <div className="cms-media-grid">
            {media.data.items.map((m) => (
              <figure key={m.id} aria-selected={m.id === value} style={{ cursor: "pointer" }} onClick={() => { onChange(m.id); setPicking(false); }}>
                <img src={m.url} alt={m.filename} loading="lazy" />
                <figcaption className="muted">{m.filename}</figcaption>
              </figure>
            ))}
          </div>
        ))}
      </Modal>
    </Field>
  );
}

function MediaLibrary() {
  const media = useMedia();
  const toast = useToast();
  const [removing, setRemoving] = useState<Media | null>(null);
  return (
    <div className="card">
      <div className="card-head">
        <div><h3>图片库</h3><div className="tiny muted" style={{ marginTop: 4 }}>PNG / JPEG / WebP，单张不超过 4 MB。被任何版本（含历史版本）引用的图片不能删除。</div></div>
        <UploadButton onUploaded={() => media.refetch()} />
      </div>
      <div className="card-body">
        {media.isLoading && <LoadingBlock />}
        {media.isError && <ErrorState error={media.error} />}
        {media.data && (media.data.items.length === 0 ? <p className="small muted">还没有图片。</p> : (
          <div className="cms-media-grid">
            {media.data.items.map((m) => (
              <figure key={m.id}>
                <a href={m.url} target="_blank" rel="noopener noreferrer"><img src={m.url} alt={m.filename} loading="lazy" /></a>
                <figcaption>
                  <div style={{ wordBreak: "break-all" }}>{m.filename}</div>
                  <div className="muted">{m.width && m.height ? `${m.width}×${m.height} · ` : ""}{(m.size / 1024).toFixed(0)} KB</div>
                  {m.used_by.length > 0 ? <div className="muted" title={m.used_by.join("、")}>已使用：{m.used_by[0]}{m.used_by.length > 1 ? ` 等 ${m.used_by.length} 处` : ""}</div>
                    : <Button size="sm" variant="ghost" onClick={() => setRemoving(m)}>删除</Button>}
                </figcaption>
              </figure>
            ))}
          </div>
        ))}
      </div>
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} danger title="删除图片？" confirmText="删除"
        body={removing && `将永久删除「${removing.filename}」，此操作不可撤销。`}
        onConfirm={async () => { await del(`/api/admin/media/${removing!.id}`); toast("图片已删除"); media.refetch(); }} />
    </div>
  );
}
