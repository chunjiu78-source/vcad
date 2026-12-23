//! Minimal WASM bindings for the vcad 2D sketch constraint solver.
//!
//! The JS side sends two JSON arrays: `SketchSegment2D[]` and
//! `SketchConstraint[]`, using the same wire shapes as `vcad-kernel-wasm`.
//! The function returns the solved segments plus a small solve report.

use serde::{Deserialize, Serialize};
use vcad_kernel_constraints::{AngleVertex, Constraint, EntityId, EntityRef, Sketch2D};
use wasm_bindgen::prelude::*;

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
struct WireVec2 {
    x: f64,
    y: f64,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(tag = "type")]
enum WireSegment {
    Line {
        start: WireVec2,
        end: WireVec2,
    },
    Arc {
        start: WireVec2,
        end: WireVec2,
        center: WireVec2,
        #[serde(default)]
        ccw: bool,
    },
    Circle {
        center: WireVec2,
        radius: f64,
    },
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(tag = "type")]
enum WireEntityRef {
    Point { index: usize },
    LineStart { index: usize },
    LineEnd { index: usize },
    ArcStart { index: usize },
    ArcEnd { index: usize },
    Center { index: usize },
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
enum WireAngleVertex {
    Start,
    End,
}

impl From<WireAngleVertex> for AngleVertex {
    fn from(value: WireAngleVertex) -> Self {
        match value {
            WireAngleVertex::Start => AngleVertex::Start,
            WireAngleVertex::End => AngleVertex::End,
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(tag = "type")]
enum WireConstraint {
    Coincident {
        #[serde(rename = "pointA")]
        point_a: WireEntityRef,
        #[serde(rename = "pointB")]
        point_b: WireEntityRef,
    },
    PointOnLine {
        point: WireEntityRef,
        line: usize,
    },
    Parallel {
        #[serde(rename = "lineA")]
        line_a: usize,
        #[serde(rename = "lineB")]
        line_b: usize,
    },
    Perpendicular {
        #[serde(rename = "lineA")]
        line_a: usize,
        #[serde(rename = "lineB")]
        line_b: usize,
    },
    Horizontal {
        line: usize,
    },
    Vertical {
        line: usize,
    },
    Tangent {
        line: usize,
        curve: usize,
        #[serde(rename = "atPoint")]
        at_point: WireEntityRef,
    },
    EqualLength {
        #[serde(rename = "lineA")]
        line_a: usize,
        #[serde(rename = "lineB")]
        line_b: usize,
    },
    EqualRadius {
        #[serde(rename = "circleA")]
        circle_a: usize,
        #[serde(rename = "circleB")]
        circle_b: usize,
    },
    Concentric {
        #[serde(rename = "circleA")]
        circle_a: usize,
        #[serde(rename = "circleB")]
        circle_b: usize,
    },
    Fixed {
        point: WireEntityRef,
        x: f64,
        y: f64,
    },
    OffsetCoincident {
        #[serde(rename = "pointA")]
        point_a: WireEntityRef,
        #[serde(rename = "pointB")]
        point_b: WireEntityRef,
        dx: f64,
        dy: f64,
    },
    PointOnCircle {
        point: WireEntityRef,
        circle: usize,
    },
    LineThroughCenter {
        line: usize,
        circle: usize,
    },
    Midpoint {
        point: WireEntityRef,
        line: usize,
    },
    Symmetric {
        #[serde(rename = "pointA")]
        point_a: WireEntityRef,
        #[serde(rename = "pointB")]
        point_b: WireEntityRef,
        axis: usize,
    },
    Distance {
        #[serde(rename = "pointA")]
        point_a: WireEntityRef,
        #[serde(rename = "pointB")]
        point_b: WireEntityRef,
        distance: f64,
    },
    PointLineDistance {
        point: WireEntityRef,
        line: usize,
        distance: f64,
    },
    Angle {
        #[serde(rename = "lineA")]
        line_a: usize,
        #[serde(rename = "lineB")]
        line_b: usize,
        #[serde(rename = "angleDeg")]
        angle_deg: f64,
        #[serde(rename = "vertexA", default)]
        vertex_a: Option<WireAngleVertex>,
        #[serde(rename = "vertexB", default)]
        vertex_b: Option<WireAngleVertex>,
    },
    Radius {
        circle: usize,
        radius: f64,
    },
    Length {
        line: usize,
        length: f64,
    },
    HorizontalDistance {
        point: WireEntityRef,
        x: f64,
    },
    VerticalDistance {
        point: WireEntityRef,
        y: f64,
    },
    Diameter {
        circle: usize,
        diameter: f64,
    },
}

#[derive(Clone, Copy)]
enum SegmentIds {
    Line {
        line: EntityId,
        start: EntityId,
        end: EntityId,
    },
    Arc {
        arc: EntityId,
        start: EntityId,
        end: EntityId,
        center: EntityId,
        ccw: bool,
    },
    Circle {
        circle: EntityId,
        center: EntityId,
    },
}

#[derive(Serialize)]
#[serde(tag = "type")]
enum WireOutputSegment {
    Line {
        start: WireVec2,
        end: WireVec2,
    },
    Arc {
        start: WireVec2,
        end: WireVec2,
        center: WireVec2,
        ccw: bool,
    },
    Circle {
        center: WireVec2,
        radius: f64,
    },
}

#[derive(Serialize)]
struct SolveOutput {
    segments: Vec<WireOutputSegment>,
    converged: bool,
    iterations: usize,
    residual_norm: f64,
    degrees_of_freedom: i32,
}

enum ArcPoint {
    Start,
    End,
}

fn build_sketch(wire: &[WireSegment]) -> (Sketch2D, Vec<SegmentIds>) {
    let mut sketch = Sketch2D::new();
    let mut ids = Vec::with_capacity(wire.len());

    for seg in wire {
        match *seg {
            WireSegment::Line { start, end } => {
                let start_id = sketch.add_point(start.x, start.y);
                let end_id = sketch.add_point(end.x, end.y);
                let line = sketch.add_line(start_id, end_id);
                ids.push(SegmentIds::Line {
                    line,
                    start: start_id,
                    end: end_id,
                });
            }
            WireSegment::Arc {
                start,
                end,
                center,
                ccw,
            } => {
                let start_id = sketch.add_point(start.x, start.y);
                let end_id = sketch.add_point(end.x, end.y);
                let center_id = sketch.add_point(center.x, center.y);
                let arc = sketch.add_arc(start_id, end_id, center_id, ccw);
                ids.push(SegmentIds::Arc {
                    arc,
                    start: start_id,
                    end: end_id,
                    center: center_id,
                    ccw,
                });
            }
            WireSegment::Circle { center, radius } => {
                let center_id = sketch.add_point(center.x, center.y);
                let circle = sketch.add_circle(center_id, radius);
                ids.push(SegmentIds::Circle {
                    circle,
                    center: center_id,
                });
            }
        }
    }

    (sketch, ids)
}

fn wire_ref_to_kernel(ids: &[SegmentIds], r: WireEntityRef) -> Result<EntityRef, String> {
    let resolve_line_endpoint = |index: usize, start: bool| -> Result<EntityRef, String> {
        match ids.get(index) {
            Some(SegmentIds::Line {
                start: s, end: e, ..
            }) => Ok(EntityRef::Point(if start { *s } else { *e })),
            Some(_) => Err(format!("segment {index} is not a line")),
            None => Err(format!("segment {index} not found")),
        }
    };

    let resolve_arc_point = |index: usize, role: ArcPoint| -> Result<EntityRef, String> {
        match ids.get(index) {
            Some(SegmentIds::Arc { start, end, .. }) => Ok(EntityRef::Point(match role {
                ArcPoint::Start => *start,
                ArcPoint::End => *end,
            })),
            Some(_) => Err(format!("segment {index} is not an arc")),
            None => Err(format!("segment {index} not found")),
        }
    };

    let resolve_center = |index: usize| -> Result<EntityRef, String> {
        match ids.get(index) {
            Some(SegmentIds::Arc { center, .. }) | Some(SegmentIds::Circle { center, .. }) => {
                Ok(EntityRef::Point(*center))
            }
            Some(_) => Err(format!("segment {index} is not an arc or circle")),
            None => Err(format!("segment {index} not found")),
        }
    };

    match r {
        WireEntityRef::Point { index } => resolve_line_endpoint(index, true),
        WireEntityRef::LineStart { index } => resolve_line_endpoint(index, true),
        WireEntityRef::LineEnd { index } => resolve_line_endpoint(index, false),
        WireEntityRef::ArcStart { index } => resolve_arc_point(index, ArcPoint::Start),
        WireEntityRef::ArcEnd { index } => resolve_arc_point(index, ArcPoint::End),
        WireEntityRef::Center { index } => resolve_center(index),
    }
}

fn wire_line_to_entity(ids: &[SegmentIds], index: usize) -> Result<EntityId, String> {
    match ids.get(index) {
        Some(SegmentIds::Line { line, .. }) => Ok(*line),
        Some(_) => Err(format!("segment {index} is not a line")),
        None => Err(format!("segment {index} not found")),
    }
}

fn wire_curve_to_entity(ids: &[SegmentIds], index: usize) -> Result<EntityId, String> {
    match ids.get(index) {
        Some(SegmentIds::Arc { arc, .. }) => Ok(*arc),
        Some(SegmentIds::Circle { circle, .. }) => Ok(*circle),
        Some(_) => Err(format!("segment {index} is not an arc or circle")),
        None => Err(format!("segment {index} not found")),
    }
}

fn wire_constraint_to_kernel(ids: &[SegmentIds], c: WireConstraint) -> Result<Constraint, String> {
    let resolve_ref = |r| wire_ref_to_kernel(ids, r);
    let resolve_line = |index| wire_line_to_entity(ids, index);
    let resolve_curve = |index| wire_curve_to_entity(ids, index);

    Ok(match c {
        WireConstraint::Coincident { point_a, point_b } => Constraint::Coincident {
            point_a: resolve_ref(point_a)?,
            point_b: resolve_ref(point_b)?,
        },
        WireConstraint::PointOnLine { point, line } => Constraint::PointOnLine {
            point: resolve_ref(point)?,
            line: resolve_line(line)?,
        },
        WireConstraint::Parallel { line_a, line_b } => Constraint::Parallel {
            line_a: resolve_line(line_a)?,
            line_b: resolve_line(line_b)?,
        },
        WireConstraint::Perpendicular { line_a, line_b } => Constraint::Perpendicular {
            line_a: resolve_line(line_a)?,
            line_b: resolve_line(line_b)?,
        },
        WireConstraint::Horizontal { line } => Constraint::Horizontal {
            line: resolve_line(line)?,
        },
        WireConstraint::Vertical { line } => Constraint::Vertical {
            line: resolve_line(line)?,
        },
        WireConstraint::Tangent {
            line,
            curve,
            at_point,
        } => Constraint::Tangent {
            line: resolve_line(line)?,
            curve: resolve_curve(curve)?,
            at_point: resolve_ref(at_point)?,
        },
        WireConstraint::EqualLength { line_a, line_b } => Constraint::EqualLength {
            line_a: resolve_line(line_a)?,
            line_b: resolve_line(line_b)?,
        },
        WireConstraint::EqualRadius { circle_a, circle_b } => Constraint::EqualRadius {
            circle_a: resolve_curve(circle_a)?,
            circle_b: resolve_curve(circle_b)?,
        },
        WireConstraint::Concentric { circle_a, circle_b } => Constraint::Concentric {
            circle_a: resolve_curve(circle_a)?,
            circle_b: resolve_curve(circle_b)?,
        },
        WireConstraint::Fixed { point, x, y } => Constraint::Fixed {
            point: resolve_ref(point)?,
            x,
            y,
        },
        WireConstraint::OffsetCoincident {
            point_a,
            point_b,
            dx,
            dy,
        } => Constraint::OffsetCoincident {
            point_a: resolve_ref(point_a)?,
            point_b: resolve_ref(point_b)?,
            dx,
            dy,
        },
        WireConstraint::PointOnCircle { point, circle } => Constraint::PointOnCircle {
            point: resolve_ref(point)?,
            circle: resolve_curve(circle)?,
        },
        WireConstraint::LineThroughCenter { line, circle } => Constraint::LineThroughCenter {
            line: resolve_line(line)?,
            circle: resolve_curve(circle)?,
        },
        WireConstraint::Midpoint { point, line } => Constraint::Midpoint {
            point: resolve_ref(point)?,
            line: resolve_line(line)?,
        },
        WireConstraint::Symmetric {
            point_a,
            point_b,
            axis,
        } => Constraint::Symmetric {
            point_a: resolve_ref(point_a)?,
            point_b: resolve_ref(point_b)?,
            axis: resolve_line(axis)?,
        },
        WireConstraint::Distance {
            point_a,
            point_b,
            distance,
        } => Constraint::Distance {
            point_a: resolve_ref(point_a)?,
            point_b: resolve_ref(point_b)?,
            distance,
        },
        WireConstraint::PointLineDistance {
            point,
            line,
            distance,
        } => Constraint::PointLineDistance {
            point: resolve_ref(point)?,
            line: resolve_line(line)?,
            distance,
        },
        WireConstraint::Angle {
            line_a,
            line_b,
            angle_deg,
            vertex_a,
            vertex_b,
        } => {
            let (vertex_a, vertex_b) = match (vertex_a, vertex_b) {
                (Some(a), Some(b)) => (Some(a.into()), Some(b.into())),
                (None, None) => (None, None),
                _ => return Err("Angle vertexA and vertexB must be provided together".into()),
            };
            Constraint::Angle {
                line_a: resolve_line(line_a)?,
                line_b: resolve_line(line_b)?,
                angle_rad: angle_deg.to_radians(),
                vertex_a,
                vertex_b,
            }
        }
        WireConstraint::Radius { circle, radius } => Constraint::Radius {
            circle: resolve_curve(circle)?,
            radius,
        },
        WireConstraint::Length { line, length } => Constraint::Length {
            line: resolve_line(line)?,
            length,
        },
        WireConstraint::HorizontalDistance { point, x } => Constraint::HorizontalDistance {
            point: resolve_ref(point)?,
            x,
        },
        WireConstraint::VerticalDistance { point, y } => Constraint::VerticalDistance {
            point: resolve_ref(point)?,
            y,
        },
        WireConstraint::Diameter { circle, diameter } => Constraint::Diameter {
            circle: resolve_curve(circle)?,
            diameter,
        },
    })
}

fn output_segments(
    sketch: &Sketch2D,
    ids: &[SegmentIds],
) -> Result<Vec<WireOutputSegment>, String> {
    let mut out = Vec::with_capacity(ids.len());

    for id in ids {
        match *id {
            SegmentIds::Line { line, .. } => {
                let ((sx, sy), (ex, ey)) = sketch
                    .get_line_endpoints(line)
                    .ok_or_else(|| format!("line {line:?} missing after solve"))?;
                out.push(WireOutputSegment::Line {
                    start: WireVec2 { x: sx, y: sy },
                    end: WireVec2 { x: ex, y: ey },
                });
            }
            SegmentIds::Arc {
                start,
                end,
                center,
                ccw,
                ..
            } => {
                let (sx, sy) = sketch
                    .get_point(start)
                    .ok_or_else(|| format!("arc start {start:?} missing after solve"))?;
                let (ex, ey) = sketch
                    .get_point(end)
                    .ok_or_else(|| format!("arc end {end:?} missing after solve"))?;
                let (cx, cy) = sketch
                    .get_point(center)
                    .ok_or_else(|| format!("arc center {center:?} missing after solve"))?;
                out.push(WireOutputSegment::Arc {
                    start: WireVec2 { x: sx, y: sy },
                    end: WireVec2 { x: ex, y: ey },
                    center: WireVec2 { x: cx, y: cy },
                    ccw,
                });
            }
            SegmentIds::Circle { circle, center } => {
                let (cx, cy) = sketch
                    .get_point(center)
                    .ok_or_else(|| format!("circle center {center:?} missing after solve"))?;
                let radius = sketch
                    .get_radius(circle)
                    .ok_or_else(|| format!("circle {circle:?} missing after solve"))?;
                out.push(WireOutputSegment::Circle {
                    center: WireVec2 { x: cx, y: cy },
                    radius,
                });
            }
        }
    }

    Ok(out)
}

/// Whether `r` refers to one of the endpoints of the line at `line_index`.
fn ref_is_line_endpoint(
    ids: &[SegmentIds],
    line_index: usize,
    r: WireEntityRef,
) -> Option<bool> {
    match (ids.get(line_index), r) {
        (Some(SegmentIds::Line { .. }), WireEntityRef::LineStart { index })
            if index == line_index =>
        {
            Some(true)
        }
        (Some(SegmentIds::Line { .. }), WireEntityRef::LineEnd { index }) if index == line_index => {
            Some(false)
        }
        _ => None,
    }
}

fn line_length_driven(
    ids: &[SegmentIds],
    line_index: usize,
    wire_constraints: &[WireConstraint],
    include_equal_length: bool,
) -> bool {
    for c in wire_constraints {
        match *c {
            WireConstraint::Length { line, .. } if line == line_index => return true,
            WireConstraint::EqualLength { line_a, line_b }
                if include_equal_length && (line_a == line_index || line_b == line_index) =>
            {
                return true;
            }
            WireConstraint::Distance {
                point_a, point_b, ..
            } => {
                if let (Some(a), Some(b)) = (
                    ref_is_line_endpoint(ids, line_index, point_a),
                    ref_is_line_endpoint(ids, line_index, point_b),
                ) {
                    if a != b {
                        return true;
                    }
                }
            }
            _ => {}
        }
    }
    false
}

fn arc_invariant_supplied(wire_constraints: &[WireConstraint], arc_index: usize) -> bool {
    wire_constraints.iter().any(|c| {
        matches!(
            *c,
            WireConstraint::PointOnCircle {
                point: WireEntityRef::ArcEnd { index },
                circle,
            } if index == arc_index && circle == arc_index
        )
    })
}

fn solve_wire_with_pins(
    wire_segments: &[WireSegment],
    wire_constraints: &[WireConstraint],
    radius_pins: &[bool],
    length_pins: &[bool],
) -> Result<(Sketch2D, Vec<SegmentIds>, vcad_kernel_constraints::SolveResult, i32), String> {
    let (mut sketch, ids) = build_sketch(wire_segments);
    let mut internal_pins: i32 = 0;

    for (index, segment) in wire_segments.iter().enumerate() {
        if radius_pins.get(index).copied().unwrap_or(false) {
            match (*segment, ids.get(index)) {
                (WireSegment::Circle { radius, .. }, Some(SegmentIds::Circle { circle, .. })) => {
                    sketch.add_constraint(Constraint::Radius {
                        circle: *circle,
                        radius,
                    });
                    internal_pins += 1;
                }
                (WireSegment::Arc { start, center, .. }, Some(SegmentIds::Arc { arc, .. })) => {
                    let radius =
                        ((start.x - center.x).powi(2) + (start.y - center.y).powi(2)).sqrt();
                    if radius > 1e-15 {
                        sketch.add_constraint(Constraint::Radius {
                            circle: *arc,
                            radius,
                        });
                        internal_pins += 1;
                    }
                }
                _ => {}
            }
        }
    }

    // Every arc must keep |end - center| == |start - center|. The TS compiler
    // passes this as an internal PointOnCircle, but direct WASM callers may
    // omit it; add the invariant here when it is missing.
    for (index, segment) in wire_segments.iter().enumerate() {
        if !matches!(segment, WireSegment::Arc { .. }) {
            continue;
        }
        if arc_invariant_supplied(wire_constraints, index) {
            continue;
        }
        if let Some(SegmentIds::Arc { arc, end, .. }) = ids.get(index) {
            sketch.add_constraint(Constraint::PointOnCircle {
                point: EntityRef::Point(*end),
                circle: *arc,
            });
            internal_pins += 1;
        }
    }

    for (index, segment) in wire_segments.iter().enumerate() {
        if length_pins.get(index).copied().unwrap_or(false) {
            if let (
                WireSegment::Line { start, end },
                Some(SegmentIds::Line { line, .. }),
            ) = (*segment, ids.get(index))
            {
                let length = ((end.x - start.x).powi(2) + (end.y - start.y).powi(2)).sqrt();
                if length > 1e-15 {
                    sketch.add_constraint(Constraint::Length {
                        line: *line,
                        length,
                    });
                    internal_pins += 1;
                }
            }
        }
    }

    for c in wire_constraints.iter().copied() {
        sketch.add_constraint(wire_constraint_to_kernel(&ids, c)?);
    }

    let result = sketch.solve_default();
    Ok((sketch, ids, result, internal_pins))
}

fn solve_wire(
    wire_segments: &[WireSegment],
    wire_constraints: &[WireConstraint],
) -> Result<SolveOutput, String> {
    // Circles without a radius-driving constraint keep their current radius:
    // point-on-circle / tangent residuals depend on the radius parameter, and
    // without a pin the solver would satisfy geometry by resizing the circle.
    let mut radius_driven = vec![false; wire_segments.len()];
    let mut direction_lines = vec![false; wire_segments.len()];
    let mut tangent_lines = vec![false; wire_segments.len()];
    for c in wire_constraints.iter() {
        match *c {
            WireConstraint::Radius { circle, .. } | WireConstraint::Diameter { circle, .. } => {
                if let Some(flag) = radius_driven.get_mut(circle) {
                    *flag = true;
                }
            }
            WireConstraint::EqualRadius { circle_a, circle_b } => {
                if let Some(flag) = radius_driven.get_mut(circle_a) {
                    *flag = true;
                }
                if let Some(flag) = radius_driven.get_mut(circle_b) {
                    *flag = true;
                }
            }
            WireConstraint::Horizontal { line } | WireConstraint::Vertical { line } => {
                if let Some(flag) = direction_lines.get_mut(line) {
                    *flag = true;
                }
            }
            WireConstraint::Tangent { line, .. } => {
                if let Some(flag) = tangent_lines.get_mut(line) {
                    *flag = true;
                }
            }
            _ => {}
        }
    }
    let radius_pins: Vec<bool> = wire_segments
        .iter()
        .enumerate()
        .map(|(index, segment)| {
            !radius_driven[index]
                && matches!(
                    segment,
                    WireSegment::Circle { .. } | WireSegment::Arc { .. }
                )
        })
        .collect();

    // Lines involved in a direction-only constraint (Horizontal / Vertical) or
    // a Tangent constraint keep their current length unless a length-driving
    // constraint owns them; otherwise flattening / rotating the line would
    // shrink or stretch it instead of only rotating it.
    // EqualLength only ties two lengths together (it does not fix a value), so
    // a Horizontal / Vertical line keeps its own length and lets the partner
    // adapt; Tangent keeps its earlier behavior and defers to EqualLength.
    let (probe_sketch, probe_ids) = build_sketch(wire_segments);
    let length_pins: Vec<bool> = wire_segments
        .iter()
        .enumerate()
        .map(|(index, segment)| {
            matches!(segment, WireSegment::Line { .. })
                && ((direction_lines[index]
                    && !line_length_driven(&probe_ids, index, wire_constraints, false))
                    || (tangent_lines[index]
                        && !line_length_driven(&probe_ids, index, wire_constraints, true)))
        })
        .collect();
    drop(probe_sketch);

    // Pins are preferences, not user constraints: if the geometry can only be
    // satisfied by resizing, fall back to fewer pins step by step.
    let candidates: [(&[bool], &[bool]); 4] = [
        (&radius_pins, &length_pins),
        (&radius_pins, &[]),
        (&[], &length_pins),
        (&[], &[]),
    ];
    let mut chosen: Option<(Sketch2D, Vec<SegmentIds>, vcad_kernel_constraints::SolveResult, i32)> =
        None;
    let mut last: Option<(Sketch2D, Vec<SegmentIds>, vcad_kernel_constraints::SolveResult, i32)> =
        None;
    for (radius, length) in candidates {
        let attempt = solve_wire_with_pins(wire_segments, wire_constraints, radius, length)?;
        let converged = attempt.2.converged;
        if converged {
            chosen = Some(attempt);
            break;
        }
        last = Some(attempt);
    }
    let (sketch, ids, result, internal_pins) = match chosen.or(last) {
        Some(value) => value,
        None => return Err("no solver attempt was made".into()),
    };

    let segments = output_segments(&sketch, &ids)?;

    Ok(SolveOutput {
        segments,
        converged: result.converged,
        iterations: result.iterations,
        residual_norm: result.residual_norm,
        // Hidden pins are solver aids, not user constraints; keep the reported
        // degrees of freedom at its original value.
        degrees_of_freedom: sketch.degrees_of_freedom() + internal_pins,
    })
}

/// Solve a TS-shaped 2D sketch in one call.
///
/// `segments_json` is a JSON array of `SketchSegment2D`.
/// `constraints_json` is a JSON array of `SketchConstraint`.
/// The returned JSON is `{ segments, converged, iterations, residual_norm, degrees_of_freedom }`.
#[wasm_bindgen(js_name = solveConstraintsJson)]
pub fn solve_constraints_json(
    segments_json: &str,
    constraints_json: &str,
) -> Result<String, JsError> {
    let wire_segments: Vec<WireSegment> = serde_json::from_str(segments_json)
        .map_err(|e| JsError::new(&format!("segments JSON: {e}")))?;
    let wire_constraints: Vec<WireConstraint> = serde_json::from_str(constraints_json)
        .map_err(|e| JsError::new(&format!("constraints JSON: {e}")))?;
    let output = solve_wire(&wire_segments, &wire_constraints).map_err(|e| JsError::new(&e))?;

    serde_json::to_string(&output).map_err(|e| JsError::new(&format!("serialize output: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_segments() -> Vec<WireSegment> {
        serde_json::from_str(
            r#"[
                {"type":"Line","start":{"x":0,"y":0},"end":{"x":10,"y":1}},
                {"type":"Line","start":{"x":0,"y":0},"end":{"x":0,"y":10}},
                {"type":"Arc","start":{"x":10,"y":0},"end":{"x":0,"y":10},"center":{"x":0,"y":0},"ccw":true},
                {"type":"Circle","center":{"x":20,"y":0},"radius":5},
                {"type":"Circle","center":{"x":30,"y":0},"radius":6}
            ]"#,
        )
        .unwrap()
    }

    #[test]
    fn all_constraint_variants_parse_and_convert() {
        let cases = [
            r#"{"type":"Coincident","pointA":{"type":"LineStart","index":0},"pointB":{"type":"LineStart","index":1}}"#,
            r#"{"type":"PointOnLine","point":{"type":"LineStart","index":1},"line":0}"#,
            r#"{"type":"Parallel","lineA":0,"lineB":1}"#,
            r#"{"type":"Perpendicular","lineA":0,"lineB":1}"#,
            r#"{"type":"Horizontal","line":0}"#,
            r#"{"type":"Vertical","line":0}"#,
            r#"{"type":"Tangent","line":0,"curve":2,"atPoint":{"type":"ArcStart","index":2}}"#,
            r#"{"type":"EqualLength","lineA":0,"lineB":1}"#,
            r#"{"type":"EqualRadius","circleA":2,"circleB":3}"#,
            r#"{"type":"Concentric","circleA":2,"circleB":3}"#,
            r#"{"type":"Fixed","point":{"type":"LineStart","index":0},"x":0,"y":0}"#,
            r#"{"type":"OffsetCoincident","pointA":{"type":"LineStart","index":0},"pointB":{"type":"LineStart","index":1},"dx":1,"dy":2}"#,
            r#"{"type":"PointOnCircle","point":{"type":"LineStart","index":0},"circle":2}"#,
            r#"{"type":"LineThroughCenter","line":0,"circle":2}"#,
            r#"{"type":"Midpoint","point":{"type":"LineStart","index":1},"line":0}"#,
            r#"{"type":"Symmetric","pointA":{"type":"LineStart","index":0},"pointB":{"type":"LineStart","index":1},"axis":0}"#,
            r#"{"type":"Distance","pointA":{"type":"LineStart","index":0},"pointB":{"type":"LineEnd","index":1},"distance":10}"#,
            r#"{"type":"PointLineDistance","point":{"type":"LineStart","index":1},"line":0,"distance":5}"#,
            r#"{"type":"Angle","lineA":0,"lineB":1,"angleDeg":90}"#,
            r#"{"type":"Angle","lineA":0,"lineB":1,"angleDeg":90,"vertexA":"start","vertexB":"end"}"#,
            r#"{"type":"Radius","circle":2,"radius":10}"#,
            r#"{"type":"Length","line":0,"length":10}"#,
            r#"{"type":"HorizontalDistance","point":{"type":"LineEnd","index":0},"x":10}"#,
            r#"{"type":"VerticalDistance","point":{"type":"LineEnd","index":0},"y":0}"#,
            r#"{"type":"Diameter","circle":2,"diameter":20}"#,
        ];
        let (_, ids) = build_sketch(&test_segments());

        assert_eq!(cases.len(), 25);
        for case in cases {
            let constraint: WireConstraint = serde_json::from_str(case).unwrap();
            wire_constraint_to_kernel(&ids, constraint).unwrap();
        }
    }

    #[test]
    fn circle_round_trips_center_and_radius() {
        let output = solve_wire(&test_segments(), &[]).unwrap();
        match &output.segments[3] {
            WireOutputSegment::Circle { center, radius } => {
                assert_eq!((center.x, center.y), (20.0, 0.0));
                assert_eq!(*radius, 5.0);
            }
            _ => panic!("expected circle output"),
        }
    }

    #[test]
    fn horizontal_remains_backward_compatible() {
        let segments: Vec<WireSegment> =
            serde_json::from_str(r#"[{"type":"Line","start":{"x":0,"y":0},"end":{"x":10,"y":5}}]"#)
                .unwrap();
        let constraints: Vec<WireConstraint> = serde_json::from_str(
            r#"[
                {"type":"Horizontal","line":0},
                {"type":"Fixed","point":{"type":"LineStart","index":0},"x":0,"y":0}
            ]"#,
        )
        .unwrap();
        let output = solve_wire(&segments, &constraints).unwrap();

        assert!(output.converged);
        match &output.segments[0] {
            WireOutputSegment::Line { start, end } => {
                assert!((end.y - start.y).abs() < 1e-6);
            }
            _ => panic!("expected line output"),
        }
    }

    #[test]
    fn line_circle_tangent_solves_with_contact_constraint() {
        let segments: Vec<WireSegment> = serde_json::from_str(
            r#"[
                {"type":"Line","start":{"x":-10,"y":10},"end":{"x":1,"y":11}},
                {"type":"Circle","center":{"x":0,"y":0},"radius":10}
            ]"#,
        )
        .unwrap();
        let constraints: Vec<WireConstraint> = serde_json::from_str(
            r#"[
                {"type":"Fixed","point":{"type":"LineStart","index":0},"x":-10,"y":10},
                {"type":"Fixed","point":{"type":"Center","index":1},"x":0,"y":0},
                {"type":"Radius","circle":1,"radius":10},
                {"type":"PointOnCircle","point":{"type":"LineEnd","index":0},"circle":1},
                {"type":"Tangent","line":0,"curve":1,"atPoint":{"type":"LineEnd","index":0}}
            ]"#,
        )
        .unwrap();
        let output = solve_wire(&segments, &constraints).unwrap();

        assert!(output.converged, "residual: {}", output.residual_norm);
        let end = match &output.segments[0] {
            WireOutputSegment::Line { end, .. } => *end,
            _ => panic!("expected line output"),
        };
        let center = match &output.segments[1] {
            WireOutputSegment::Circle { center, .. } => *center,
            _ => panic!("expected circle output"),
        };
        let radius = ((end.x - center.x).powi(2) + (end.y - center.y).powi(2)).sqrt();
        let line_x = end.x + 10.0;
        let line_y = end.y - 10.0;
        let radius_x = end.x - center.x;
        let radius_y = end.y - center.y;
        let dot = (line_x * radius_x + line_y * radius_y).abs()
            / ((line_x * line_x + line_y * line_y).sqrt() * radius);

        assert!((radius - 10.0).abs() < 1e-5);
        assert!(dot < 1e-5, "tangent dot: {dot}");
    }

    fn parse_segments(json: &str) -> Vec<WireSegment> {
        serde_json::from_str(json).unwrap()
    }

    fn parse_constraints(json: &str) -> Vec<WireConstraint> {
        serde_json::from_str(json).unwrap()
    }

    fn arc_radii(segment: &WireOutputSegment) -> (f64, f64) {
        match segment {
            WireOutputSegment::Arc {
                start,
                end,
                center,
                ..
            } => (
                ((start.x - center.x).powi(2) + (start.y - center.y).powi(2)).sqrt(),
                ((end.x - center.x).powi(2) + (end.y - center.y).powi(2)).sqrt(),
            ),
            _ => panic!("expected arc output"),
        }
    }

    #[test]
    fn arc_radius_pin_keeps_radius_when_point_moves_onto_circle() {
        let segments = parse_segments(
            r#"[
                {"type":"Arc","start":{"x":5,"y":0},"end":{"x":0,"y":5},"center":{"x":0,"y":0},"ccw":true},
                {"type":"Line","start":{"x":10,"y":0},"end":{"x":0,"y":3}}
            ]"#,
        );
        let constraints = parse_constraints(
            r#"[
                {"type":"Fixed","point":{"type":"LineStart","index":1},"x":10,"y":0},
                {"type":"Fixed","point":{"type":"Center","index":0},"x":0,"y":0},
                {"type":"PointOnCircle","point":{"type":"LineEnd","index":1},"circle":0}
            ]"#,
        );
        let output = solve_wire(&segments, &constraints).unwrap();
        assert!(output.converged, "residual: {}", output.residual_norm);
        let (start_radius, end_radius) = arc_radii(&output.segments[0]);
        assert!((start_radius - 5.0).abs() < 1e-5, "start radius: {start_radius}");
        assert!((end_radius - 5.0).abs() < 1e-5, "end radius: {end_radius}");
        let end = match &output.segments[1] {
            WireOutputSegment::Line { end, .. } => *end,
            _ => panic!("expected line output"),
        };
        let dist = (end.x * end.x + end.y * end.y).sqrt();
        assert!((dist - 5.0).abs() < 1e-5, "point distance: {dist}");
    }

