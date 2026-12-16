import { useEffect, useMemo, useState } from "react";
import { Trash } from "@phosphor-icons/react/dist/ssr/Trash";
import { Plus } from "@phosphor-icons/react/dist/ssr/Plus";
import { ScrubInput } from "@/components/ui/scrub-input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Tooltip } from "@/components/ui/tooltip";
import {
  useSketchStore,
  useDocumentStore,
  useParametersStore,
  useUiStore,
  useEngineStore,
  getSketchPlaneDirections,
  partitionSketchSegmentsAndRemap,
  formatDirection,
  negateDirection,
  CONSTRAINT_SPECS,
  getConstraintLabelKey,
  getConstraintParamFields,
  getConstraintParamValues,
  splitSelectedSegmentsByKind,
  isConstraintSelectionReady,
  computeDefaultConstraintParams,
  t,
  tFmt,
  type PendingOperation,
  type SketchStore,
  type ConstraintParamField,
} from "@vcad/core";
import type { EntityRef, SketchSegment2D, SketchConstraint } from "@vcad/ir";
import { useNotificationStore } from "@/stores/notification-store";
import { useLocaleStore } from "@/stores/locale-store";
import { useFieldBinding } from "@/hooks/useFieldBinding";
import { syncDependentParts } from "@/lib/associative-sync";
import { analytics } from "@/lib/analytics";

/* -------------------------------------------------------------------------- */
/*  Layout primitives — match PropertyPanel's existing visual language        */
/* -------------------------------------------------------------------------- */

function SectionHeader({ children, tooltip }: { children: React.ReactNode; tooltip?: string }) {
  return (
    <div
      className="text-[10px] font-medium uppercase tracking-wider text-text-muted pt-2 pb-1"
      title={tooltip}
    >
      {children}
    </div>
  );
}

