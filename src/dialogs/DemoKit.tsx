import { useRef, useState } from "react";
import { CheckIcon, PresentationIcon, SparklesIcon } from "lucide-react";
import { toast } from "sonner";
import { api, message, transfer, type Account } from "@/src/api";
import { DialogShell } from "@/src/dialogs/DialogShell";
import { Spinner } from "@/src/components/bits";
import { prepareImage } from "@/src/lib/image";
import { navigate } from "@/src/lib/router";

/**
 * Presenter tool (open with #/?demo=1): stages a ready-to-present room through the real upload
 * pipeline, so the live demo starts from "one photo away from a finished mosaic" instead of an empty site.
 * Every photo is uploaded under the presenter's own account; nothing is faked server-side.
 */

const ROOM = {
  title: "收集相册里的 18:15 落日",
  tagline: "把今天傍晚那束光留下来，一起攒成一场不会天黑的展览。",
  tags: ["城市天际", "海边余晖", "窗边一角", "天空现场"],
};

// Sample photos shipped in public/seed, with a short caption each.
const PHOTOS: { key: string; tag: string; place: string; story: string }[] = [
  { key: "sunset-1", tag: "城市天际", place: "上海 · 徐汇滨江", story: "下班路上抬头，整片天线都被镀成了橘子汽水色。" },
  { key: "sunset-2", tag: "海边余晖", place: "厦门 · 环岛路", story: "退潮的沙滩像一面镜子，把天空又复制了一遍。" },
  { key: "sunset-3", tag: "天空现场", place: "杭州 · 宝石山", story: "爬到山顶刚好赶上，风有点大，光很软。" },
  { key: "sunset-4", tag: "海边余晖", place: "青岛 · 八大关", story: "云层压得很低，太阳从缝隙里挤出最后一点光。" },
  { key: "sunset-5", tag: "天空现场", place: "成都 · 天府广场", story: "整片天烧成琥珀色，路人都停下来拍。" },
  { key: "sunset-6", tag: "窗边一角", place: "北京 · 望京", story: "工位窗外的那几分钟，是一天里最安静的时候。" },
  { key: "commute-1", tag: "城市天际", place: "深圳 · 南山", story: "地铁口出来，晚霞正好落在楼缝之间。" },
  { key: "commute-2", tag: "城市天际", place: "广州 · 珠江新城", story: "车流开始亮灯，天还没完全暗下来。" },
  { key: "commute-3", tag: "城市天际", place: "重庆 · 解放碑", story: "雨后的路面把霓虹全收了进去。" },
  { key: "commute-4", tag: "窗边一角", place: "上海 · 静安", story: "公交车窗上的雾气，被夕阳照成一层金色。" },
  { key: "commute-5", tag: "城市天际", place: "南京 · 新街口", story: "人潮散去之前，路灯和晚霞同时亮着。" },
  { key: "desk-1", tag: "窗边一角", place: "苏州 · 园区", story: "关电脑前最后看一眼窗外，光斜斜地铺在桌上。" },
  { key: "desk-3", tag: "窗边一角", place: "武汉 · 光谷", story: "屏幕的冷光和窗外的暖光，在桌面上交界。" },
  { key: "desk-5", tag: "窗边一角", place: "西安 · 高新", story: "加班的晚上，至少还有这一窗晚霞。" },
  { key: "cat-1", tag: "窗边一角", place: "长沙 · 岳麓", story: "猫比我更懂得在哪里晒最后一缕太阳。" },
  { key: "cat-2", tag: "窗边一角", place: "厦门 · 鼓浪屿", story: "巷子口的橘猫，眯着眼睛看日落。" },
  { key: "cat-4", tag: "天空现场", place: "昆明 · 翠湖", story: "草地上的小猫，背后是整片粉色的天。" },
  { key: "camp-1", tag: "天空现场", place: "张北 · 草原", story: "帐篷刚搭好，天边就开始变色。" },
  { key: "camp-2", tag: "天空现场", place: "安吉 · 营地", story: "篝火还没点，晚霞先替我们暖了场。" },
  { key: "camp-3", tag: "海边余晖", place: "大理 · 洱海", story: "湖面把落日拉成一条长长的金线。" },
  { key: "camp-4", tag: "海边余晖", place: "三亚 · 后海", story: "冲浪的人上岸了，海面只剩下光。" },
  { key: "camp-5", tag: "城市天际", place: "天津 · 海河", story: "桥上的灯一盏盏亮起来，接住了天上的光。" },
  { key: "desk-2", tag: "窗边一角", place: "合肥 · 滨湖", story: "窗帘缝里漏进来的一道光，刚好落在键盘上。" },
];

type Step = "idle" | "running" | "done";

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("read_failed"));
    reader.onerror = () => reject(new Error("read_failed"));
    reader.readAsDataURL(blob);
  });
}