    #[test]
    fn arc_invariant_fallback_pulls_end_onto_circle() {
        let segments = parse_segments(
            r#"[{"type":"Arc","start":{"x":5,"y":0},"end":{"x":0,"y":4},"center":{"x":0,"y":0},"ccw":true}]"#,
        );
        let constraints = parse_constraints(r#"[{"type":"Radius","circle":0,"radius":5}]"#);
        let output = solve_wire(&segments, &constraints).unwrap();
        assert!(output.converged, "residual: {}", output.residual_norm);
        let (start_radius, end_radius) = arc_radii(&output.segments[0]);
        assert!((start_radius - 5.0).abs() < 1e-5, "start radius: {start_radius}");
        assert!((end_radius - 5.0).abs() < 1e-5, "end radius: {end_radius}");
    }

    #[test]
    fn arc_radius_constraint_drives_arc() {
        let segments = parse_segments(
            r#"[{"type":"Arc","start":{"x":5,"y":0},"end":{"x":0,"y":5},"center":{"x":0,"y":0},"ccw":true}]"#,
        );
        let constraints = parse_constraints(r#"[{"type":"Radius","circle":0,"radius":8}]"#);
        let output = solve_wire(&segments, &constraints).unwrap();
        assert!(output.converged, "residual: {}", output.residual_norm);
        let (start_radius, end_radius) = arc_radii(&output.segments[0]);
        assert!((start_radius - 8.0).abs() < 1e-5, "start radius: {start_radius}");
        assert!((end_radius - 8.0).abs() < 1e-5, "end radius: {end_radius}");
    }

    #[test]
    fn equal_radius_between_circle_and_arc() {
        let segments = parse_segments(
            r#"[
                {"type":"Circle","center":{"x":20,"y":0},"radius":4},
                {"type":"Arc","start":{"x":5,"y":0},"end":{"x":0,"y":5},"center":{"x":0,"y":0},"ccw":true}
            ]"#,
        );
        let constraints = parse_constraints(r#"[{"type":"EqualRadius","circleA":0,"circleB":1}]"#);
        let output = solve_wire(&segments, &constraints).unwrap();
        assert!(output.converged, "residual: {}", output.residual_norm);
        let circle_radius = match &output.segments[0] {
            WireOutputSegment::Circle { radius, .. } => *radius,
            _ => panic!("expected circle output"),
        };
        let (arc_start, arc_end) = arc_radii(&output.segments[1]);
        assert!((arc_start - arc_end).abs() < 1e-5, "arc radii: {arc_start} / {arc_end}");
        assert!(
            (circle_radius - arc_start).abs() < 1e-5,
            "circle radius {circle_radius} vs arc radius {arc_start}"
        );
    }

    #[test]
    fn concentric_between_circle_and_arc_keeps_radii() {
        let segments = parse_segments(
            r#"[
                {"type":"Arc","start":{"x":5,"y":0},"end":{"x":0,"y":5},"center":{"x":0,"y":0},"ccw":true},
                {"type":"Circle","center":{"x":10,"y":0},"radius":4}
            ]"#,
        );
        let constraints = parse_constraints(r#"[{"type":"Concentric","circleA":0,"circleB":1}]"#);
        let output = solve_wire(&segments, &constraints).unwrap();
        assert!(output.converged, "residual: {}", output.residual_norm);
        let (arc_center, arc_start_radius, arc_end_radius) = match &output.segments[0] {
            WireOutputSegment::Arc { center, .. } => {
                let (start, end) = arc_radii(&output.segments[0]);
                (*center, start, end)
            }
            _ => panic!("expected arc output"),
        };
        let (circle_center, circle_radius) = match &output.segments[1] {
            WireOutputSegment::Circle { center, radius } => (*center, *radius),
            _ => panic!("expected circle output"),
        };
        let center_dist =
            ((arc_center.x - circle_center.x).powi(2) + (arc_center.y - circle_center.y).powi(2))
                .sqrt();
        assert!(center_dist < 1e-5, "center distance: {center_dist}");
        assert!((arc_start_radius - 5.0).abs() < 1e-5, "arc start radius: {arc_start_radius}");
        assert!((arc_end_radius - 5.0).abs() < 1e-5, "arc end radius: {arc_end_radius}");
        assert!((circle_radius - 4.0).abs() < 1e-5, "circle radius: {circle_radius}");
    }

    #[test]
    fn line_arc_tangent_solves_with_contact_constraint() {
        let segments = parse_segments(
            r#"[
                {"type":"Line","start":{"x":-10,"y":10},"end":{"x":1,"y":11}},
                {"type":"Arc","start":{"x":10,"y":0},"end":{"x":0,"y":10},"center":{"x":0,"y":0},"ccw":true}
            ]"#,
        );
        let constraints = parse_constraints(
            r#"[
                {"type":"Fixed","point":{"type":"LineStart","index":0},"x":-10,"y":10},
                {"type":"Fixed","point":{"type":"Center","index":1},"x":0,"y":0},
                {"type":"PointOnCircle","point":{"type":"LineEnd","index":0},"circle":1},
                {"type":"Tangent","line":0,"curve":1,"atPoint":{"type":"LineEnd","index":0}}
            ]"#,
        );
        let output = solve_wire(&segments, &constraints).unwrap();
        assert!(output.converged, "residual: {}", output.residual_norm);
        let (start_radius, end_radius) = arc_radii(&output.segments[1]);
        assert!((start_radius - 10.0).abs() < 1e-5, "arc start radius: {start_radius}");
        assert!((end_radius - 10.0).abs() < 1e-5, "arc end radius: {end_radius}");
        let (line_start, line_end) = match &output.segments[0] {
            WireOutputSegment::Line { start, end } => (*start, *end),
            _ => panic!("expected line output"),
        };
        let center = match &output.segments[1] {
            WireOutputSegment::Arc { center, .. } => *center,
            _ => panic!("expected arc output"),
        };
        let radius =
            ((line_end.x - center.x).powi(2) + (line_end.y - center.y).powi(2)).sqrt();
        let line_x = line_end.x - line_start.x;
        let line_y = line_end.y - line_start.y;
        let radius_x = line_end.x - center.x;
        let radius_y = line_end.y - center.y;
        let dot = (line_x * radius_x + line_y * radius_y).abs()
            / ((line_x * line_x + line_y * line_y).sqrt() * radius);
        assert!((radius - 10.0).abs() < 1e-5, "tangent radius: {radius}");
        assert!(dot < 1e-5, "tangent dot: {dot}");
    }