function StatusPill({ tone, children }: { tone: "info" | "warn" | "ok" | "err"; children: React.ReactNode }) {
  const colors = {
    info: "text-text-muted bg-hover/40",
    warn: "text-amber-300 bg-amber-500/10",
    ok: "text-emerald-400 bg-emerald-500/10",
    err: "text-red-400 bg-red-500/10",
  } as const;
  return (
    <span className={cn("inline-block px-1.5 py-0.5 text-[10px] tracking-wide", colors[tone])}>
      {children}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/*  Operation params — Extrude / Revolve / Sweep / Loft                       */
/* -------------------------------------------------------------------------- */

function FlipCheckbox({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: string;
}) {
  return (
    <label className="flex items-center gap-1 cursor-pointer text-[11px] text-text-muted">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="accent-brand h-3 w-3"
      />
      {label ?? t("sketch.param.flip")}
    </label>
  );
}

function ExtrudeParams({ op }: { op: Extract<PendingOperation, { kind: "extrude" }> }) {
  const updateOperation = useSketchStore((s) => s.updateOperation);
  const plane = useSketchStore((s) => s.plane);
  const normalDir = formatDirection(getSketchPlaneDirections(plane).normal);
  const displayDir = op.flip ? negateDirection(normalDir) : normalDir;

  return (
    <div className="space-y-1.5">
      <ScrubInput
        label="D"
        tooltip={t("sketch.param.depth_tip")}
        value={op.depth}
        min={0.1}
        step={0.5}
        onChange={(v) => updateOperation({ depth: Math.max(0.1, v) } as Partial<PendingOperation>)}
        unit="mm"
      />
      <div className="flex items-center justify-between gap-2 pl-5">
        <FlipCheckbox checked={op.flip} onChange={(v) => updateOperation({ flip: v } as Partial<PendingOperation>)} />
        <span className="text-[10px] text-text-muted">
          {t("sketch.param.dir")} <span className="font-mono text-brand">{displayDir}</span>
        </span>
      </div>
      <ScrubInput
        label="T"
        tooltip={t("sketch.param.twist_tip")}
        value={op.twistDeg}
        step={5}
        onChange={(v) => updateOperation({ twistDeg: v } as Partial<PendingOperation>)}
        unit="°"
      />
      <ScrubInput
        label="S"
        tooltip={t("sketch.param.scale_tip")}
        value={op.scaleEnd}
        min={0.1}
        step={0.1}
        onChange={(v) => updateOperation({ scaleEnd: Math.max(0.1, v) } as Partial<PendingOperation>)}
      />
    </div>
  );
}

function RevolveParams({ op }: { op: Extract<PendingOperation, { kind: "revolve" }> }) {
  const updateOperation = useSketchStore((s) => s.updateOperation);
  return (
    <div className="space-y-1.5">
      <ScrubInput
        label="A"
        tooltip={t("sketch.param.angle_tip")}
        value={op.angleDeg}
        step={5}
        onChange={(v) => updateOperation({ angleDeg: v } as Partial<PendingOperation>)}
        unit="°"
      />
      <div className="pl-5">
        <FlipCheckbox
          label={t("sketch.param.flip_axis")}
          checked={op.flip}
          onChange={(v) => updateOperation({ flip: v } as Partial<PendingOperation>)}
        />
      </div>
    </div>
  );
}

function SweepParams({ op }: { op: Extract<PendingOperation, { kind: "sweep" }> }) {
  const updateOperation = useSketchStore((s) => s.updateOperation);
  return (
    <div className="space-y-1.5">
      <div className="flex gap-1">
        {(["line", "helix"] as const).map((kind) => (
          <button
            key={kind}
            type="button"
            onClick={() => updateOperation({ pathType: kind } as Partial<PendingOperation>)}
            className={cn(
              "flex-1 px-2 py-0.5 text-[11px]",
              op.pathType === kind ? "bg-brand text-white" : "bg-hover/40 text-text hover:bg-hover/60",
            )}
          >
            {kind === "line" ? t("sketch.param.path_line") : t("sketch.param.path_helix")}
          </button>
        ))}
      </div>
      <ScrubInput
        label="H"
        tooltip={t("sketch.param.height_tip")}
        value={op.height}
        min={0.1}
        step={0.5}
        onChange={(v) => updateOperation({ height: Math.max(0.1, v) } as Partial<PendingOperation>)}
        unit="mm"
      />
      {op.pathType === "helix" && (
        <>
          <ScrubInput
            label="R"
            tooltip={t("sketch.param.radius_tip")}
            value={op.radius}
            min={0.1}
            step={0.5}
            onChange={(v) => updateOperation({ radius: Math.max(0.1, v) } as Partial<PendingOperation>)}
            unit="mm"
          />
          <ScrubInput
            label="N"
            tooltip={t("sketch.param.turns_tip")}
            value={op.turns}
            min={0.25}
            step={0.25}
            onChange={(v) => updateOperation({ turns: Math.max(0.25, v) } as Partial<PendingOperation>)}
          />
        </>
      )}
    </div>
  );
}

function LoftParams({
  op,
  profileCount,
  hasSegments,
  onSaveProfile,
}: {
  op: Extract<PendingOperation, { kind: "loft" }>;
  profileCount: number;
  hasSegments: boolean;
  onSaveProfile: () => void;
}) {
  const updateOperation = useSketchStore((s) => s.updateOperation);

  return (
    <div className="space-y-2">
      <SectionHeader>{t("sketch.loft.title")}</SectionHeader>
      <div className="text-xs text-text-muted">
        {tFmt("sketch.loft.profile_of", { n: String(profileCount + (hasSegments ? 1 : 0)) })}
      </div>
      <Button
        variant="default"
        size="sm"
        className="w-full"
        onClick={onSaveProfile}
        disabled={!hasSegments}
      >
        <Plus size={14} className="mr-1" />
        {t("sketch.loft.save_next")}
      </Button>
      <label className="flex items-center gap-2 cursor-pointer text-xs text-text-muted">
        <input
          type="checkbox"
          checked={op.closed}
          onChange={(e) => updateOperation({ closed: e.target.checked } as Partial<PendingOperation>)}
          className="accent-brand"
        />
        {t("sketch.loft.closed")}
      </label>
    </div>
  );
}

function OperationSection({
  op,
  hasSegments,
  profileCount,
  onSaveProfile,
}: {
  op: PendingOperation;
  hasSegments: boolean;
  profileCount: number;
  onSaveProfile: () => void;
}) {
  // No header — the green ✓ button at the top of the SKETCH card already names
  // the operation, repeating "Awaiting Extrude" here is just visual noise.
  return (
    <div className="border-b border-border/40 pb-2 mb-1">
      {op.kind === "extrude" && <ExtrudeParams op={op} />}
      {op.kind === "revolve" && <RevolveParams op={op} />}
      {op.kind === "sweep" && <SweepParams op={op} />}
      {op.kind === "loft" && (
        <LoftParams
          op={op}
          profileCount={profileCount}
          hasSegments={hasSegments}
          onSaveProfile={onSaveProfile}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Tool / entity / constraint context                                        */
/* -------------------------------------------------------------------------- */

function getToolHelp(tool: SketchStore["tool"]): { label: string; hint: string } {
  if (tool === "select") return { label: t("sketch.tool.select"), hint: t("sketch.tool.select_hint") };
  if (tool === "line") return { label: t("sketch.tool.line"), hint: t("sketch.tool.line_hint") };
  if (tool === "rectangle") return { label: t("sketch.tool.rectangle"), hint: t("sketch.tool.rectangle_hint") };
  return { label: t("sketch.tool.circle"), hint: t("sketch.tool.circle_hint") };
}

function ToolSection({
  tool,
  constraintTool,
  segments,
  selectedSegments,
  selectedPoints,
  onApplyConstraint,
  onClear,
}: {
  tool: SketchStore["tool"];
  constraintTool: SketchStore["constraintTool"];
  segments: SketchSegment2D[];
  selectedSegments: number[];
  selectedPoints: EntityRef[];
  onApplyConstraint: (params?: Record<string, number>) => boolean;
  onClear: () => void;
}) {
  const [paramValues, setParamValues] = useState<Record<string, number>>({});
  const spec = constraintTool !== "none" ? CONSTRAINT_SPECS[constraintTool] : null;
  const ready =
    constraintTool !== "none"
      ? isConstraintSelectionReady(constraintTool, segments, selectedPoints, selectedSegments)
      : false;

  useEffect(() => {
    if (constraintTool === "none" || !ready) return;
    setParamValues(
      computeDefaultConstraintParams(
        constraintTool,
        segments,
        selectedPoints,
        selectedSegments,
      ),
    );
  }, [constraintTool, ready, segments, selectedPoints, selectedSegments]);

  if (spec && constraintTool !== "none") {
    const { lines, circles } = splitSelectedSegmentsByKind(segments, selectedSegments);
    const reqParts: string[] = [];
    if (spec.needPoints > 0) {
      const target = spec.allowTwoPoints ? "1-2" : String(spec.needPoints);
      reqParts.push(`${t("sketch.pick.points")} ${selectedPoints.length}/${target}`);
    }
    if (spec.needLines > 0) {
      reqParts.push(`${t("sketch.pick.lines")} ${lines.length}/${spec.needLines}`);
    }
    if (spec.needCircles > 0) {
      reqParts.push(`${t("sketch.pick.circles")} ${circles.length}/${spec.needCircles}`);
    }

    return (
      <div className="space-y-1.5 text-[11px]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-text font-medium">
            {t(spec.labelKey as Parameters<typeof t>[0])}
          </span>
          <div className="flex items-center gap-1.5">
            <StatusPill tone={ready ? "ok" : "warn"}>
              {reqParts.join(" · ")}
            </StatusPill>
            <button
              type="button"
              onClick={onClear}
              className="text-[10px] text-text-muted hover:text-text"
            >
              {t("sketch.clear")}
            </button>
          </div>
        </div>
        <div className="text-[10px] text-text-muted">
          {t(spec.tipKey as Parameters<typeof t>[0])}
        </div>
        {ready && (
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {spec.paramFields.map((field) => (
              <ScrubInput
                key={field.key}
                label={PARAM_SYMBOLS[field.key] ?? field.key}
                tooltip={t(field.labelKey as Parameters<typeof t>[0])}
                value={paramValues[field.key] ?? 0}
                min={field.min}
                step={0.5}
                unit={field.unit}
                className="w-24"
                onChange={(v) =>
                  setParamValues((prev) => ({ ...prev, [field.key]: v }))
                }
              />
            ))}
            <Button
              variant="default"
              size="sm"
              className="h-6 px-2 text-[11px] bg-emerald-600 hover:bg-emerald-500 text-white"
              onClick={() => onApplyConstraint(paramValues)}
            >
              {t("sketch.apply")}
            </Button>
          </div>
        )}
      </div>
    );
  }

  const help = getToolHelp(tool);
  return (
    <div className="text-[11px] text-text-muted">
      <span className="text-text">{help.label}</span> — {help.hint}
    </div>
  );
}

function EntitySection({
  segment,
  index,
  onClear,
  onDelete,
  onDeleteLoop,
}: {
  segment: SketchSegment2D;
  index: number;
  onClear: () => void;
  onDelete: () => void;
  onDeleteLoop: () => void;
}) {
  const length = useMemo(() => {
    if (segment.type === "Line") {
      const dx = segment.end.x - segment.start.x;
      const dy = segment.end.y - segment.start.y;
      return Math.hypot(dx, dy);
    }
    if (segment.type === "Arc") {
      const r = Math.hypot(segment.start.x - segment.center.x, segment.start.y - segment.center.y);
      const sa = Math.atan2(segment.start.y - segment.center.y, segment.start.x - segment.center.x);
      const ea = Math.atan2(segment.end.y - segment.center.y, segment.end.x - segment.center.x);
      let dtheta = ea - sa;
      if (segment.ccw && dtheta < 0) dtheta += 2 * Math.PI;
      if (!segment.ccw && dtheta > 0) dtheta -= 2 * Math.PI;
      return Math.abs(dtheta) * r;
    }
    return 0;
  }, [segment]);

  return (
    <div className="flex items-center justify-between gap-2 text-[11px]">
      <span className="text-text">
        {segment.type} {index + 1}
        <span className="text-text-muted ml-2 tabular-nums">
          {length.toFixed(1)}mm
        </span>
      </span>
      <div className="flex items-center gap-2 text-[10px]">
        <button
          type="button"
          onClick={onDelete}
          className="text-text-muted hover:text-red-400 flex items-center gap-1"
          title={t("tree.sketch.delete_entity")}
          aria-label={t("tree.sketch.delete_entity")}
        >
          <Trash size={10} />
          {t("sketch.delete")}
        </button>
        <button
          type="button"
          onClick={onDeleteLoop}
          className="text-text-muted hover:text-red-400"
          title={t("tree.sketch.delete_contour")}
          aria-label={t("tree.sketch.delete_contour")}
        >
          {t("sketch.delete_contour")}
        </button>
        <button
          type="button"
          onClick={onClear}
          className="text-text-muted hover:text-text"
          aria-label={t("sketch.clear")}
        >
          {t("sketch.clear")}
        </button>
      </div>
    </div>
  );
}

const PARAM_SYMBOLS: Record<string, string> = {
  distance: "D",
  length: "L",
  radius: "R",
  diameter: "Ø",
  angleDeg: "∠",
  x: "X",
  y: "Y",
  dx: "ΔX",
  dy: "ΔY",
};

function ConstraintParamRow({
  bindNodeId,
  constraintIndex,
  field,
  value,
  onUpdateParams,
}: {
  bindNodeId: number | string;
  constraintIndex: number;
  field: ConstraintParamField;
  value: number;
  onUpdateParams: (index: number, values: Record<string, number>) => void;
}) {
  const bind = useFieldBinding(bindNodeId, `constraint.${constraintIndex}.${field.key}`);
  return (
    <ScrubInput
      label={PARAM_SYMBOLS[field.key] ?? field.key}
      tooltip={t(field.labelKey as Parameters<typeof t>[0])}
      value={value}
      min={field.min}
      step={field.unit === "deg" ? 1 : 0.5}
      unit={field.unit}
      onChange={(v) => onUpdateParams(constraintIndex, { [field.key]: v })}
      {...bind}
    />
  );
}

export function ConstraintSection({
  constraint,
  index,
  bindNodeId = "draft",
  onUpdateParams,
  onRemove,
}: {
  constraint: SketchConstraint;
  index: number;
  bindNodeId?: number | string;
  onUpdateParams: (index: number, values: Record<string, number>) => void;
  onRemove: (index: number) => void;
}) {
  const fields = getConstraintParamFields(constraint);
  const values = getConstraintParamValues(constraint);
  const title = t(getConstraintLabelKey(constraint) as Parameters<typeof t>[0]);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-text font-medium">
          {title} #{index + 1}
        </span>
        <Tooltip content={t("tree.sketch.delete_constraint")} side="top">
          <button
            type="button"
            onClick={() => onRemove(index)}
            className="text-text-muted hover:text-red-400 flex items-center gap-1"
          >
            <Trash size={10} />
            {t("sketch.delete")}
          </button>
        </Tooltip>
      </div>
      {fields.length > 0 ? (
        <div className="space-y-1">
          {fields.map((field) => (
            <ConstraintParamRow
              key={field.key}
              bindNodeId={bindNodeId}
              constraintIndex={index}
              field={field}
              value={values[field.key] ?? 0}
              onUpdateParams={onUpdateParams}
            />
          ))}
        </div>
      ) : (
        <div className="text-[10px] text-text-muted">
          {t("sketch.geometric_constraint")}
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Top-level sketch panel                                                    */
/* -------------------------------------------------------------------------- */

export function SketchPropertyPanel() {
  useLocaleStore((s) => s.locale);
  const active = useSketchStore((s) => s.active);
  const tool = useSketchStore((s) => s.tool);
  const constraintTool = useSketchStore((s) => s.constraintTool);
  const segments = useSketchStore((s) => s.segments);
  const constraints = useSketchStore((s) => s.constraints);
  const selectedSegments = useSketchStore((s) => s.selectedSegments);
  const selectedPoints = useSketchStore((s) => s.selectedPoints);
  const selectedConstraintIndex = useSketchStore((s) => s.selectedConstraintIndex);
  const applyActiveConstraint = useSketchStore((s) => s.applyActiveConstraint);
  const pendingOperation = useSketchStore((s) => s.pendingOperation);
  const editingPartId = useSketchStore((s) => s.editingPartId);
  const referenceSegmentIndices = useSketchStore((s) => s.referenceSegmentIndices);
  const externalRefs = useSketchStore((s) => s.externalRefs);
  const pendingFaceAttachment = useSketchStore((s) => s.pendingFaceAttachment);
  const profiles = useSketchStore((s) => s.profiles);
  const plane = useSketchStore((s) => s.plane);
  const origin = useSketchStore((s) => s.origin);
  const loftMode = useSketchStore((s) => s.loftMode);

  const clearSelection = useSketchStore((s) => s.clearSelection);
  const removeSegments = useSketchStore((s) => s.removeSegments);
  const removeSelectedSegments = useSketchStore((s) => s.removeSelectedSegments);
  const removeConnectedLoop = useSketchStore((s) => s.removeConnectedLoop);
  const removeConstraint = useSketchStore((s) => s.removeConstraint);
  const updateConstraintParams = useSketchStore((s) => s.updateConstraintParams);
  const setSelectedConstraint = useSketchStore((s) => s.setSelectedConstraint);
  const exitSketchMode = useSketchStore((s) => s.exitSketchMode);
  const clearOperation = useSketchStore((s) => s.clearOperation);
  const saveProfile = useSketchStore((s) => s.saveProfile);
  const clearForNextProfile = useSketchStore((s) => s.clearForNextProfile);
  const exitLoftMode = useSketchStore((s) => s.exitLoftMode);
  const enterLoftMode = useSketchStore((s) => s.enterLoftMode);

  const addExtrude = useDocumentStore((s) => s.addExtrude);
  const addRevolve = useDocumentStore((s) => s.addRevolve);
  const addSweep = useDocumentStore((s) => s.addSweep);
  const addLoft = useDocumentStore((s) => s.addLoft);
  const updateFeatureSketch = useDocumentStore((s) => s.updateFeatureSketch);
  const select = useUiStore((s) => s.select);
  const setPreviewMesh = useEngineStore((s) => s.setPreviewMesh);
  const addToast = useNotificationStore((s) => s.addToast);

  const hasSegments = segments.length > 0;

  // Loft mode is a separate state machine — entering "loft" pending op should
  // also flip the loftMode flag so saveProfile/clearForNextProfile work.
  useEffect(() => {
    if (pendingOperation?.kind === "loft" && !loftMode) {
      enterLoftMode(plane);
    }
  }, [pendingOperation, loftMode, enterLoftMode, plane]);

  const selectedSegment =
    selectedSegments.length === 1 && constraintTool === "none"
      ? segments[selectedSegments[0]!]
      : null;
  const selectedConstraint =
    selectedConstraintIndex !== null ? constraints[selectedConstraintIndex] : null;

  function handleSaveProfile() {
    saveProfile();
    // Default next-profile origin: shift +10mm along plane normal.
    const { normal } = getSketchPlaneDirections(plane);
    const newOrigin = {
      x: origin.x + normal.x * 10,
      y: origin.y + normal.y * 10,
      z: origin.z + normal.z * 10,
    };
    clearForNextProfile(newOrigin);
  }

  // Exposed for SketchConfirmationCorner via a custom event so the corner
  // doesn't need to know all the addExtrude/addRevolve plumbing. Each caller
  // just dispatches `vcad:sketch-commit` and we handle the rest.
  useEffect(() => {
    if (!active) return;
    function handleCommit() {
      if (!pendingOperation) {
        // No pending op — just exit. Any drawn segments are dropped, so this
        // is an abandon from the funnel's perspective, not a completion.
        const status = exitSketchMode();
        analytics.sketchAbandoned(
          status === "has_segments" ? "no_operation" : "empty",
        );
        return;
      }
      if (!hasSegments && pendingOperation.kind !== "loft") {
        addToast(`Nothing to ${pendingOperation.kind} — draw a profile first`, "error");
        return;
      }

      const partitioned = partitionSketchSegmentsAndRemap(
        segments,
        referenceSegmentIndices,
        constraints,
      );
      const solidSegments = partitioned.closed
        ? partitioned.orderedSolidSegments
        : partitioned.solidSegments;

      if (pendingOperation.kind === "extrude" || pendingOperation.kind === "revolve" || pendingOperation.kind === "sweep") {
        if (solidSegments.length === 0 || !partitioned.closed) {
          const gapText = Number.isFinite(partitioned.maxGap)
            ? `（缺口 ${partitioned.maxGap.toFixed(2)} mm）`
            : "";
          addToast(`草图轮廓未闭合${gapText}，请首尾连接后再生成`, "error");
          return;
        }
      }

      const persistAssociativeData = (partId: string) => {
        const docStore = useDocumentStore.getState();
        docStore.persistSketchConstraints(partId, partitioned.remappedConstraints);
        if (pendingFaceAttachment) {
          docStore.setSketchFaceAttachment(partId, pendingFaceAttachment);
        }
        const orderedRefs = partitioned.keptRefOrder
          .map((origIdx) => externalRefs[referenceSegmentIndices.indexOf(origIdx)])
          .filter((r): r is NonNullable<typeof r> => r != null);
        docStore.setSketchExternalRefs(partId, orderedRefs);

        // Transfer draft parameter bindings onto the real Sketch2D node
        const createdPart = docStore.parts.find((p) => p.id === partId) as
          | { sketchNodeId?: number }
          | undefined;
        const sketchNodeId = createdPart?.sketchNodeId;
        if (sketchNodeId != null) {
          const paramStore = useParametersStore.getState();
          for (const [k, expr] of Object.entries(paramStore.bindings)) {
            if (k.startsWith("draft:constraint.")) {
              const fp = k.slice("draft:".length);
              paramStore.removeBinding("draft", fp);
              paramStore.setBinding(sketchNodeId, fp, expr);
            }
          }
        }
      };

      try {
        if (editingPartId) {
          const ok = updateFeatureSketch(
            editingPartId,
            plane,
            origin,
            solidSegments,
            pendingOperation,
          );
          if (ok) {
            select(editingPartId);
            persistAssociativeData(editingPartId);
            syncDependentParts(editingPartId);
            analytics.sketchCompleted(constraints.length);
            addToast(t("sketch.updated_feature"), "success");
          } else {
            addToast(t("sketch.update_failed"), "error");
            return;
          }
        } else if (pendingOperation.kind === "extrude") {
          const { normal } = getSketchPlaneDirections(plane);
          const depth = pendingOperation.flip ? -pendingOperation.depth : pendingOperation.depth;
          const direction = {
            x: normal.x * depth,
            y: normal.y * depth,
            z: normal.z * depth,
          };
          const twistRad = (pendingOperation.twistDeg * Math.PI) / 180;
          const partId = addExtrude(plane, origin, solidSegments, direction, {
            twist_angle: Math.abs(pendingOperation.twistDeg) > 0.01 ? twistRad : undefined,
            scale_end:
              Math.abs(pendingOperation.scaleEnd - 1.0) > 0.01 ? pendingOperation.scaleEnd : undefined,
          });
          if (partId) {
            select(partId);
            persistAssociativeData(partId);
            analytics.extrudeApplied();
            analytics.sketchCompleted(constraints.length);
            addToast("Created Extrude", "success");
          } else {
            addToast("Extrude failed — sketch must form a closed loop", "error");
            return;
          }
        } else if (pendingOperation.kind === "revolve") {
          const { x_dir } = getSketchPlaneDirections(plane);
          const axisDir = pendingOperation.flip
            ? { x: -x_dir.x, y: -x_dir.y, z: -x_dir.z }
            : x_dir;
          const partId = addRevolve(plane, origin, solidSegments, origin, axisDir, pendingOperation.angleDeg);
          if (partId) {
            select(partId);
            persistAssociativeData(partId);
            analytics.sketchCompleted(constraints.length);
            addToast("Created Revolve", "success");
          } else {
            addToast("Revolve failed", "error");
            return;
          }
        } else if (pendingOperation.kind === "sweep") {
          const { normal } = getSketchPlaneDirections(plane);
          const path =
            pendingOperation.pathType === "line"
              ? {
                  type: "Line" as const,
                  start: origin,
                  end: {
                    x: origin.x + normal.x * pendingOperation.height,
                    y: origin.y + normal.y * pendingOperation.height,
                    z: origin.z + normal.z * pendingOperation.height,
                  },
                }
              : {
                  type: "Helix" as const,
                  radius: pendingOperation.radius,
                  pitch: pendingOperation.height / pendingOperation.turns,
                  height: pendingOperation.height,
                  turns: pendingOperation.turns,
                };
          const partId = addSweep(plane, origin, solidSegments, path);
          if (partId) {
            select(partId);
            if (pendingOperation.pathType === "line") {
              persistAssociativeData(partId);
            }
            analytics.sketchCompleted(constraints.length);
            addToast("Created Sweep", "success");
          } else {
            addToast("Sweep failed", "error");
            return;
          }
        } else if (pendingOperation.kind === "loft") {
          const allProfiles = exitLoftMode();
          if (allProfiles && allProfiles.length >= 2) {
            const partId = addLoft(
              allProfiles.map((p) => ({
                plane: p.plane,
                origin: p.origin,
                segments: p.segments,
              })),
              { closed: pendingOperation.closed },
            );
            if (partId) {
              select(partId);
              analytics.sketchCompleted(constraints.length);
              addToast("Created Loft", "success");
            }
          } else {
            addToast("Loft needs at least 2 profiles", "error");
            return;
          }
        }
      } catch (err) {
        console.error(`[sketch] ${pendingOperation.kind} commit failed:`, err);
        addToast(`${pendingOperation.kind} failed: ${String(err)}`, "error");
        return;
      }

      setPreviewMesh(null);
      clearOperation();
      exitSketchMode();
    }

    window.addEventListener("vcad:sketch-commit", handleCommit);
    return () => window.removeEventListener("vcad:sketch-commit", handleCommit);
  }, [
    active,
    pendingOperation,
    editingPartId,
    hasSegments,
    plane,
    origin,
    segments,
    referenceSegmentIndices,
    externalRefs,
    pendingFaceAttachment,
    constraints,
    constraints.length,
    addExtrude,
    addRevolve,
    addSweep,
    addLoft,
    updateFeatureSketch,
    exitLoftMode,
    select,
    addToast,
    setPreviewMesh,
    clearOperation,
    exitSketchMode,
  ]);

  if (!active) return null;

  return (
    <div className="space-y-1.5 text-sm px-2 pt-1.5 pb-2">
      {pendingOperation && (
        <OperationSection
          op={pendingOperation}
          hasSegments={hasSegments}
          profileCount={profiles.length}
          onSaveProfile={handleSaveProfile}
        />
      )}

      {selectedConstraint ? (
        <ConstraintSection
          constraint={selectedConstraint}
          index={selectedConstraintIndex!}
          bindNodeId={
            editingPartId
              ? ((useDocumentStore
                  .getState()
                  .parts.find((p) => p.id === editingPartId) as
                  | { sketchNodeId?: number }
                  | undefined)?.sketchNodeId ?? "draft")
              : "draft"
          }
          onUpdateParams={updateConstraintParams}
          onRemove={(i) => {
            removeConstraint(i);
            setSelectedConstraint(null);
          }}
        />
      ) : selectedSegment ? (
        <EntitySection
          segment={selectedSegment}
          index={selectedSegments[0]!}
          onClear={clearSelection}
          onDelete={() => removeSegments([selectedSegments[0]!])}
          onDeleteLoop={() => removeConnectedLoop(selectedSegments[0]!)}
        />
      ) : selectedSegments.length > 1 && constraintTool === "none" ? (
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="text-text">
            {tFmt("sketch.selected_multi", { count: String(selectedSegments.length) })}
          </span>
          <div className="flex items-center gap-2 text-[10px]">
            <button
              type="button"
              onClick={removeSelectedSegments}
              className="text-text-muted hover:text-red-400 flex items-center gap-1"
              title={t("tree.sketch.delete_selected")}
              aria-label={t("tree.sketch.delete_selected")}
            >
              <Trash size={10} />
              {t("sketch.delete")}
            </button>
            <button
              type="button"
              onClick={clearSelection}
              className="text-text-muted hover:text-text"
              aria-label={t("sketch.clear")}
            >
              {t("sketch.clear")}
            </button>
          </div>
        </div>
      ) : (
        <ToolSection
          tool={tool}
          constraintTool={constraintTool}
          segments={segments}
          selectedSegments={selectedSegments}
          selectedPoints={selectedPoints}
          onApplyConstraint={applyActiveConstraint}
          onClear={clearSelection}
        />
      )}
    </div>
  );
}
