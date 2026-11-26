import { useRef, useState } from "react";
import { CheckIcon, CopyIcon, DicesIcon, GiftIcon, GlobeIcon, HeartHandshakeIcon, LockIcon, PencilIcon, PlusIcon, RefreshCwIcon, SlidersHorizontalIcon, SparklesIcon, TicketIcon, WandSparklesIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { api, message, type Account, type Room } from "@/src/api";
import { MODES, MODE_IDS, THEMES, THEME_IDS, themeClass, type ModeId, type ThemeId, type Visibility } from "@/src/config/theme";
import { DialogShell } from "@/src/dialogs/DialogShell";
import { Spinner } from "@/src/components/bits";
import { nickname as storedNickname, rememberUnlock, setNickname } from "@/src/lib/visitor";
import { copyText, shareLink } from "@/src/lib/copy";
import { navigate } from "@/src/lib/router";

const QUICK_IDEAS = ["下班路上的晚霞", "全国各地的秋天", "桌面与工位灯光", "周末露营抓拍"];
const MODE_ICONS = { gentle: HeartHandshakeIcon, ballot: TicketIcon, blind: GiftIcon } as const;

export function CreateRoom({ account, onClose, onCreated }: { account: Account | null; onClose: () => void; onCreated: (room: Room) => void }) {
  const [tab, setTab] = useState<"ai" | "manual">("ai");
  const [idea, setIdea] = useState("");
  const [title, setTitle] = useState("");
  const [tagline, setTagline] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("public");
  const [mode, setMode] = useState<ModeId>("ballot");
  const [theme, setTheme] = useState<ThemeId>("amber");
  const [tags, setTags] = useState<string[]>(THEMES.amber.presets);
  const [tagsTouched, setTagsTouched] = useState(false);
  const [draft, setDraft] = useState("");
  const [name, setName] = useState(storedNickname());
  const [busy, setBusy] = useState(false);
  const [aiMode, setAiMode] = useState<"fill" | "surprise" | null>(null);
  const [aiReady, setAiReady] = useState(false);
  const [aiReason, setAiReason] = useState<string | null>(null);
  const [aiModel, setAiModel] = useState<string | null>(null);
  const [aiPulse, setAiPulse] = useState(0);
  const [error, setError] = useState<unknown>(null);
  const [created, setCreated] = useState<Room | null>(null);
  const seenTitles = useRef<string[]>([]);
  const key = useRef(crypto.randomUUID());

  const effectiveName = account ? account.display_name : name.trim();
  const tagsValid = tags.length >= 3 && tags.length <= 4 && new Set(tags).size === tags.length && tags.every(tag => tag.length > 0 && tag.length <= 12);
  const valid = title.trim().length > 0 && title.trim().length <= 40 && tagline.trim().length > 0 && tagline.trim().length <= 80 && tagsValid && effectiveName.length > 0 && effectiveName.length <= 24;
  const aiBusy = aiMode !== null;

  const pickTheme = (next: ThemeId) => {
    setTheme(next);
    if (!tagsTouched) setTags(THEMES[next].presets);
  };
  const addTag = (value: string) => {
    const tag = value.trim().slice(0, 12);
    if (!tag) return;
    if (tags.includes(tag)) { toast.error("这个分栏已经存在了"); return; }
    if (tags.length >= 4) { toast.error("最多 4 个分栏，先移除一个再加"); return; }
    setTags([...tags, tag]); setTagsTouched(true); setDraft("");
  };

  const runAi = async (opts: { seed?: string; surprise?: boolean }) => {
    if (aiBusy) return;
    const isSurprise = Boolean(opts.surprise);
    const seed = (opts.seed ?? idea).trim();
    if (!isSurprise && !seed) {
      toast.error("先输入一句想法，或点「随机灵感」让 AI 现场原创");
      return;
    }
    setAiMode(isSurprise ? "surprise" : "fill");
    setError(null);
    try {
      const vibe = await api.aiVibe(isSurprise ? "" : seed, {
        surprise: isSurprise,
        avoid: seenTitles.current,
      });
      seenTitles.current = [vibe.title, ...seenTitles.current.filter(t => t !== vibe.title)].slice(0, 8);
      setTitle(vibe.title);
      setTagline(vibe.tagline);
      setTheme(vibe.theme);
      setMode(vibe.mode);
      setVisibility(vibe.visibility);
      if (vibe.tags.length >= 3) {
        setTags(vibe.tags.slice(0, 4));
        setTagsTouched(true);
      }
      setAiReason(vibe.reason);
      setAiModel(vibe.model ?? null);
      setAiReady(true);
      setAiPulse(n => n + 1);
      setTab("ai");
    } catch (caught) {
      toast.error(message(caught));
    } finally {
      setAiMode(null);
    }
  };

  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true); setError(null);
    try {
      const room = await api.createRoom({
        title: title.trim(), tagline: tagline.trim(), visibility, mode, theme, tags, creator_name: effectiveName,
      }, key.current);
      if (!account) setNickname(name);
      if (room.visibility === "private") rememberUnlock(room);
      setCreated(room);
      onCreated(room);
      toast.success(room.visibility === "private" ? `私密房已创办，口令 ${room.code}` : "展厅已发布到首页广场");
    } catch (caught) {
      setError(caught);
      toast.error(message(caught));
    } finally { setBusy(false); }
  };

  if (created) {
    const link = shareLink(created.slug, created.code);
    return (
      <DialogShell
        onClose={onClose} size="md" theme={created.theme} icon={<SparklesIcon />}
        title="展厅已亮灯" description={created.visibility === "private" ? "把 4 位口令或链接发给朋友，扫码或打开即可参与。" : "展厅已出现在探索广场，随时上传第一张作品。"}
        footer={<>
          <button type="button" className="g-btn g-btn-ghost" onClick={() => { setCreated(null); setIdea(""); setTitle(""); setTagline(""); setAiReady(false); setAiReason(null); key.current = crypto.randomUUID(); }}>再创办一个</button>
          <span className="g-spacer" />
          <button type="button" className="g-btn g-btn-quiet" onClick={onClose}>留在广场</button>
          <button type="button" className="g-btn g-btn-primary" onClick={() => { onClose(); navigate(`/r/${created.slug}`); }}>步入展厅</button>
        </>}
      >
        <div className="g-result">
          <span className="g-result-mark"><CheckIcon /></span>
          <h3>{created.title}</h3>
          <p>{created.tagline}</p>
          {created.visibility === "private" ? (
            <div className="g-result-codes">
              <div className="g-result-code">
                <span>4 位房间口令</span>
                <b>{created.code}</b>
                <button type="button" className="g-btn g-btn-sm g-btn-quiet" onClick={async () => toast[await copyText(created.code ?? "") ? "success" : "error"]("口令已复制")}>
                  <CopyIcon />复制口令
                </button>
              </div>
              <div className="g-result-code">
                <span>专属分享链接</span>
                <b style={{ fontSize: 19 }}>{created.share_code}</b>
                <button type="button" className="g-btn g-btn-sm g-btn-quiet" onClick={async () => toast[await copyText(link) ? "success" : "error"]("分享链接已复制")}>
                  <CopyIcon />复制链接
                </button>
              </div>
            </div>
          ) : (
            <div className="g-result-codes" style={{ gridTemplateColumns: "1fr" }}>
              <div className="g-result-code">
                <span>展厅直达链接</span>
                <b style={{ fontSize: 13, letterSpacing: 0, fontFamily: "var(--site-font)", wordBreak: "break-all" }}>{link}</b>
                <button type="button" className="g-btn g-btn-sm g-btn-quiet" onClick={async () => toast[await copyText(link) ? "success" : "error"]("链接已复制")}>
                  <CopyIcon />复制链接
                </button>
              </div>
            </div>
          )}
        </div>
      </DialogShell>
    );
  }

  return (
    <DialogShell
      onClose={onClose} size="md" theme={theme} icon={tab === "ai" ? <WandSparklesIcon /> : <PlusIcon />}
      title="创办拾光活动"
      description={tab === "ai" ? "说一句想法，AI 为你生成完整展厅方案，确认即可开房。" : "自由设定标题、导语、赛制与分栏。"}
      footer={<>
        <button type="button" className="g-btn g-btn-ghost" onClick={onClose}>取消</button>
        <span className="g-spacer" />
        {tab === "ai" && aiReady ? (
          <button type="button" className="g-btn g-btn-quiet" onClick={() => setTab("manual")}>
            <PencilIcon />微调细节
          </button>
        ) : null}
        <button type="button" className="g-btn g-btn-primary g-btn-lg" disabled={!valid || busy} onClick={submit}>
          {busy ? <Spinner /> : <PlusIcon />}
          {busy ? "正在开房…" : tab === "ai" && aiReady ? "采纳并立即开房" : "立即创办"}
        </button>
      </>}
    >
      <div className={`g-create-v2 ${themeClass(theme)}`}>
        {/* Clean 2-Mode Segmented Tabs — Spotlight AI vs Manual */}
        <div className="g-auth-tabs" role="tablist" aria-label="创办方式">
          <button type="button" role="tab" aria-selected={tab === "ai"} onClick={() => setTab("ai")}>
            <WandSparklesIcon />AI 一键策展
          </button>
          <button type="button" role="tab" aria-selected={tab === "manual"} onClick={() => setTab("manual")}>
            <SlidersHorizontalIcon />手动定制{aiReady ? " · 已预填" : ""}
          </button>
        </div>

        {tab === "ai" ? (
          <div className="g-ai-stage">
            <div className="g-ai-prompt-box">
              <div className="g-ai-composer-bar">
                <input
                  className="g-input"
                  value={idea}
                  maxLength={50}
                  placeholder="想拍什么主题？例如：下班路上的晚霞、朋友婚礼现场…"
                  aria-label="输入活动想法"
                  onChange={event => setIdea(event.target.value)}
                  onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void runAi({}); } }}
                />
                <button
                  type="button"
                  className="g-btn g-btn-primary"
                  disabled={aiBusy || !idea.trim()}
                  onClick={() => void runAi({})}
                >
                  {aiMode === "fill" ? <Spinner size={14} /> : <WandSparklesIcon />}
                  {aiMode === "fill" ? "策展中…" : "生成方案"}
                </button>
              </div>

              <div className="g-ai-quickrow">
                <button
                  type="button"
                  className="g-ai-dice-btn"
                  disabled={aiBusy}
                  onClick={() => void runAi({ surprise: true })}
                >
                  {aiMode === "surprise" ? <Spinner size={13} /> : <DicesIcon />}
                  {aiMode === "surprise" ? "构思灵感中…" : "随机来个灵感"}
                </button>
                <span className="g-ai-sep" aria-hidden="true">|</span>
                <div className="g-ai-composer-chips">
                  {QUICK_IDEAS.map(spark => (
                    <button key={spark} type="button" disabled={aiBusy} onClick={() => { setIdea(spark); void runAi({ seed: spark }); }}>
                      {spark}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* AI Proposal Spotlight Result Card — Immediate, Unmissable Visual Focus! */}
            {aiBusy ? (
              <div className="g-ai-proposal g-ai-proposal-loading">
                <Spinner size={22} />
                <b>AI 策展人正在为你构思展厅方案…</b>
                <span>正在生成标题、征集导语、分栏标签与推荐赛制</span>
              </div>
            ) : aiReady ? (
              <div key={aiPulse} className="g-ai-proposal">
                <div className="g-ai-proposal-bar" aria-hidden="true" />
                <div className="g-ai-proposal-head">
                  <span className="g-ai-badge">
                    <SparklesIcon />AI 策展方案已生成{aiModel ? ` · ${aiModel}` : ""}
                  </span>
                  <button
                    type="button"
                    className="g-btn g-btn-sm g-btn-ghost"
                    disabled={aiBusy}
                    onClick={() => void runAi(idea.trim() ? {} : { surprise: true })}
                  >
                    <RefreshCwIcon />换一个
                  </button>
                </div>

                <h3 className="g-ai-proposal-title">{title}</h3>
                <p className="g-ai-proposal-tagline">{tagline}</p>

                <div className="g-ai-proposal-tags">
                  {tags.map(t => <span key={t} className="g-tag">{t}</span>)}
                </div>

                {aiReason ? <p className="g-ai-proposal-reason">策展思路：{aiReason}</p> : null}

                {/* Quick 1-Tap Adjustments Right on the Proposal Card */}
                <div className="g-ai-proposal-controls">
                  <div className="g-mini-seg" role="group" aria-label="公开或私密">
                    <button type="button" aria-pressed={visibility === "public"} onClick={() => setVisibility("public")}>
                      <GlobeIcon />公开
                    </button>
                    <button type="button" aria-pressed={visibility === "private"} onClick={() => setVisibility("private")}>
                      <LockIcon />私密口令
                    </button>
                  </div>

                  <div className="g-mini-seg" role="group" aria-label="赛制模式">
                    {MODE_IDS.map(id => {
                      const Icon = MODE_ICONS[id];
                      return (
                        <button key={id} type="button" aria-pressed={mode === id} onClick={() => setMode(id)}>
                          <Icon />{MODES[id].short}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
              <div className="g-ai-placeholder">
                <SparklesIcon />
                <b>输入一句话，或直接点「随机来个灵感」</b>
                <span>AI 会立刻生成展厅标题、导语、4 个拍摄分栏与推荐赛制，点底部按钮即可直接开房。</span>
              </div>
            )}
          </div>
        ) : (
          /* Clean, Compact Single-Column Manual Customization */
          <div className="g-manual-form">
            <div className="g-field">
              <label className="g-label" htmlFor="create-title">活动标题<span className="g-label-hint">{title.trim().length}/40</span></label>
              <input id="create-title" className="g-input" value={title} maxLength={40} placeholder="例如：城市晚霞收集计划" onChange={event => setTitle(event.target.value)} />
            </div>

            <div className="g-field">
              <label className="g-label" htmlFor="create-tagline">征集导语<span className="g-label-hint">{tagline.trim().length}/80</span></label>
              <input id="create-tagline" className="g-input" value={tagline} maxLength={80} placeholder="一句话告诉大家拍什么瞬间…" onChange={event => setTagline(event.target.value)} />
            </div>

            <div className="g-manual-row">
              <div className="g-field">
                <span className="g-label">空间权限</span>
                <div className="g-mini-seg" role="group" aria-label="空间权限">
                  <button type="button" aria-pressed={visibility === "public"} onClick={() => setVisibility("public")}>
                    <GlobeIcon />公开画廊
                  </button>
                  <button type="button" aria-pressed={visibility === "private"} onClick={() => setVisibility("private")}>
                    <LockIcon />私密口令
                  </button>
                </div>
              </div>

              <div className="g-field">
                <span className="g-label">互动赛制</span>
                <div className="g-mini-seg" role="group" aria-label="互动赛制">
                  {MODE_IDS.map(id => {
                    const Icon = MODE_ICONS[id];
                    return (
                      <button key={id} type="button" aria-pressed={mode === id} onClick={() => setMode(id)} title={MODES[id].desc}>
                        <Icon />{MODES[id].short}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="g-field">
              <span className="g-label">氛围点缀色</span>
              <div className="g-theme-pills" role="radiogroup" aria-label="房间点缀色">
                {THEME_IDS.map(id => (
                  <button key={id} type="button" className={`g-theme-pill ${themeClass(id)}`} aria-pressed={theme === id} onClick={() => pickTheme(id)}>
                    <i aria-hidden="true" /><span>{THEMES[id].name}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="g-field">
              <span className="g-label">作品分栏<span className="g-label-hint">{tags.length}/4 个（至少 3 个）</span></span>
              <div className={`g-tagedit ${themeClass(theme)}`}>
                {tags.map(t => (
                  <span key={t} className="g-tag">
                    {t}
                    <button type="button" className="g-tag-x" aria-label={`移除分栏 ${t}`} onClick={() => { setTags(tags.filter(item => item !== t)); setTagsTouched(true); }}><XIcon /></button>
                  </span>
                ))}
                {tags.length < 4 ? (
                  <span className="g-tag-input">
                    <input value={draft} maxLength={12} placeholder="添加分栏…" aria-label="新增子分栏" onChange={event => setDraft(event.target.value)}
                      onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addTag(draft); } }} />
                    <button type="button" className="g-btn g-btn-sm g-btn-quiet" onClick={() => addTag(draft)} disabled={!draft.trim()}><PlusIcon />添加</button>
                  </span>
                ) : null}
              </div>
              {!tagsValid ? <p style={{ margin: "4px 0 0", fontSize: 11.8, color: "var(--danger)" }}>请保留 3–4 个不重复的分栏标签。</p> : null}
            </div>

            {!account ? (
              <div className="g-field">
                <label className="g-label" htmlFor="create-name">主理人昵称</label>
                <input id="create-name" className="g-input" value={name} maxLength={24} placeholder="例如：阿柚" onChange={event => setName(event.target.value)} />
              </div>
            ) : null}
          </div>
        )}

        {error ? <p role="alert" style={{ margin: 0, fontSize: 12.2, color: "var(--danger)" }}>{message(error)}</p> : null}
      </div>
    </DialogShell>
  );
}
