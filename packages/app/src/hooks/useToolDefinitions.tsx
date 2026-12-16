import { useMemo, type ComponentType, type ReactNode } from "react";
import { Cube } from "@phosphor-icons/react/dist/ssr/Cube";
import { Cylinder } from "@phosphor-icons/react/dist/ssr/Cylinder";
import { Globe } from "@phosphor-icons/react/dist/ssr/Globe";
import { Unite } from "@phosphor-icons/react/dist/ssr/Unite";
import { Subtract } from "@phosphor-icons/react/dist/ssr/Subtract";
import { Intersect } from "@phosphor-icons/react/dist/ssr/Intersect";
import { ArrowsOutCardinal } from "@phosphor-icons/react/dist/ssr/ArrowsOutCardinal";
import { ArrowsClockwise } from "@phosphor-icons/react/dist/ssr/ArrowsClockwise";
import { ArrowsOut } from "@phosphor-icons/react/dist/ssr/ArrowsOut";
import { PencilSimple } from "@phosphor-icons/react/dist/ssr/PencilSimple";
import { Package } from "@phosphor-icons/react/dist/ssr/Package";
import { PlusSquare } from "@phosphor-icons/react/dist/ssr/PlusSquare";
import { LinkSimple } from "@phosphor-icons/react/dist/ssr/LinkSimple";
import { Cube as Cube3D } from "@phosphor-icons/react/dist/ssr/Cube";
import { Blueprint } from "@phosphor-icons/react/dist/ssr/Blueprint";
import { Download } from "@phosphor-icons/react/dist/ssr/Download";
import { Circle } from "@phosphor-icons/react/dist/ssr/Circle";
import { Octagon } from "@phosphor-icons/react/dist/ssr/Octagon";
import { CubeTransparent } from "@phosphor-icons/react/dist/ssr/CubeTransparent";
import { DotsThree } from "@phosphor-icons/react/dist/ssr/DotsThree";
import { ArrowsHorizontal } from "@phosphor-icons/react/dist/ssr/ArrowsHorizontal";
import { Play } from "@phosphor-icons/react/dist/ssr/Play";
import { Pause } from "@phosphor-icons/react/dist/ssr/Pause";
import { Stop } from "@phosphor-icons/react/dist/ssr/Stop";
import { FastForward } from "@phosphor-icons/react/dist/ssr/FastForward";
import { Printer } from "@phosphor-icons/react/dist/ssr/Printer";
import { Export } from "@phosphor-icons/react/dist/ssr/Export";
import { Sparkle } from "@phosphor-icons/react/dist/ssr/Sparkle";
import { Path } from "@phosphor-icons/react/dist/ssr/Path";
import { Circuitry } from "@phosphor-icons/react/dist/ssr/Circuitry";
import { Gauge } from "@phosphor-icons/react/dist/ssr/Gauge";
import { Scissors } from "@phosphor-icons/react/dist/ssr/Scissors";
import { TextT } from "@phosphor-icons/react/dist/ssr/TextT";
import { ArrowUp } from "@phosphor-icons/react/dist/ssr/ArrowUp";
import { Spiral } from "@phosphor-icons/react/dist/ssr/Spiral";
import { Stack } from "@phosphor-icons/react/dist/ssr/Stack";
import { LineSegment } from "@phosphor-icons/react/dist/ssr/LineSegment";
import { Rectangle } from "@phosphor-icons/react/dist/ssr/Rectangle";
import { ArrowsVertical } from "@phosphor-icons/react/dist/ssr/ArrowsVertical";
import { Ruler } from "@phosphor-icons/react/dist/ssr/Ruler";
import { GitBranch } from "@phosphor-icons/react/dist/ssr/GitBranch";
import { Equals } from "@phosphor-icons/react/dist/ssr/Equals";
import { GridFour } from "@phosphor-icons/react/dist/ssr/GridFour";
import { Crosshair } from "@phosphor-icons/react/dist/ssr/Crosshair";
import { Cursor } from "@phosphor-icons/react/dist/ssr/Cursor";
import { ArrowsMerge } from "@phosphor-icons/react/dist/ssr/ArrowsMerge";
import { Dot } from "@phosphor-icons/react/dist/ssr/Dot";
import { CircleHalfTilt } from "@phosphor-icons/react/dist/ssr/CircleHalfTilt";
import { CirclesThree } from "@phosphor-icons/react/dist/ssr/CirclesThree";
import { Target } from "@phosphor-icons/react/dist/ssr/Target";
import { PushPin } from "@phosphor-icons/react/dist/ssr/PushPin";
import { ArrowsSplit } from "@phosphor-icons/react/dist/ssr/ArrowsSplit";
import { CompassTool } from "@phosphor-icons/react/dist/ssr/CompassTool";
import { CrosshairSimple } from "@phosphor-icons/react/dist/ssr/CrosshairSimple";
import { ArrowsInLineHorizontal } from "@phosphor-icons/react/dist/ssr/ArrowsInLineHorizontal";
import { FlipHorizontal } from "@phosphor-icons/react/dist/ssr/FlipHorizontal";
import { ArrowsLeftRight } from "@phosphor-icons/react/dist/ssr/ArrowsLeftRight";
import { ArrowsOutLineVertical } from "@phosphor-icons/react/dist/ssr/ArrowsOutLineVertical";
import { Angle } from "@phosphor-icons/react/dist/ssr/Angle";
import { Compass } from "@phosphor-icons/react/dist/ssr/Compass";
import { ArrowsOutLineHorizontal } from "@phosphor-icons/react/dist/ssr/ArrowsOutLineHorizontal";
import { ArrowsDownUp } from "@phosphor-icons/react/dist/ssr/ArrowsDownUp";
import { CircleHalf } from "@phosphor-icons/react/dist/ssr/CircleHalf";

