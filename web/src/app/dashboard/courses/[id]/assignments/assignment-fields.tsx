import { fieldClass } from "@/components/form-styles";
import { Select } from "@/components/select";
import { DESCRIPTION_MAX, TITLE_MAX, scoringLabels } from "@/lib/assignments";
import { UseNetworkButton } from "./use-network-button";

/** The fields that create and edit share. */
export function AssignmentFields({
  values,
  myNetwork,
}: {
  /** Where the form was opened from, for 「使用我目前的網路」 (src/lib/exam.ts currentNetwork). */
  myNetwork: { ip: string; network: string } | null;
  values: {
    kind: string;
    scoring: string;
    title: string;
    description: string;
    startsAt: string;
    endsAt: string;
    allowedIps: string | null;
  };
}) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-[8rem_1fr]">
        <label className="flex flex-col gap-1.5 text-sm">
          類型
          <Select
            name="kind"
            defaultValue={values.kind}
            options={[
              { value: "homework", label: "作業" },
              { value: "exam", label: "考試" },
            ]}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          名稱
          <input
            name="title"
            required
            maxLength={TITLE_MAX}
            autoComplete="off"
            placeholder="HW1：迴圈練習"
            defaultValue={values.title}
            className={fieldClass}
          />
        </label>
      </div>
      <label className="flex flex-col gap-1.5 text-sm">
        計分方式
        <Select
          name="scoring"
          defaultValue={values.scoring}
          options={(["proportional", "all_or_nothing"] as const).map((v) => ({
            value: v,
            label: `${scoringLabels[v].label}：${scoringLabels[v].detail}`,
          }))}
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-sm">
          開始時間
          <input
            name="startsAt"
            type="datetime-local"
            required
            defaultValue={values.startsAt}
            className={`tabular-nums ${fieldClass}`}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          截止時間
          <input
            name="endsAt"
            type="datetime-local"
            required
            defaultValue={values.endsAt}
            className={`tabular-nums ${fieldClass}`}
          />
        </label>
      </div>
      <label className="flex flex-col gap-1.5 text-sm">
        <span>
          考場 IP <span className="text-zinc-500">（只用於考試；每行一個 IP 或網段，例如 140.116.1.0/24；留空＝不限制）</span>
        </span>
        <textarea
          name="allowedIps"
          rows={2}
          spellCheck={false}
          placeholder={"140.116.1.0/24\n2001:288:7001::/48"}
          defaultValue={values.allowedIps ?? ""}
          className={`font-mono ${fieldClass}`}
        />
        <UseNetworkButton mine={myNetwork} />
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        <span>
          說明 <span className="text-zinc-500">（Markdown，選填）</span>
        </span>
        <textarea
          name="description"
          rows={3}
          maxLength={DESCRIPTION_MAX}
          defaultValue={values.description}
          className={fieldClass}
        />
      </label>
    </>
  );
}
