"use client";
import { useState } from "react";
import { useApiMutation, useApiQuery, useSelection } from "@/hooks/use-api";
import { DetailPanel, StatusLabel } from "@/components/shared/data";
import { RequestState, ErrorState } from "@/components/shared/request-state";
import { SelectField } from "@/components/shared/forms";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useLocale } from "@/lib/i18n/locale-context";
import { resolveLocalizedMessage, type LocalizedMessage } from "@/lib/errors/error-messages";
import type { Response } from "@/lib/api/contracts";
export function RuntimePlanEditor() {
  const { t } = useLocale();
  const { projectId } = useSelection();
  const q = useApiQuery("runtimeConfiguration", { projectId }, { enabled: !!projectId });
  const scenarios = useApiQuery("scenarios", { projectId }, { enabled: !!projectId });
  if (!projectId) return <p>{t("Select a project to configure runtime execution.")}</p>;
  return (
    <div className="space-y-5">
      <RequestState query={q}>
        {q.data && <Configuration key={projectId + ":" + q.data.revision} c={q.data} />}
      </RequestState>
      <DetailPanel title={t("Saved scenarios")}>
        <p className="text-sm text-muted-foreground">
          {t(
            "Each line is one HTTP step JSON object: id, service, method, path and expectedStatus. Secret values belong only in Runner environment variables referenced by secretHeaders.",
            "Mỗi dòng là một đối tượng JSON cho bước kiểm thử HTTP: id, service, method, path và expectedStatus. Giá trị bí mật chỉ khai báo trong biến môi trường Runner qua secretHeaders.",
          )}
        </p>
        <Scenario projectId={projectId} />
        <RequestState query={scenarios}>
          {scenarios.data?.map((s) => (
            <Scenario key={s.id + ":" + s.revision} projectId={projectId} scenario={s} />
          ))}
        </RequestState>
      </DetailPanel>
      {q.data && <QueueRun c={q.data} scenarios={scenarios.data ?? []} />}
    </div>
  );
}
function Configuration({ c }: { c: Response<"runtimeConfiguration"> }) {
  const { locale, t } = useLocale();
  const snapshots = useApiQuery("snapshots", { projectId: c.projectId }),
    models = useApiQuery("models", { projectId: c.projectId });
  const save = useApiMutation("saveRuntimeConfiguration", { suppressToast: true });
  const [snapshotId, setSnapshot] = useState(c.snapshotId ?? ""),
    [modelId, setModel] = useState(c.modelId ?? ""),
    [profileId, setProfileId] = useState(c.profileId),
    [profile, setProfile] = useState(JSON.stringify(c.profile ?? {}, null, 2)),
    [error, setError] = useState<LocalizedMessage | null>(null);
  return (
    <DetailPanel title={`${t("Runtime configuration")} · ${t("Revision")} ${c.revision}`}>
      <form
        noValidate
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          let value;
          try {
            value = JSON.parse(profile);
            if (!value || typeof value !== "object" || Array.isArray(value)) throw Error();
          } catch {
            setError({
              en: "Execution profile must be a valid JSON object.",
              vi: "Cấu hình thực thi (Profile) phải là một đối tượng JSON hợp lệ.",
            });
            return;
          }
          setError(null);
          save.mutate({
            projectId: c.projectId,
            snapshotId,
            modelId,
            profileId,
            profile: value,
            expectedRevision: c.revision,
          });
        }}
      >
        <ul className="list-disc pl-5 text-sm">
          {c.prerequisites.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ul>
        <RequestState query={snapshots}>
          <SelectField
            label="Pinned source snapshot"
            value={snapshotId}
            onChange={(v) => {
              setSnapshot(v);
              setModel("");
            }}
            options={(snapshots.data ?? []).map((s) => ({
              value: s.id,
              label: s.name + " · " + s.id,
            }))}
          />
        </RequestState>
        <RequestState query={models}>
          <SelectField
            label="Pinned model"
            value={modelId}
            onChange={setModel}
            options={(models.data ?? [])
              .filter((m) => m.snapshotId === snapshotId)
              .map((m) => ({ value: m.id, label: `Revision ${m.revision} · ${m.id}` }))}
          />
        </RequestState>
        <label>
          Allowed profile ID
          <Input required value={profileId} onChange={(e) => setProfileId(e.target.value)} />
        </label>
        <label>
          Operator-provisioned execution profile JSON
          <Textarea
            className="font-mono min-h-48"
            required
            maxLength={50000}
            value={profile}
            onChange={(e) => {
              setProfile(e.target.value);
              if (error) setError(null);
            }}
          />
        </label>
        <p className="text-xs text-muted-foreground">
          {t(
            "Use digest-pinned images, an installed instrumentation volume, and services with runtime and port settings. Saving does not start Docker.",
            "Sử dụng image đã ghim digest và cấu hình cổng/runtime hợp lệ cho từng service. Thao tác lưu chưa khởi động Docker.",
          )}
        </p>
        <Button disabled={!snapshotId || !modelId || save.isPending}>
          {t("Save pinned configuration")}
        </Button>
        {error && (
          <p role="alert" className="text-xs font-medium text-destructive">
            {resolveLocalizedMessage(error, locale)}
          </p>
        )}
        {save.error && <ErrorState error={save.error} onRetry={() => setError(null)} />}
      </form>
    </DetailPanel>
  );
}
function Scenario({
  projectId,
  scenario,
}: {
  projectId: string;
  scenario?: Response<"scenarios">[number];
}) {
  const { locale, t } = useLocale();
  const create = useApiMutation("createScenario", { suppressToast: true }),
    update = useApiMutation("saveScenario", { suppressToast: true });
  const [name, setName] = useState(scenario?.name ?? ""),
    [steps, setSteps] = useState(scenario?.steps.join("\n") ?? ""),
    [stepError, setStepError] = useState<LocalizedMessage | null>(null);
  const pending = create.isPending || update.isPending;
  return (
    <form
      noValidate
      className="space-y-3 border rounded p-3 my-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) {
          setStepError({
            en: "Enter a scenario name.",
            vi: "Vui lòng nhập tên kịch bản.",
          });
          return;
        }
        const lines = steps
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean);
        if (lines.length === 0) {
          setStepError({
            en: "Enter at least one valid HTTP step JSON object.",
            vi: "Vui lòng nhập ít nhất một bước kiểm thử HTTP dưới dạng JSON hợp lệ.",
          });
          return;
        }
        for (let idx = 0; idx < lines.length; idx++) {
          try {
            const parsed = JSON.parse(lines[idx]!);
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
              throw new Error("invalid");
            }
          } catch {
            setStepError({
              en: `HTTP step on line #${idx + 1} is not valid JSON. Fix it before saving.`,
              vi: `Kịch bản HTTP ở dòng #${idx + 1} chưa đúng định dạng JSON hợp lệ.`,
            });
            return;
          }
        }
        setStepError(null);
        const fields = {
          projectId,
          name,
          steps: lines,
        };
        if (scenario)
          update.mutate({
            ...fields,
            scenarioId: scenario.id,
            expectedRevision: scenario.revision,
          });
        else
          create.mutate(fields, {
            onSuccess: () => {
              setName("");
              setSteps("");
            },
          });
      }}
    >
      <Input
        aria-label={t("Scenario name", "Tên kịch bản")}
        placeholder={t("Scenario name", "Tên kịch bản")}
        required
        maxLength={100}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <Textarea
        aria-label={t("HTTP step JSON, one object per line", "JSON từng bước HTTP, mỗi dòng một đối tượng")}
        placeholder={
          '{"id":"health","service":"your-service","method":"GET","path":"/health","expectedStatus":200}'
        }
        required
        aria-invalid={stepError ? true : undefined}
        value={steps}
        onChange={(e) => {
          setSteps(e.target.value);
          if (stepError) setStepError(null);
        }}
      />
      <Button disabled={pending}>
        {scenario
          ? t(`Save scenario revision ${scenario.revision + 1}`, `Lưu kịch bản bản ${scenario.revision + 1}`)
          : t("Create scenario")}
      </Button>
      {stepError && (
        <p role="alert" className="text-xs font-medium text-destructive">
          {resolveLocalizedMessage(stepError, locale)}
        </p>
      )}
      {(create.error || update.error) && <ErrorState error={create.error ?? update.error} />}
    </form>
  );
}
function QueueRun({
  c,
  scenarios,
}: {
  c: Response<"runtimeConfiguration">;
  scenarios: Response<"scenarios">;
}) {
  const { t } = useLocale();
  const start = useApiMutation("startRuntime", { suppressToast: true });
  const [selected, setSelected] = useState(""),
    [approved, setApproved] = useState(false);
  const scenario = scenarios.find((s) => s.id === selected);
  return (
    <DetailPanel title={t("Review and queue a runtime session", "Rà soát và đưa phiên chạy vào hàng đợi")}>
      <p className="text-sm">
        {t("Source", "Mã nguồn")} {c.snapshotId ?? t("unsaved", "chưa lưu")} ·{" "}
        {t("Model", "Mô hình")} {c.modelId ?? t("unsaved", "chưa lưu")} ·{" "}
        {t("Configuration revision", "Bản cấu hình")} {c.revision}.
      </p>
      <SelectField
        label={t("Saved scenario", "Kịch bản đã lưu")}
        value={selected}
        onChange={(v) => {
          setSelected(v);
          setApproved(false);
        }}
        options={scenarios.map((s) => ({
          value: s.id,
          label: `${s.name} · revision ${s.revision}`,
        }))}
      />
      <label className="flex gap-2 my-3">
        <input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} />
        {t(
          "I approve these pinned inputs for the dedicated Runner.",
          "Tôi xác nhận các tham số đã ghim cho máy chủ Runner thực thi.",
        )}
      </label>
      <Button
        disabled={!c.ready || !c.snapshotId || !scenario || !approved || start.isPending}
        onClick={() => {
          if (scenario && c.snapshotId)
            start.mutate(
              {
                projectId: c.projectId,
                snapshotId: c.snapshotId,
                scenarioId: scenario.id,
                configurationRevision: c.revision,
                scenarioRevision: scenario.revision,
                approved: true,
              },
              { onSuccess: () => setApproved(false) },
            );
        }}
      >
        {t("Approve and queue")}
      </Button>
      {start.data && (
        <p role="status">
          {t("Session", "Phiên")} {start.data.id}: <StatusLabel status={start.data.executionStatus ?? ""} />.{" "}
          {t(
            "The operator must launch the dedicated Runner; execution and cleanup are acknowledged separately.",
            "Máy chủ Runner chuyên dụng sẽ tiếp nhận thực thi; tiến trình chạy và dọn dẹp được ghi nhận độc lập.",
          )}
        </p>
      )}
      {start.error && <ErrorState error={start.error} />}
    </DetailPanel>
  );
}
