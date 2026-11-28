import { ArrowRightIcon, PlusIcon } from "lucide-react";
import type { Room } from "@/src/api";
import { navigate } from "@/src/lib/router";

/** Three-step "how it works" strip for first-time visitors, with the two actions they actually need. */
const STEPS = [
  { title: "创办一间相册", text: "写一句想法，AI 帮你配好标题、导语和分栏，10 秒开好。" },
  { title: "扫码邀请大家", text: "打开投屏，现场的人扫二维码就能用手机上传照片。" },
  { title: "让 AI 玩起来", text: "命题挑战、共创拼图、一键成片、个人报告，都在相册顶部。" },
];

export function QuickStart({ demoRoom, onCreate }: { demoRoom: Room | null; onCreate: () => void }) {
  return (
    <section className="g-qs" aria-labelledby="quick-start-title">
      <div className="g-qs-head">
        <b id="quick-start-title">三步上手</b>
        <span>第一次来？照着做就能办一场现场摄影活动</span>
      </div>
      <ol className="g-qs-steps">
        {STEPS.map((step, index) => (
          <li key={step.title}>
            <span className="g-qs-num">{index + 1}</span>
            <div>
              <b>{step.title}</b>
              <p>{step.text}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="g-qs-ctas">
        <button type="button" className="g-btn g-btn-primary g-btn-lg" onClick={onCreate}><PlusIcon />创办相册</button>
        {demoRoom ? (
          <button type="button" className="g-btn g-btn-quiet g-btn-lg" onClick={() => navigate(`/r/${demoRoom.slug}`)}>看一间示例<ArrowRightIcon /></button>
        ) : null}
      </div>
    </section>
  );
}