import {
  useDocumentStore,
  useUiStore,
  useSketchStore,
  useEngineStore,
  useSimulationStore,
  useRecordingStore,
  exportStlBlob,
  exportGltfBlob,
  exportStepBlob,
  isStitchEligible,
  getPcbNodeIds,
  getNodePcb,
  defaultPendingOperation,
  CONSTRAINT_SPECS,
  ALL_CONSTRAINT_TOOLS,
  isConstraintSelectionReady,
  t,
  tFmt,
  type ActiveConstraintTool,
  type ToolbarTab,
  type PrimitiveKind,
  type BooleanType,
  type PendingOperation,
} from "@vcad/core";
import { exportFabFiles } from "@vcad/engine";
import { zipSync, strToU8 } from "fflate";
import { useLocaleStore } from "@/stores/locale-store";
import { TAB_COLORS } from "@/components/ui/toolbar-constants";
import { useDrawingStore } from "@/stores/drawing-store";
import { useSlicerStore } from "@/stores/slicer-store";
import { useCamStore } from "@/stores/cam-store";
import { useAnalyzeStore } from "@/stores/analyze-store";
import { useElectronicsStore } from "@/stores/electronics-store";
import { useEmbroideryStore } from "@/stores/embroidery-store";
import { useOutputStore } from "@/stores/output-store";
import { useNotificationStore } from "@/stores/notification-store";
import { useOnboardingStore, type GuidedFlowStep } from "@/stores/onboarding-store";
import { analytics } from "@/lib/analytics";
import { downloadBlob } from "@/lib/download";

export type ToolIcon = ComponentType<{
  size?: number;
  weight?: "regular" | "fill";
  className?: string;
}>;

/** Optional visual group within the Sketch tab so geometric and dimensional constraints render in clean sections. */
export type SketchToolGroup = "ops" | "draw" | "geom" | "dim" | "snap";

const CONSTRAINT_ICONS: Record<ActiveConstraintTool, ToolIcon> = {
  coincident: ArrowsMerge,
  pointOnLine: Dot,
  parallel: GitBranch,
  perpendicular: GitBranch,
  horizontal: ArrowsHorizontal,
  vertical: ArrowsVertical,
  tangent: CircleHalfTilt,
  equal: Equals,
  equalRadius: CirclesThree,
  concentric: Target,
  fixed: PushPin,
  offsetCoincident: ArrowsSplit,
  pointOnCircle: CompassTool,
  lineThroughCenter: CrosshairSimple,
  midpoint: ArrowsInLineHorizontal,
  symmetric: FlipHorizontal,
  distance: ArrowsLeftRight,
  pointLineDistance: ArrowsOutLineVertical,
  lineLineDistance: ArrowsOutLineVertical,
  angle: Angle,
  radius: Compass,
  length: Ruler,
  horizontalDistance: ArrowsOutLineHorizontal,
  verticalDistance: ArrowsDownUp,
  diameter: CircleHalf,
};

/** A single tool button, shared between desktop ToolPalette and MobileToolPalette. */
export interface ToolDef {
  id: string;
  tab: ToolbarTab;
  group?: SketchToolGroup;
  label: string;
  tooltip: string;
  icon: ToolIcon;
  shortcut?: string;
  enabled: boolean;
  active?: boolean;
  pulse?: boolean;
  iconColor?: string;
  /** Optional override classes for the desktop ToolbarButton wrapper. */
  className?: string;
  labelClassName?: string;
  onClick: () => void;
}

export interface ToolTabMeta {
  id: ToolbarTab;
  label: string;
  icon: ToolIcon;
}

export function getAllTabs(): ToolTabMeta[] {
  return [
    { id: "create", label: t("toolbar.tab.create"), icon: Cube },
    { id: "sketch", label: t("toolbar.tab.sketch"), icon: PencilSimple },
    { id: "transform", label: t("toolbar.tab.transform"), icon: ArrowsOutCardinal },
    { id: "combine", label: t("toolbar.tab.combine"), icon: Unite },
    { id: "modify", label: t("toolbar.tab.modify"), icon: Circle },
    { id: "assembly", label: t("toolbar.tab.assembly"), icon: Package },
    { id: "simulate", label: t("toolbar.tab.simulate"), icon: Play },
    { id: "build", label: t("toolbar.tab.export"), icon: Export },
    { id: "circuit", label: t("toolbar.tab.circuit"), icon: Circuitry },
  ];
}

/** @deprecated Use getAllTabs() for i18n support */
export const ALL_TABS: ToolTabMeta[] = getAllTabs();

const PRIMITIVE_DEFS: { kind: PrimitiveKind; icon: ToolIcon; labelKey: "toolbar.tool.box" | "toolbar.tool.cyl" | "toolbar.tool.sph" }[] = [
  { kind: "cube", icon: Cube, labelKey: "toolbar.tool.box" },
  { kind: "cylinder", icon: Cylinder, labelKey: "toolbar.tool.cyl" },
  { kind: "sphere", icon: Globe, labelKey: "toolbar.tool.sph" },
];

const BOOLEAN_DEFS: {
  type: BooleanType;
  icon: ToolIcon;
  labelKey: "toolbar.tool.union" | "toolbar.tool.diff" | "toolbar.tool.isect";
  shortcut: string;
}[] = [
  { type: "union", icon: Unite, labelKey: "toolbar.tool.union", shortcut: "⌘⇧U" },
  { type: "difference", icon: Subtract, labelKey: "toolbar.tool.diff", shortcut: "⌘⇧D" },
  { type: "intersection", icon: Intersect, labelKey: "toolbar.tool.isect", shortcut: "⌘⇧I" },
];

/** Dispatch helper for the modify dialogs, which are owned by ToolDialogs. */
function dispatch(name: string) {
  window.dispatchEvent(new CustomEvent(name));
}

/**
 * Shared hook that produces the live tool definitions for both the desktop
 * ToolPalette and the mobile MobileToolPalette. Every interactive control in
 * the tool palette maps to a ToolDef — the consumers only have to decide how
 * to render it.
 *
 * Tab-level extras (like the simulation speed slider) are returned via
 * `renderExtras`, which is a render-prop so callers can inject their own
 * wrapper styling.
 */