    #[test]
    fn line_through_center_arc_keeps_radius() {
        let segments = parse_segments(
            r#"[
                {"type":"Line","start":{"x":-10,"y":5},"end":{"x":10,"y":5}},
                {"type":"Arc","start":{"x":5,"y":0},"end":{"x":0,"y":5},"center":{"x":0,"y":0},"ccw":true}
            ]"#,
        );
        let constraints =
            parse_constraints(r#"[{"type":"LineThroughCenter","line":0,"circle":1}]"#);
        let output = solve_wire(&segments, &constraints).unwrap();
        assert!(output.converged, "residual: {}", output.residual_norm);
        let (start_radius, end_radius) = arc_radii(&output.segments[1]);
        assert!((start_radius - 5.0).abs() < 1e-5, "arc start radius: {start_radius}");
        assert!((end_radius - 5.0).abs() < 1e-5, "arc end radius: {end_radius}");
        let (line_start, line_end) = match &output.segments[0] {
            WireOutputSegment::Line { start, end } => (*start, *end),
            _ => panic!("expected line output"),
        };
        let center = match &output.segments[1] {
            WireOutputSegment::Arc { center, .. } => *center,
            _ => panic!("expected arc output"),
        };
        let dx = line_end.x - line_start.x;
        let dy = line_end.y - line_start.y;
        let len = (dx * dx + dy * dy).sqrt();
        let dist =
            ((center.x - line_start.x) * dy - (center.y - line_start.y) * dx) / len;
        assert!(dist.abs() < 1e-5, "center distance: {dist}");
    }
}
