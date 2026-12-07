import { useParams } from "react-router-dom";
import { Callout, Skeleton } from "../../components/ui";
import { date } from "../../lib/format";
import { Markup, useFill, useSiteContent } from "../../lib/content";
import NotFound from "./NotFound";

const DOCS = new Set(["terms", "privacy", "refund", "acceptable-use"]);

/** Legal documents come from the content manager; every published version is kept on record there. */
export default function Legal() {
  const { doc } = useParams();
  const q = useSiteContent();
  const f = useFill();
  if (!doc || !DOCS.has(doc)) return <NotFound />;
  const key = `legal.${doc}`;
  const d = q.data?.content[key];
  const meta = q.data?.meta[key];
  return (
    <section className="section" style={{ paddingTop: 56 }}>
      <div className="container narrow">
        <article className="prose">
          {!d ? <><Skeleton h={36} w={200} /><Skeleton h={240} style={{ marginTop: 24 }} /></> : <>
            <h1>{f(d.title)}</h1>
            <p className="small muted">
              最近更新：{meta?.published_at ? date(meta.published_at) : f(d.updated_label)}
              {meta && meta.version > 0 && <span> · 第 {meta.version} 版</span>}
            </p>
            {d.notice && <div style={{ margin: "20px 0 28px" }}><Callout tone="info">{f(d.notice)}</Callout></div>}
            <Markup text={f(d.body)} />
          </>}
        </article>
      </div>
    </section>
  );
}