export function useToolDefinitions(): {
  byTab: Record<ToolbarTab, ToolDef[]>;
  tabs: ToolTabMeta[];
  renderSimulateExtras: (opts?: { compact?: boolean }) => ReactNode;
} {
  const locale = useLocaleStore((s) => s.locale);

  // Document
  const addPrimitive = useDocumentStore((s) => s.addPrimitive);
  const applyBoolean = useDocumentStore((s) => s.applyBoolean);
  const createPartDef = useDocumentStore((s) => s.createPartDef);
  const document = useDocumentStore((s) => s.document);
  const parts = useDocumentStore((s) => s.parts);

  // UI
  const select = useUiStore((s) => s.select);
  const selectedPartIds = useUiStore((s) => s.selectedPartIds);
  const transformMode = useUiStore((s) => s.transformMode);
  const setTransformMode = useUiStore((s) => s.setTransformMode);

  // Sketch
  const enterSketchMode = useSketchStore((s) => s.enterSketchMode);
  const enterFaceSelectionMode = useSketchStore((s) => s.enterFaceSelectionMode);
  const sketchActive = useSketchStore((s) => s.active);
  const faceSelectionMode = useSketchStore((s) => s.faceSelectionMode);
  const sketchTool = useSketchStore((s) => s.tool);
  const sketchConstraintTool = useSketchStore((s) => s.constraintTool);
  const sketchSegments = useSketchStore((s) => s.segments);
  const sketchSegmentCount = sketchSegments.length;
  const sketchConstraintCount = useSketchStore((s) => s.constraints.length);
  const sketchSelectedSegments = useSketchStore((s) => s.selectedSegments);
  const sketchSelectedPoints = useSketchStore((s) => s.selectedPoints);
  const sketchPendingOp = useSketchStore((s) => s.pendingOperation);
  const sketchLoftMode = useSketchStore((s) => s.loftMode);
  const sketchExternalRefMode = useSketchStore((s) => s.externalRefMode);
  const setSketchExternalRefMode = useSketchStore((s) => s.setExternalRefMode);
  const setSketchTool = useSketchStore((s) => s.setTool);
  const setSketchConstraintTool = useSketchStore((s) => s.setConstraintTool);
  const sketchClearSelection = useSketchStore((s) => s.clearSelection);
  const sketchBeginOperation = useSketchStore((s) => s.beginOperation);
  const sketchSolve = useSketchStore((s) => s.solveSketch);
  const sketchApplyActiveConstraint = useSketchStore((s) => s.applyActiveConstraint);
  const gridSnap = useUiStore((s) => s.gridSnap);
  const pointSnap = useUiStore((s) => s.pointSnap);
  const toggleGridSnap = useUiStore((s) => s.toggleGridSnap);
  const togglePointSnap = useUiStore((s) => s.togglePointSnap);

  // Drawing
  const viewMode = useDrawingStore((s) => s.viewMode);
  const setViewMode = useDrawingStore((s) => s.setViewMode);

  // Engine
  const scene = useEngineStore((s) => s.scene);
  const hasSceneParts = Boolean(scene?.parts?.length);
  const hasPcb = getPcbNodeIds(document).length > 0;

  // Simulation
  const simMode = useSimulationStore((s) => s.mode);
  const physicsAvailable = useSimulationStore((s) => s.physicsAvailable);
  const playbackSpeed = useSimulationStore((s) => s.playbackSpeed);
  const playSim = useSimulationStore((s) => s.play);
  const pauseSim = useSimulationStore((s) => s.pause);
  const stopSim = useSimulationStore((s) => s.stop);
  const stepSim = useSimulationStore((s) => s.step);
  const setPlaybackSpeed = useSimulationStore((s) => s.setPlaybackSpeed);

  // Recording
  const recordingStatus = useRecordingStore((s) => s.status);
  const startRecording = useRecordingStore((s) => s.start);
  const stopRecording = useRecordingStore((s) => s.stop);

  // Onboarding (guided flow pulses)
  const guidedFlowActive = useOnboardingStore((s) => s.guidedFlowActive);
  const guidedFlowStep = useOnboardingStore((s) => s.guidedFlowStep);
  const advanceGuidedFlow = useOnboardingStore((s) => s.advanceGuidedFlow);

  // Output
  const openQuotePanel = useOutputStore((s) => s.openQuotePanel);
  const selectedMaterial = useOutputStore((s) => s.selectedMaterial);
  // Read the cached price the QuotePanel populates via estimateCost.
  // The tooltip is a glance-target — null when the panel hasn't run
  // yet for this scene; opening the panel populates the cache and the
  // tooltip catches up on the next render.
  const estimatedPrice = useOutputStore(
    (s) => s.cachedPrices[selectedMaterial],
  );

  // Derived selection state
  const hasSelection = selectedPartIds.size > 0;
  const hasTwoSelected = selectedPartIds.size === 2;
  const hasPartDefs = Boolean(
    document.partDefs && Object.keys(document.partDefs).length > 0,
  );
  const hasInstances = Boolean(document.instances && document.instances.length > 0);
  const hasJoints = Boolean(document.joints && document.joints.length > 0);
  const hasOnePartSelected =
    selectedPartIds.size === 1 && parts.some((p) => selectedPartIds.has(p.id));
  const selectedInstanceIds = Array.from(selectedPartIds).filter((id) =>
    document.instances?.some((i) => i.id === id),
  );
  const hasTwoInstancesSelected = selectedInstanceIds.length === 2;
  const selectedPartId = hasOnePartSelected
    ? Array.from(selectedPartIds).find((id) => parts.some((p) => p.id === id)) ?? null
    : null;
  const selectedPartStitchEligible = selectedPartId
    ? (() => {
        const p = parts.find((pp) => pp.id === selectedPartId);
        return p ? isStitchEligible(p) : false;
      })()
    : false;

  void hasInstances;

  const buildLabel = t("toolbar.tool.build");
  const buildTooltip = !hasSceneParts
    ? tFmt("toolbar.tip.add_geometry", { label: buildLabel })
    : estimatedPrice
      ? tFmt("toolbar.tip.build_price", { price: estimatedPrice.toFixed(0) })
      : buildLabel;

  const byTab = useMemo<Record<ToolbarTab, ToolDef[]>>(() => {
    const color = (tab: ToolbarTab) => TAB_COLORS[tab];
    const shouldPulse = (step: GuidedFlowStep, extra: boolean = true): boolean =>
      guidedFlowActive && guidedFlowStep === step && extra;

    function handleAddPrimitive(kind: PrimitiveKind) {
      const partId = addPrimitive(kind);
      select(partId);
      setTransformMode("translate");
      analytics.primitiveAdded(kind);
      if (guidedFlowActive) {
        if (guidedFlowStep === "add-cube" && kind === "cube") advanceGuidedFlow();
        else if (guidedFlowStep === "add-cylinder" && kind === "cylinder")
          advanceGuidedFlow();
      }
    }

    function handleBoolean(type: BooleanType) {
      if (!hasTwoSelected) return;
      const ids = Array.from(selectedPartIds);
      const newId = applyBoolean(type, ids[0]!, ids[1]!);
      if (newId) select(newId);
      analytics.booleanApplied(type);
      if (guidedFlowActive && guidedFlowStep === "subtract" && type === "difference") {
        advanceGuidedFlow();
      }
    }

    function handleCreatePartDef() {
      if (!hasOnePartSelected) return;
      const partId = Array.from(selectedPartIds)[0]!;
      const partDefId = createPartDef(partId);
      if (partDefId) {
        const instance = document.instances?.find((i) => i.partDefId === partDefId);
        if (instance) select(instance.id);
      }
    }

    const create: ToolDef[] = [
      ...PRIMITIVE_DEFS.map(({ kind, icon, labelKey }) => {
        const label = t(labelKey);
        return {
          id: `create-${kind}`,
          tab: "create" as const,
          label,
          tooltip: tFmt("toolbar.tip.add", { label }),
          icon,
          enabled: !sketchActive,
          pulse:
            (kind === "cube" && shouldPulse("add-cube")) ||
            (kind === "cylinder" && shouldPulse("add-cylinder")),
          iconColor: color("create"),
          onClick: () => handleAddPrimitive(kind),
        };
      }),
      {
        id: "create-sketch",
        tab: "create",
        label: t("toolbar.tool.sketch"),
        tooltip: t("toolbar.tip.sketch"),
        icon: PencilSimple,
        shortcut: "S",
        enabled: !sketchActive,
        active: faceSelectionMode,
        iconColor: color("create"),
        onClick: () => {
          analytics.sketchStarted();
          if (parts.length > 0) enterFaceSelectionMode();
          else enterSketchMode("XY");
        },
      },
      {
        id: "create-text",
        tab: "create",
        label: t("toolbar.tool.text"),
        tooltip: t("toolbar.tip.text"),
        icon: TextT,
        enabled: !sketchActive,
        iconColor: color("create"),
        onClick: () => dispatch("vcad:open-text-dialog"),
      },
      {
        id: "create-pcb",
        tab: "create",
        label: t("toolbar.tool.pcb"),
        tooltip: t("toolbar.tip.pcb"),
        icon: Circuitry,
        enabled: !sketchActive,
        iconColor: color("create"),
        onClick: () => dispatch("vcad:open-pcb-dialog"),
      },
    ];

    const moveLabel = t("toolbar.tool.move");
    const rotateLabel = t("toolbar.tool.rotate");
    const scaleLabel = t("toolbar.tool.scale");
    const transform: ToolDef[] = [
      {
        id: "transform-move",
        tab: "transform",
        label: moveLabel,
        tooltip: !hasSelection ? tFmt("toolbar.tip.select_part", { label: moveLabel }) : `${moveLabel} (M)`,
        icon: ArrowsOutCardinal,
        shortcut: "M",
        enabled: hasSelection && viewMode !== "2d",
        active: hasSelection && transformMode === "translate",
        iconColor: color("transform"),
        onClick: () => setTransformMode("translate"),
      },
      {
        id: "transform-rotate",
        tab: "transform",
        label: rotateLabel,
        tooltip: !hasSelection ? tFmt("toolbar.tip.select_part", { label: rotateLabel }) : `${rotateLabel} (R)`,
        icon: ArrowsClockwise,
        shortcut: "R",
        enabled: hasSelection && viewMode !== "2d",
        active: hasSelection && transformMode === "rotate",
        iconColor: color("transform"),
        onClick: () => setTransformMode("rotate"),
      },
      {
        id: "transform-scale",
        tab: "transform",
        label: scaleLabel,
        tooltip: !hasSelection ? tFmt("toolbar.tip.select_part", { label: scaleLabel }) : `${scaleLabel} (S)`,
        icon: ArrowsOut,
        shortcut: "S",
        enabled: hasSelection && viewMode !== "2d",
        active: hasSelection && transformMode === "scale",
        iconColor: color("transform"),
        onClick: () => setTransformMode("scale"),
      },
    ];

    const combine: ToolDef[] = BOOLEAN_DEFS.map(({ type, icon, labelKey, shortcut }) => {
      const label = t(labelKey);
      return {
        id: `combine-${type}`,
        tab: "combine" as const,
        label,
        tooltip: !hasTwoSelected
          ? tFmt("toolbar.tip.select_2parts", { label })
          : `${label} (${shortcut})`,
        icon,
        shortcut,
        enabled: hasTwoSelected,
        pulse: type === "difference" && shouldPulse("subtract"),
        iconColor: color("combine"),
        onClick: () => handleBoolean(type),
      };
    });

    const modifyEnabled = hasOnePartSelected && !sketchActive;
    const filletLabel = t("toolbar.tool.fillet");
    const chamferLabel = t("toolbar.tool.chamfer");
    const shellLabel = t("toolbar.tool.shell");
    const patternLabel = t("toolbar.tool.pattern");
    const mirrorLabel = t("toolbar.tool.mirror");
    const stitchLabel = t("toolbar.tool.stitch");
    const modify: ToolDef[] = [
      {
        id: "modify-fillet",
        tab: "modify",
        label: filletLabel,
        tooltip: !hasOnePartSelected ? tFmt("toolbar.tip.select_part", { label: filletLabel }) : filletLabel,
        icon: Circle,
        enabled: modifyEnabled,
        iconColor: color("modify"),
        onClick: () => dispatch("vcad:apply-fillet"),
      },
      {
        id: "modify-chamfer",
        tab: "modify",
        label: chamferLabel,
        tooltip: !hasOnePartSelected ? tFmt("toolbar.tip.select_part", { label: chamferLabel }) : chamferLabel,
        icon: Octagon,
        enabled: modifyEnabled,
        iconColor: color("modify"),
        onClick: () => dispatch("vcad:apply-chamfer"),
      },
      {
        id: "modify-shell",
        tab: "modify",
        label: shellLabel,
        tooltip: !hasOnePartSelected ? tFmt("toolbar.tip.select_part", { label: shellLabel }) : shellLabel,
        icon: CubeTransparent,
        enabled: modifyEnabled,
        iconColor: color("modify"),
        onClick: () => dispatch("vcad:apply-shell"),
      },
      {
        id: "modify-pattern",
        tab: "modify",
        label: patternLabel,
        tooltip: !hasOnePartSelected ? tFmt("toolbar.tip.select_part", { label: patternLabel }) : patternLabel,
        icon: DotsThree,
        enabled: modifyEnabled,
        iconColor: color("modify"),
        onClick: () => dispatch("vcad:apply-pattern"),
      },
      {
        id: "modify-mirror",
        tab: "modify",
        label: mirrorLabel,
        tooltip: !hasOnePartSelected ? tFmt("toolbar.tip.select_part", { label: mirrorLabel }) : mirrorLabel,
        icon: ArrowsHorizontal,
        enabled: modifyEnabled,
        iconColor: color("modify"),
        onClick: () => dispatch("vcad:apply-mirror"),
      },
      {
        id: "modify-stitch",
        tab: "modify",
        label: stitchLabel,
        tooltip: !hasOnePartSelected
          ? tFmt("toolbar.tip.select_part", { label: stitchLabel })
          : !selectedPartStitchEligible
            ? t("toolbar.tip.stitch_req")
            : stitchLabel,
        icon: Scissors,
        enabled: modifyEnabled && selectedPartStitchEligible,
        iconColor: color("modify"),
        onClick: () => dispatch("vcad:apply-stitch"),
      },
    ];

    const createPartLabel = t("toolbar.tool.part");
    const assembly: ToolDef[] = [
      {
        id: "assembly-create-part",
        tab: "assembly",
        label: createPartLabel,
        tooltip: !hasOnePartSelected
          ? tFmt("toolbar.tip.select_part", { label: createPartLabel })
          : t("toolbar.tip.create_part"),
        icon: Package,
        enabled: hasOnePartSelected && !sketchActive,
        iconColor: color("assembly"),
        onClick: handleCreatePartDef,
      },
      {
        id: "assembly-insert",
        tab: "assembly",
        label: t("toolbar.tool.instance"),
        tooltip: !hasPartDefs
          ? t("toolbar.tip.insert_need")
          : t("toolbar.tip.insert"),
        icon: PlusSquare,
        enabled: hasPartDefs && !sketchActive,
        iconColor: color("assembly"),
        onClick: () => dispatch("vcad:insert-instance"),
      },
      {
        id: "assembly-joint",
        tab: "assembly",
        label: t("toolbar.tool.joint"),
        tooltip: !hasTwoInstancesSelected
          ? t("toolbar.tip.joint_need")
          : t("toolbar.tip.joint"),
        icon: LinkSimple,
        enabled: hasTwoInstancesSelected && !sketchActive,
        iconColor: color("assembly"),
        onClick: () => dispatch("vcad:open-joint-dialog"),
      },
    ];

    const playLabel = t("toolbar.tool.play");
    const stopLabel = t("toolbar.tool.stop");
    const stepLabel = t("toolbar.tool.step");
    const recordLabel = t("toolbar.tool.record");
    const simulate: ToolDef[] = [
      {
        id: "simulate-play",
        tab: "simulate",
        label: simMode === "running" ? t("toolbar.tool.pause") : playLabel,
        tooltip: !hasJoints
          ? tFmt("toolbar.tip.add_joints", { label: playLabel })
          : simMode === "running"
            ? t("toolbar.tip.pause")
            : t("toolbar.tip.play"),
        icon: simMode === "running" ? Pause : Play,
        enabled: hasJoints && physicsAvailable && !sketchActive,
        active: simMode === "running",
        iconColor: color("simulate"),
        onClick: () => {
          if (simMode === "running") {
            pauseSim();
          } else {
            analytics.physicsSimulationRun();
            playSim();
          }
        },
      },
      {
        id: "simulate-stop",
        tab: "simulate",
        label: stopLabel,
        tooltip: !hasJoints ? tFmt("toolbar.tip.add_joints", { label: stopLabel }) : t("toolbar.tip.stop"),
        icon: Stop,
        enabled: hasJoints && simMode !== "off" && !sketchActive,
        iconColor: color("simulate"),
        onClick: stopSim,
      },
      {
        id: "simulate-step",
        tab: "simulate",
        label: stepLabel,
        tooltip: !hasJoints ? tFmt("toolbar.tip.add_joints", { label: stepLabel }) : t("toolbar.tip.step"),
        icon: FastForward,
        enabled:
          hasJoints && simMode !== "running" && physicsAvailable && !sketchActive,
        iconColor: color("simulate"),
        onClick: stepSim,
      },
      {
        id: "simulate-record",
        tab: "simulate",
        label:
          recordingStatus === "recording" || recordingStatus === "paused"
            ? t("toolbar.tool.stop_record")
            : recordingStatus === "saving"
              ? t("toolbar.tool.saving")
              : recordLabel,
        tooltip: !hasJoints
          ? tFmt("toolbar.tip.add_joints", { label: recordLabel })
          : !physicsAvailable
            ? t("toolbar.tip.record_unavail")
            : recordingStatus === "recording" || recordingStatus === "paused"
              ? t("toolbar.tip.record_stop")
              : recordingStatus === "saving"
                ? t("toolbar.tip.record_saving")
                : t("toolbar.tip.record"),
        icon: Circle,
        enabled:
          hasJoints &&
          physicsAvailable &&
          !sketchActive &&
          recordingStatus !== "saving",
        active:
          recordingStatus === "recording" || recordingStatus === "paused",
        pulse: recordingStatus === "recording",
        iconColor:
          recordingStatus === "recording" || recordingStatus === "paused"
            ? "text-red-500"
            : color("simulate"),
        onClick: () => {
          if (recordingStatus === "recording" || recordingStatus === "paused") {
            stopRecording();
          } else if (recordingStatus === "idle") {
            startRecording();
            if (simMode !== "running") {
              analytics.physicsSimulationRun();
              playSim();
            }
          }
        },
      },
      {
        id: "simulate-analyze",
        tab: "simulate",
        label: t("toolbar.tool.analyze"),
        tooltip: t("toolbar.tip.analyze"),
        icon: Gauge,
        enabled: !sketchActive,
        iconColor: color("simulate"),
        onClick: () => useAnalyzeStore.getState().openPanel(),
      },
    ];

    const stlLabel = t("toolbar.tool.stl");
    const glbLabel = t("toolbar.tool.glb");
    const stepExpLabel = t("toolbar.tool.step_export");
    const printLabel = t("toolbar.tool.print");
    const build: ToolDef[] = [
      {
        id: "build-build",
        tab: "build",
        label: t("toolbar.tool.build"),
        tooltip: buildTooltip,
        icon: Sparkle,
        enabled: hasSceneParts,
        iconColor: "text-brand",
        className: "bg-brand/10 hover:bg-brand/20 rounded",
        labelClassName: "text-brand font-medium",
        onClick: () => {
          analytics.quotePanelOpened();
          window.dispatchEvent(new CustomEvent("vcad:hero-view"));
          openQuotePanel();
        },
      },
      {
        id: "build-3d",
        tab: "build",
        label: t("toolbar.tool.view3d"),
        tooltip: t("toolbar.tip.view3d"),
        icon: Cube3D,
        enabled: true,
        active: viewMode === "3d",
        iconColor: color("build"),
        onClick: () => setViewMode("3d"),
      },
      {
        id: "build-2d",
        tab: "build",
        label: t("toolbar.tool.view2d"),
        tooltip: t("toolbar.tip.view2d"),
        icon: Blueprint,
        enabled: true,
        active: viewMode === "2d",
        iconColor: color("build"),
        onClick: () => setViewMode("2d"),
      },
      {
        id: "build-stl",
        tab: "build",
        label: stlLabel,
        tooltip: hasSceneParts ? tFmt("toolbar.tip.export_fmt", { fmt: "STL" }) : tFmt("toolbar.tip.add_geometry", { label: stlLabel }),
        icon: Download,
        enabled: hasSceneParts,
        iconColor: color("build"),
        onClick: () => {
          if (!scene) return;
          analytics.exportStarted("stl");
          const blob = exportStlBlob(scene);
          downloadBlob(blob, "model.stl");
          analytics.documentExported("stl");
          analytics.exportCompleted("stl");
          useNotificationStore.getState().addToast("Exported model.stl", "success");
        },
      },
      {
        id: "build-glb",
        tab: "build",
        label: glbLabel,
        tooltip: hasSceneParts ? tFmt("toolbar.tip.export_fmt", { fmt: "GLB" }) : tFmt("toolbar.tip.add_geometry", { label: glbLabel }),
        icon: Download,
        enabled: hasSceneParts,
        iconColor: color("build"),
        onClick: () => {
          if (!scene) return;
          analytics.exportStarted("glb");
          const blob = exportGltfBlob(scene);
          downloadBlob(blob, "model.glb");
          analytics.documentExported("glb");
          analytics.exportCompleted("glb");
          useNotificationStore.getState().addToast("Exported model.glb", "success");
        },
      },
      {
        id: "build-step",
        tab: "build",
        label: stepExpLabel,
        tooltip: hasSceneParts ? tFmt("toolbar.tip.export_fmt", { fmt: "STEP" }) : tFmt("toolbar.tip.add_geometry", { label: stepExpLabel }),
        icon: Download,
        enabled: hasSceneParts,
        iconColor: color("build"),
        onClick: () => {
          if (!scene) return;
          analytics.exportStarted("step");
          try {
            const blob = exportStepBlob(scene);
            downloadBlob(blob, "model.step");
            analytics.documentExported("step");
            analytics.exportCompleted("step");
            useNotificationStore
              .getState()
              .addToast("Exported model.step", "success");
          } catch (e) {
            useNotificationStore
              .getState()
              .addToast(
                e instanceof Error ? e.message : "STEP export failed",
                "error",
              );
          }
        },
      },
      {
        id: "build-gerber",
        tab: "build",
        label: t("toolbar.tool.gerber"),
        tooltip: hasPcb
          ? t("toolbar.tip.gerber")
          : t("toolbar.tip.gerber_need"),
        icon: Download,
        enabled: hasPcb,
        iconColor: color("build"),
        onClick: () => {
          void (async () => {
            const doc = useDocumentStore.getState().document;
            const boardIds = getPcbNodeIds(doc);
            const pcb = boardIds.length > 0 ? getNodePcb(doc, boardIds[0]!) : null;
            if (!pcb) return;
            analytics.exportStarted("gerber");
            const files = await exportFabFiles(pcb);
            if (!files || files.length === 0) {
              useNotificationStore
                .getState()
                .addToast("Gerber export failed", "error");
              return;
            }
            const entries: Record<string, Uint8Array> = {};
            for (const f of files) entries[f.name] = strToU8(f.content);
            const blob = new Blob([zipSync(entries)], { type: "application/zip" });
            downloadBlob(blob, "gerbers.zip");
            analytics.documentExported("gerber");
            analytics.exportCompleted("gerber");
            useNotificationStore
              .getState()
              .addToast(`Exported gerbers.zip (${files.length} files)`, "success");
          })();
        },
      },
      {
        id: "build-print",
        tab: "build",
        label: printLabel,
        tooltip: hasSceneParts ? t("toolbar.tip.print") : tFmt("toolbar.tip.add_geometry", { label: printLabel }),
        icon: Printer,
        enabled: hasSceneParts && !sketchActive,
        iconColor: color("build"),
        onClick: () => {
          analytics.printPanelOpened();
          useSlicerStore.getState().openPrintPanel();
        },
      },
      {
        id: "build-cam",
        tab: "build",
        label: t("toolbar.tool.cam"),
        tooltip: t("toolbar.tip.cam"),
        icon: Path,
        enabled: !sketchActive,
        iconColor: color("build"),
        onClick: () => useCamStore.getState().openCamPanel(),
      },
      {
        id: "build-ecad",
        tab: "build",
        label: t("toolbar.tool.ecad"),
        tooltip: t("toolbar.tip.ecad"),
        icon: Circuitry,
        enabled: !sketchActive,
        iconColor: color("build"),
        onClick: () => {
          const doc = useDocumentStore.getState().document;
          const boardIds = getPcbNodeIds(doc);
          if (boardIds.length > 0) {
            useElectronicsStore.getState().enter();
          } else {
            dispatch("vcad:open-pcb-dialog");
          }
        },
      },
      {
        id: "build-emb",
        tab: "build",
        label: t("toolbar.tool.emb"),
        tooltip: t("toolbar.tip.emb"),
        icon: Scissors,
        enabled: !sketchActive,
        iconColor: color("build"),
        onClick: () => useEmbroideryStore.getState().openPanel(),
      },
    ];

    function handleBeginOperation(kind: PendingOperation["kind"]) {
      sketchBeginOperation(defaultPendingOperation(kind));
      if (!sketchActive) {
        if (parts.length > 0) enterFaceSelectionMode();
        else enterSketchMode("XY");
      }
    }

    const opActive = (kind: PendingOperation["kind"]) =>
      sketchPendingOp?.kind === kind;

    const sketchOps: ToolDef[] = [
      {
        id: "sketch-extrude",
        tab: "sketch",
        group: "ops",
        label: t("toolbar.tool.extrude"),
        tooltip: t("toolbar.tip.extrude"),
        icon: ArrowUp,
        shortcut: "E",
        enabled: true,
        active: opActive("extrude"),
        iconColor: color("sketch"),
        onClick: () => handleBeginOperation("extrude"),
      },
      {
        id: "sketch-revolve",
        tab: "sketch",
        group: "ops",
        label: t("toolbar.tool.revolve"),
        tooltip: t("toolbar.tip.revolve"),
        icon: ArrowsClockwise,
        enabled: true,
        active: opActive("revolve"),
        iconColor: color("sketch"),
        onClick: () => handleBeginOperation("revolve"),
      },
      {
        id: "sketch-sweep",
        tab: "sketch",
        group: "ops",
        label: t("toolbar.tool.sweep"),
        tooltip: t("toolbar.tip.sweep"),
        icon: Spiral,
        enabled: true,
        active: opActive("sweep"),
        iconColor: color("sketch"),
        onClick: () => handleBeginOperation("sweep"),
      },
      {
        id: "sketch-loft",
        tab: "sketch",
        group: "ops",
        label: t("toolbar.tool.loft"),
        tooltip: t("toolbar.tip.loft"),
        icon: Stack,
        enabled: true,
        active: opActive("loft") || sketchLoftMode,
        iconColor: color("sketch"),
        onClick: () => handleBeginOperation("loft"),
      },
    ];

    const sketchDraw: ToolDef[] = [
      {
        id: "sketch-select",
        tab: "sketch",
        group: "draw",
        label: t("toolbar.tool.select"),
        tooltip: t("toolbar.tip.select"),
        icon: Cursor,
        shortcut: "V",
        enabled: sketchActive,
        active: sketchActive && sketchTool === "select" && sketchConstraintTool === "none",
        iconColor: color("sketch"),
        onClick: () => {
          setSketchTool("select");
        },
      },
      {
        id: "sketch-line",
        tab: "sketch",
        group: "draw",
        label: t("toolbar.tool.line"),
        tooltip: t("toolbar.tip.line"),
        icon: LineSegment,
        shortcut: "L",
        enabled: sketchActive,
        active: sketchActive && sketchTool === "line" && sketchConstraintTool === "none",
        iconColor: color("sketch"),
        onClick: () => {
          sketchClearSelection();
          setSketchTool("line");
        },
      },
      {
        id: "sketch-rectangle",
        tab: "sketch",
        group: "draw",
        label: t("toolbar.tool.rect"),
        tooltip: t("toolbar.tip.rect"),
        icon: Rectangle,
        shortcut: "R",
        enabled: sketchActive,
        active: sketchActive && sketchTool === "rectangle" && sketchConstraintTool === "none",
        iconColor: color("sketch"),
        onClick: () => {
          sketchClearSelection();
          setSketchTool("rectangle");
        },
      },
      {
        id: "sketch-circle",
        tab: "sketch",
        group: "draw",
        label: t("toolbar.tool.circle"),
        tooltip: t("toolbar.tip.circle"),
        icon: Circle,
        shortcut: "C",
        enabled: sketchActive,
        active: sketchActive && sketchTool === "circle" && sketchConstraintTool === "none",
        iconColor: color("sketch"),
        onClick: () => {
          sketchClearSelection();
          setSketchTool("circle");
        },
      },
      {
        id: "sketch-external-ref",
        tab: "sketch",
        group: "draw",
        label: t("toolbar.tool.external_ref"),
        tooltip: t("toolbar.tip.external_ref"),
        icon: LinkSimple,
        enabled: sketchActive && hasSceneParts,
        active: sketchActive && sketchExternalRefMode,
        iconColor: color("sketch"),
        onClick: () => {
          setSketchExternalRefMode(!sketchExternalRefMode);
        },
      },
    ];

    const sketchConstrain: ToolDef[] = [
      ...ALL_CONSTRAINT_TOOLS.map((toolKey): ToolDef => {
        const spec = CONSTRAINT_SPECS[toolKey];
        const Icon = CONSTRAINT_ICONS[toolKey];
        return {
          id: `sketch-c-${toolKey}`,
          tab: "sketch",
          group: spec.category === "geometric" ? "geom" : "dim",
          label: t(spec.labelKey as Parameters<typeof t>[0]),
          tooltip: t(spec.tipKey as Parameters<typeof t>[0]),
          icon: Icon,
          enabled: sketchActive && sketchSegmentCount > 0,
          active: sketchConstraintTool === toolKey,
          iconColor: color("sketch"),
          onClick: () => {
            const ready = isConstraintSelectionReady(
              toolKey,
              sketchSegments,
              sketchSelectedPoints,
              sketchSelectedSegments,
            );
            if (sketchConstraintTool === toolKey) {
              if (ready && spec.paramFields.length === 0) {
                sketchApplyActiveConstraint();
              } else {
                sketchClearSelection();
              }
              return;
            }
            if (ready) {
              useSketchStore.setState({ constraintTool: toolKey });
              if (spec.paramFields.length === 0) {
                sketchApplyActiveConstraint();
              }
              return;
            }
            setSketchConstraintTool(toolKey);
          },
        };
      }),
      {
        id: "sketch-solve",
        tab: "sketch",
        group: "snap",
        label: t("toolbar.tool.solve"),
        tooltip: t("toolbar.tip.solve"),
        icon: Play,
        enabled: sketchActive && sketchConstraintCount > 0,
        iconColor: color("sketch"),
        onClick: sketchSolve,
      },
    ];

    const sketchSnap: ToolDef[] = [
      {
        id: "sketch-snap-grid",
        tab: "sketch",
        group: "snap",
        label: t("toolbar.tool.grid"),
        tooltip: t("toolbar.tip.grid"),
        icon: GridFour,
        shortcut: "G",
        enabled: sketchActive,
        active: gridSnap,
        iconColor: gridSnap ? "text-cyan-400" : color("sketch"),
        onClick: toggleGridSnap,
      },
      {
        id: "sketch-snap-point",
        tab: "sketch",
        group: "snap",
        label: t("toolbar.tool.point"),
        tooltip: t("toolbar.tip.point"),
        icon: Crosshair,
        shortcut: "P",
        enabled: sketchActive,
        active: pointSnap,
        iconColor: pointSnap ? "text-green-400" : color("sketch"),
        onClick: togglePointSnap,
      },
    ];

    // When the user is not yet sketching, the Sketch tab is just a verb
    // launcher (Extrude/Revolve/Sweep/Loft each enter face-selection then
    // start the sketch). Only once a sketch is open do the draw/constrain/
    // snap tools become relevant — adding them when disabled would clutter
    // the toolbar with greyed-out icons.
    const sketch: ToolDef[] = sketchActive
      ? [...sketchOps, ...sketchDraw, ...sketchConstrain, ...sketchSnap]
      : sketchOps;

    return {
      create,
      transform,
      combine,
      modify,
      assembly,
      simulate,
      build,
      sketch,
      // Circuit tab tools are rendered specially by ToolPalette
      // (CircuitTabTools), not via ToolDefs — see renderTabContent.
      circuit: [],
    };
  }, [
    addPrimitive,
    applyBoolean,
    createPartDef,
    document.instances,
    enterFaceSelectionMode,
    enterSketchMode,
    faceSelectionMode,
    guidedFlowActive,
    guidedFlowStep,
    advanceGuidedFlow,
    hasJoints,
    hasOnePartSelected,
    hasPartDefs,
    hasPcb,
    hasSceneParts,
    hasSelection,
    hasTwoInstancesSelected,
    hasTwoSelected,
    openQuotePanel,
    parts,
    pauseSim,
    physicsAvailable,
    playSim,
    scene,
    select,
    selectedPartIds,
    selectedPartStitchEligible,
    setTransformMode,
    setViewMode,
    simMode,
    sketchActive,
    stepSim,
    stopSim,
    transformMode,
    viewMode,
    buildTooltip,
    sketchTool,
    sketchConstraintTool,
    sketchSegments,
    sketchSegmentCount,
    sketchConstraintCount,
    sketchSelectedSegments,
    sketchSelectedPoints,
    sketchPendingOp,
    sketchLoftMode,
    setSketchTool,
    setSketchConstraintTool,
    sketchClearSelection,
    sketchBeginOperation,
    sketchSolve,
    sketchApplyActiveConstraint,
    gridSnap,
    pointSnap,
    toggleGridSnap,
    togglePointSnap,
    locale,
  ]);

  const renderSimulateExtras = (opts?: { compact?: boolean }): ReactNode => {
    const compact = opts?.compact ?? false;
    return (
      <div
        className={
          compact
            ? "flex items-center gap-2 px-3 py-2"
            : "flex items-center gap-0.5 px-1"
        }
      >
        <span className="text-xs text-text-muted tabular-nums">
          {playbackSpeed.toFixed(1)}x
        </span>
        <input
          type="range"
          min="0.1"
          max="2"
          step="0.1"
          value={playbackSpeed}
          onChange={(e) => setPlaybackSpeed(parseFloat(e.target.value))}
          className={compact ? "flex-1 h-1 accent-brand" : "w-16 h-1 accent-brand"}
          title={t("toolbar.tip.playback_speed")}
          disabled={!hasJoints}
        />
      </div>
    );
  };

  return {
    byTab,
    tabs: getAllTabs(),
    renderSimulateExtras,
  };
}