export function DemoKit({ account, onClose }: { account: Account | null; onClose: () => void }) {
  const [step, setStep] = useState<Step>("idle");
  const [done, setDone] = useState(0);
  const [label, setLabel] = useState("");
  const slugRef = useRef<string | null>(null);
  const cancelled = useRef(false);

  const run = async () => {
    if (!account) { toast("请先登录主持人账号"); return; }
    cancelled.current = false;
    setStep("running"); setDone(0);
    try {
      setLabel("正在创建房间…");
      const room = await api.createRoom({ ...ROOM, visibility: "public", mode: "ballot", theme: "amber", creator_name: account.display_name }, crypto.randomUUID());
      slugRef.current = room.slug;
      let aiOn = true;
      for (let i = 0; i < PHOTOS.length; i++) {
        if (cancelled.current) break;
        const photo = PHOTOS[i];
        setLabel(`正在上传第 ${i + 1} / ${PHOTOS.length} 张：${photo.place}`);
        const res = await fetch(`/seed/${photo.key}.jpg`);
        if (!res.ok) continue;
        const file = new File([await res.blob()], `${photo.key}.jpg`, { type: "image/jpeg" });
        const prepared = await prepareImage(file);
        // Same AI review a real upload gets: its scene caption is what "一句话找照片" searches.
        let caption = "";
        if (aiOn) {
          try {
            const verdict = await api.aiJudge(room.slug, null, { title: room.title, theme: room.theme }, {
              tag: photo.tag, place: photo.place, story: photo.story, file_name: file.name, image_data_url: await blobToDataUrl(prepared.thumb),
            });
            caption = verdict.caption;
          } catch { aiOn = false; /* no key or AI offline: skip captions for the rest */ }
        }
        const intent = await api.uploadIntent(room.slug, null, {
          author_name: account.display_name, place: photo.place, tag: photo.tag, story: photo.story,
          width: prepared.width, height: prepared.height,
          size: prepared.full.size, thumb_size: prepared.thumb.size, content_type: prepared.full.type,
          keep_original: false, file_name: file.name, telemetry: prepared.telemetry, force_keep: true,
          ai_caption: caption || undefined,
        });
        await transfer(intent.full.signedUrl, prepared.full);
        await transfer(intent.thumb.signedUrl, prepared.thumb);
        await api.complete(intent.id, null);
        URL.revokeObjectURL(prepared.preview);
        setDone(i + 1);
      }
      setLabel("正在请 AI 写展览手记…");
      try { await api.aiAward(room.slug, null, { title: room.title, mode: room.mode, revealed: false, moments: [] }); } catch { /* optional without an AI key */ }
      setStep("done");
      setLabel("");
      toast.success("演示房间已布置好", { description: "拼图还差 1 张拼满，留给评委扫码上传" });
    } catch (caught) {
      toast.error(message(caught));
      setStep("idle");
      setLabel("");
    }
  };

  const open = (view?: string) => {
    if (!slugRef.current) return;
    onClose();
    navigate(`/r/${slugRef.current}${view ? `?${view}` : ""}`);
  };

  const pct = Math.round((done / PHOTOS.length) * 100);

  return (
    <DialogShell
      onClose={() => { if (step !== "running") onClose(); else cancelled.current = true; }}
      size="sm" icon={<PresentationIcon />}
      title="一键布置演示房间" description="答辩前用：自动建好房间并上传示例照片，现场直接演示"
      footer={step === "done" ? (
        <>
          <button type="button" className="g-btn g-btn-ghost" onClick={() => open()}>进入房间</button>
          <span className="g-spacer" />
          <button type="button" className="g-btn g-btn-primary" onClick={() => open("view=mosaic")}><SparklesIcon />看拼图</button>
        </>
      ) : (
        <>
          <span className="g-dlg-foot-note">{step === "running" ? label : `将以「${account?.display_name ?? "未登录"}」的身份上传 ${PHOTOS.length} 张照片`}</span>
          <span className="g-spacer" />
          <button type="button" className="g-btn g-btn-primary" disabled={!account || step === "running"} onClick={() => void run()}>
            {step === "running" ? <Spinner /> : <PresentationIcon />}{step === "running" ? `布置中 ${pct}%` : "开始布置"}
          </button>
        </>
      )}
    >
      <div className="g-demo">
        <ol className="g-demo-steps">
          <li data-done={step !== "idle"}><CheckIcon />创建房间《{ROOM.title}》（稀缺选票赛制）</li>
          <li data-done={step === "done"}><CheckIcon />上传 {PHOTOS.length} 张示例照片并由 AI 写画面注脚，拼图停在「还差 1 张拼满」</li>
          <li data-done={step === "done"}><CheckIcon />生成 AI 展览手记（需要已配置 AI Key）</li>
        </ol>
        {step !== "idle" ? <div className="g-demo-bar"><i style={{ width: `${pct}%` }} /></div> : null}
        <p className="g-demo-tip">
          演示建议：打开投屏 → 切到「拼图」→ 请评委扫码上传一张照片，拼图拼满时会撒彩带；接着开一轮 3 分钟的 AI 挑战，最后点「AI 一键成片」收尾。
        </p>
      </div>
    </DialogShell>
  );
}
