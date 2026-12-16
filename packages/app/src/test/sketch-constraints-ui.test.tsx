import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ToolPalette } from "@/components/ToolPalette";
import { SketchPropertyPanel } from "@/components/SketchPropertyPanel";
import { FeatureSketchDimensions } from "@/components/PropertyPanel";
import { updatePartSketchConstraint } from "@/lib/edit-feature-sketch";
import {
  useSketchStore,
  useDocumentStore,
  useUiStore,
  buildRectangle,
  ALL_CONSTRAINT_TOOLS,
  CONSTRAINT_SPECS,
  getConstraintLabelKey,
  setLocale,
  t,
} from "@vcad/core";
import { useLocaleStore } from "@/stores/locale-store";

describe("24-constraint frontend UI", () => {
  beforeEach(() => {
    cleanup();
    setLocale("zh");
    useLocaleStore.getState().setLocale("zh");
    useSketchStore.getState().exitSketchMode();
    useSketchStore.getState().enterSketchMode("XY");
    useUiStore.getState().setToolbarTab("sketch");
    useUiStore.setState({ toolbarExpanded: true });
  });

  it("displays all 24 geometric and dimensional constraint buttons in the Sketch toolbar", () => {
    const { container } = render(
      <TooltipProvider>
        <ToolPalette />
      </TooltipProvider>,
    );

    expect(container.textContent).toContain(t("toolbar.group.geom_constraints"));
    expect(container.textContent).toContain(t("toolbar.group.dim_constraints"));

    for (const toolKey of ALL_CONSTRAINT_TOOLS) {
      const label = t(CONSTRAINT_SPECS[toolKey].labelKey as Parameters<typeof t>[0]);
      expect(screen.getAllByText(label).length).toBeGreaterThanOrEqual(1);
    }
  });

  it("shows pre-filled dimensional input and applies constraint in SketchPropertyPanel", () => {
    const store = useSketchStore.getState();
    store.addRectangle({ x: 0, y: 0 }, { x: 12, y: 8 });
    useSketchStore.getState().setConstraintTool("length");
    useSketchStore.getState().toggleSegmentSelection(0);

    const { container } = render(
      <TooltipProvider>
        <SketchPropertyPanel />
      </TooltipProvider>,
    );

    expect(container.textContent).toContain("1/1");
    const applyBtn = screen.getByRole("button", { name: t("sketch.apply") });
    expect(applyBtn).toBeTruthy();

    fireEvent.click(applyBtn);
    expect(useSketchStore.getState().constraints).toEqual([
      { type: "Length", line: 0, length: 12 },
    ]);
  });

  it("renders editable ScrubInput when a dimensional constraint is selected and updates solved geometry", () => {
    const store = useSketchStore.getState();
    store.addRectangle({ x: 0, y: 0 }, { x: 10, y: 5 });
    store.addConstraint({
      type: "Distance",
      pointA: { type: "LineStart", index: 0 },
      pointB: { type: "LineEnd", index: 0 },
      distance: 10,
    });
    store.setSelectedConstraint(0);

    const { container } = render(
      <TooltipProvider>
        <SketchPropertyPanel />
      </TooltipProvider>,
    );

    const title = t(
      getConstraintLabelKey(useSketchStore.getState().constraints[0]!) as Parameters<typeof t>[0],
    );
    expect(container.textContent).toContain(`${title} #1`);
    expect(container.textContent).not.toContain('"pointA"');

    const input = container.querySelector("input") as HTMLInputElement;
    expect(input).toBeTruthy();
    expect(input.value).toBe("10");

    fireEvent.doubleClick(input);
    fireEvent.change(input, { target: { value: "24" } });
    fireEvent.keyDown(input, { key: "Enter" });

    const updated = useSketchStore.getState().constraints[0];
    expect(updated).toMatchObject({ type: "Distance", distance: 24 });
    const seg0 = useSketchStore.getState().segments[0]!;
    expect(Math.hypot(seg0.end.x - seg0.start.x, seg0.end.y - seg0.start.y)).toBeCloseTo(24, 3);
  });

  it("renders FeatureSketchDimensions for an Extrude solid and updates sketch constraints in place", () => {
    const segs = buildRectangle({ x: 0, y: 0 }, { x: 10, y: 5 });
    const updateFeatureSketch = vi.fn().mockReturnValue(true);

    useDocumentStore.setState({
      document: {
        version: "0.1",
        nodes: {
          "7": {
            id: 7,
            name: null,
            op: {
              type: "Sketch2D",
              origin: { x: 0, y: 0, z: 0 },
              x_dir: { x: 1, y: 0, z: 0 },
              y_dir: { x: 0, y: 1, z: 0 },
              segments: segs,
            },
          },
          "8": {
            id: 8,
            name: "ext",
            op: {
              type: "Extrude",
              sketch: 7,
              direction: { x: 0, y: 0, z: 15 },
              twist_angle: 0,
              scale_end: 1,
            },
          },
        },
        materials: {},
        part_materials: {},
        roots: [{ root: 8, material: "default" }],
        constraints: [],
      } as never,
      parts: [
        {
          id: "part-ext-dim",
          name: "ext",
          kind: "extrude",
          sketchNodeId: 7,
          extrudeNodeId: 8,
        } as never,
      ],
      sketchConstraintsByNode: {
        7: [{ type: "Length", line: 0, length: 10 }],
      },
      _crdtEngine: null,
      updateFeatureSketch,
    } as never);

    const part = useDocumentStore.getState().parts[0]!;
    const { container } = render(
      <TooltipProvider>
        <FeatureSketchDimensions part={part} />
      </TooltipProvider>,
    );

    expect(container.textContent).toContain(t("panel.section.sketch_dimensions"));
    const input = container.querySelector("input") as HTMLInputElement;
    expect(input.value).toBe("10");

    fireEvent.doubleClick(input);
    fireEvent.change(input, { target: { value: "30" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(updateFeatureSketch).toHaveBeenCalledTimes(1);
    const updatedConstraints = useDocumentStore
      .getState()
      .getSketchConstraintsForPart("part-ext-dim");
    expect(updatedConstraints[0]).toMatchObject({ type: "Length", length: 30 });

    const directOk = updatePartSketchConstraint("part-ext-dim", 0, { length: 18 });
    expect(directOk).toBe(true);
    expect(useDocumentStore.getState().getSketchConstraintsForPart("part-ext-dim")[0]).toMatchObject({
      type: "Length",
      length: 18,
    });
  });
});
