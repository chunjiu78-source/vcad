//! Residual (error) function computation for constraints.
//!
//! Each constraint contributes one or more residual values that should be
//! zero when the constraint is satisfied. The solver minimizes the sum of
//! squared residuals.
//!
//! Note: the solver now uses symbolic residuals via [`crate::symbolic::CompiledSystem`].
//! These functions are retained as a reference implementation for tests.

#![allow(dead_code)]

use crate::constraint::{AngleVertex, Constraint, EntityRef};
use crate::entity::{EntityId, SketchEntity};
use slotmap::SlotMap;

/// Wrap an angle into `(-π/2, π/2]` so opposite line directions share the same
/// zero (horizontal or vertical) without a branch discontinuity.
fn wrap_half_pi(angle: f64) -> f64 {
    use std::f64::consts::{FRAC_PI_2, PI};
    if angle > FRAC_PI_2 {
        angle - PI
    } else if angle < -FRAC_PI_2 {
        angle + PI
    } else {
        angle
    }
}

/// Compute residuals for a constraint.
///
/// Returns the error values for the constraint given the current parameter
/// values and entity definitions.
pub fn compute_constraint_residuals(
    constraint: &Constraint,
    params: &[f64],
    entities: &SlotMap<EntityId, SketchEntity>,
) -> Vec<f64> {
    match constraint {
        Constraint::Coincident { point_a, point_b } => {
            let (ax, ay) = get_point_coords(*point_a, params, entities);
            let (bx, by) = get_point_coords(*point_b, params, entities);
            vec![ax - bx, ay - by]
        }

        Constraint::PointOnLine { point, line } => {
            let (px, py) = get_point_coords(*point, params, entities);
            let (sx, sy, ex, ey) = get_line_coords(*line, params, entities);
            // Signed distance from point to line
            let dx = ex - sx;
            let dy = ey - sy;
            let len = (dx * dx + dy * dy).sqrt();
            if len < 1e-15 {
                return vec![0.0];
            }
            // Cross product gives signed area, divide by length for distance
            let dist = ((px - sx) * dy - (py - sy) * dx) / len;
            vec![dist]
        }

        Constraint::Parallel { line_a, line_b } => {
            let (s1x, s1y, e1x, e1y) = get_line_coords(*line_a, params, entities);
            let (s2x, s2y, e2x, e2y) = get_line_coords(*line_b, params, entities);
            let d1x = e1x - s1x;
            let d1y = e1y - s1y;
            let d2x = e2x - s2x;
            let d2y = e2y - s2y;
            let len1 = (d1x * d1x + d1y * d1y).sqrt();
            let len2 = (d2x * d2x + d2y * d2y).sqrt();
            if len1 < 1e-15 || len2 < 1e-15 {
                return vec![0.0];
            }
            // Normalized cross product (sin of angle)
            let cross = (d1x * d2y - d1y * d2x) / (len1 * len2);
            vec![cross]
        }

        Constraint::Perpendicular { line_a, line_b } => {
            let (s1x, s1y, e1x, e1y) = get_line_coords(*line_a, params, entities);
            let (s2x, s2y, e2x, e2y) = get_line_coords(*line_b, params, entities);
            let d1x = e1x - s1x;
            let d1y = e1y - s1y;
            let d2x = e2x - s2x;
            let d2y = e2y - s2y;
            let len1 = (d1x * d1x + d1y * d1y).sqrt();
            let len2 = (d2x * d2x + d2y * d2y).sqrt();
            if len1 < 1e-15 || len2 < 1e-15 {
                return vec![0.0];
            }
            // Normalized dot product (cos of angle)
            let dot = (d1x * d2x + d1y * d2y) / (len1 * len2);
            vec![dot]
        }

        Constraint::Horizontal { line } => {
            let (sx, sy, ex, ey) = get_line_coords(*line, params, entities);
            let dx = ex - sx;
            let dy = ey - sy;
            let len = (dx * dx + dy * dy).sqrt();
            if len < 1e-15 {
                return vec![0.0];
            }
            // Angle relative to the horizontal axis, wrapped to (-pi/2, pi/2].
            // Unlike the raw y difference this is rotational (keeps length) and
            // unlike normalized dy/len it keeps a non-zero gradient when vertical.
            vec![wrap_half_pi(dy.atan2(dx))]
        }

        Constraint::Vertical { line } => {
            let (sx, sy, ex, ey) = get_line_coords(*line, params, entities);
            let dx = ex - sx;
            let dy = ey - sy;
            let len = (dx * dx + dy * dy).sqrt();
            if len < 1e-15 {
                return vec![0.0];
            }
            // Angle relative to the vertical axis, wrapped to (-pi/2, pi/2].
            vec![wrap_half_pi(dx.atan2(dy))]
        }

        Constraint::Tangent {
            line,
            curve,
            at_point,
        } => {
            let (sx, sy, ex, ey) = get_line_coords(*line, params, entities);
            let (cx, cy) = get_circle_center(*curve, params, entities);
            let (px, py) = get_point_coords(*at_point, params, entities);

            let ldx = ex - sx;
            let ldy = ey - sy;
            let line_len = (ldx * ldx + ldy * ldy).sqrt();

            // Distance from tangent point to circle center. Using this instead
            // of the circle radius parameter keeps the Tangent residual free of
            // radius gradients, so adding tangency does not resize the circle.
            let rdx = px - cx;
            let rdy = py - cy;
            let rad_len = (rdx * rdx + rdy * rdy).sqrt();
            if line_len < 1e-15 || rad_len < 1e-15 {
                return vec![0.0];
            }

            // Signed distance from circle center to line. Keeping the side the
            // center currently lies on avoids the collinear stationary point
            // of the old dot-product residual (line through the center).
            let signed_dist = ((cx - sx) * ldy - (cy - sy) * ldx) / line_len;
            let side = if signed_dist >= 0.0 { 1.0 } else { -1.0 };
            vec![signed_dist - side * rad_len]
        }

        Constraint::EqualLength { line_a, line_b } => {
            let (s1x, s1y, e1x, e1y) = get_line_coords(*line_a, params, entities);
            let (s2x, s2y, e2x, e2y) = get_line_coords(*line_b, params, entities);
            let len1 = ((e1x - s1x).powi(2) + (e1y - s1y).powi(2)).sqrt();
            let len2 = ((e2x - s2x).powi(2) + (e2y - s2y).powi(2)).sqrt();
            vec![len1 - len2]
        }

        Constraint::EqualRadius { circle_a, circle_b } => {
            let r1 = get_radius(*circle_a, params, entities);
            let r2 = get_radius(*circle_b, params, entities);
            vec![r1 - r2]
        }

        Constraint::Concentric { circle_a, circle_b } => {
            let (c1x, c1y) = get_circle_center(*circle_a, params, entities);
            let (c2x, c2y) = get_circle_center(*circle_b, params, entities);
            vec![c1x - c2x, c1y - c2y]
        }

        Constraint::OffsetCoincident {
            point_a,
            point_b,
            dx,
            dy,
        } => {
            let (ax, ay) = get_point_coords(*point_a, params, entities);
            let (bx, by) = get_point_coords(*point_b, params, entities);
            vec![bx - ax - dx, by - ay - dy]
        }

        Constraint::Fixed { point, x, y } => {
            let (px, py) = get_point_coords(*point, params, entities);
            vec![px - x, py - y]
        }

        Constraint::PointOnCircle { point, circle } => {
            let (px, py) = get_point_coords(*point, params, entities);
            let (cx, cy) = get_circle_center(*circle, params, entities);
            let radius = get_radius(*circle, params, entities);
            let dist = ((px - cx).powi(2) + (py - cy).powi(2)).sqrt();
            vec![dist - radius]
        }

        Constraint::LineThroughCenter { line, circle } => {
            let (sx, sy, ex, ey) = get_line_coords(*line, params, entities);
            let (cx, cy) = get_circle_center(*circle, params, entities);
            // Distance from center to line
            let dx = ex - sx;
            let dy = ey - sy;
            let len = (dx * dx + dy * dy).sqrt();
            if len < 1e-15 {
                return vec![0.0];
            }
            let dist = ((cx - sx) * dy - (cy - sy) * dx) / len;
            vec![dist]
        }

        Constraint::Midpoint { point, line } => {
            let (px, py) = get_point_coords(*point, params, entities);
            let (sx, sy, ex, ey) = get_line_coords(*line, params, entities);
            let mx = (sx + ex) / 2.0;
            let my = (sy + ey) / 2.0;
            vec![px - mx, py - my]
        }

        Constraint::Symmetric {
            point_a,
            point_b,
            axis,
        } => {
            let (ax, ay) = get_point_coords(*point_a, params, entities);
            let (bx, by) = get_point_coords(*point_b, params, entities);
            let (sx, sy, ex, ey) = get_line_coords(*axis, params, entities);

            // Midpoint of A and B should be on the axis
            let mx = (ax + bx) / 2.0;
            let my = (ay + by) / 2.0;
            let dx = ex - sx;
            let dy = ey - sy;
            let len = (dx * dx + dy * dy).sqrt();
            if len < 1e-15 {
                return vec![0.0, 0.0];
            }
            let dist_to_axis = ((mx - sx) * dy - (my - sy) * dx) / len;

            // AB should be perpendicular to axis
            let abx = bx - ax;
            let aby = by - ay;
            let ab_len = (abx * abx + aby * aby).sqrt();
            if ab_len < 1e-15 {
                return vec![dist_to_axis, 0.0];
            }
            let perp = (abx * dx + aby * dy) / (ab_len * len);

            vec![dist_to_axis, perp]
        }

        Constraint::Distance {
            point_a,
            point_b,
            distance,
        } => {
            let (ax, ay) = get_point_coords(*point_a, params, entities);
            let (bx, by) = get_point_coords(*point_b, params, entities);
            let actual_dist = ((bx - ax).powi(2) + (by - ay).powi(2)).sqrt();
            vec![actual_dist - distance]
        }

        Constraint::PointLineDistance {
            point,
            line,
            distance,
        } => {
            let (px, py) = get_point_coords(*point, params, entities);
            let (sx, sy, ex, ey) = get_line_coords(*line, params, entities);
            let dx = ex - sx;
            let dy = ey - sy;
            let len = (dx * dx + dy * dy).sqrt();
            if len < 1e-15 {
                return vec![0.0];
            }
            let signed_dist = ((px - sx) * dy - (py - sy) * dx) / len;
            vec![signed_dist.abs() - distance]
        }

        Constraint::Angle {
            line_a,
            line_b,
            angle_rad,
            vertex_a,
            vertex_b,
        } => {
            let (s1x, s1y, e1x, e1y) = get_line_coords(*line_a, params, entities);
            let (s2x, s2y, e2x, e2y) = get_line_coords(*line_b, params, entities);
            // With a shared vertex, measure the interior angle between the rays
            // leaving that vertex; otherwise use the line directions.
            let (d1x, d1y) = if matches!(vertex_a, Some(AngleVertex::End)) {
                (s1x - e1x, s1y - e1y)
            } else {
                (e1x - s1x, e1y - s1y)
            };
            let (d2x, d2y) = if matches!(vertex_b, Some(AngleVertex::End)) {
                (s2x - e2x, s2y - e2y)
            } else {
                (e2x - s2x, e2y - s2y)
            };
            let len1 = (d1x * d1x + d1y * d1y).sqrt();
            let len2 = (d2x * d2x + d2y * d2y).sqrt();
            if len1 < 1e-15 || len2 < 1e-15 {
                return vec![0.0];
            }
            // Unsigned angle in [0, π]: compare cosines so the residual is
            // branch-free and symbolically differentiable away from degenerate lengths.
            let cos_actual = (d1x * d2x + d1y * d2y) / (len1 * len2);
            vec![cos_actual - angle_rad.cos()]
        }

        Constraint::Radius { circle, radius } => {
            let actual_r = get_radius(*circle, params, entities);
            vec![actual_r - radius]
        }

        Constraint::Length { line, length } => {
            let (sx, sy, ex, ey) = get_line_coords(*line, params, entities);
            let actual_len = ((ex - sx).powi(2) + (ey - sy).powi(2)).sqrt();
            vec![actual_len - length]
        }

        Constraint::HorizontalDistance { point, x } => {
            let (px, _py) = get_point_coords(*point, params, entities);
            vec![px - x]
        }

        Constraint::VerticalDistance { point, y } => {
            let (_px, py) = get_point_coords(*point, params, entities);
            vec![py - y]
        }

        Constraint::Diameter { circle, diameter } => {
            let radius = get_radius(*circle, params, entities);
            vec![2.0 * radius - diameter]
        }
    }
}

/// Get (x, y) coordinates for a point reference.
fn get_point_coords(
    point_ref: EntityRef,
    params: &[f64],
    entities: &SlotMap<EntityId, SketchEntity>,
) -> (f64, f64) {
    match point_ref {
        EntityRef::Point(id) => {
            if let Some(SketchEntity::Point(p)) = entities.get(id) {
                (params[p.param_x], params[p.param_y])
            } else {
                (0.0, 0.0)
            }
        }
        EntityRef::LineStart(id) => {
            if let Some(SketchEntity::Line(l)) = entities.get(id) {
                get_point_coords(EntityRef::Point(l.start), params, entities)
            } else {
                (0.0, 0.0)
            }
        }
        EntityRef::LineEnd(id) => {
            if let Some(SketchEntity::Line(l)) = entities.get(id) {
                get_point_coords(EntityRef::Point(l.end), params, entities)
            } else {
                (0.0, 0.0)
            }
        }
        EntityRef::Center(id) => get_circle_center(id, params, entities),
        EntityRef::ArcStart(id) => {
            if let Some(SketchEntity::Arc(a)) = entities.get(id) {
                get_point_coords(EntityRef::Point(a.start), params, entities)
            } else {
                (0.0, 0.0)
            }
        }
        EntityRef::ArcEnd(id) => {
            if let Some(SketchEntity::Arc(a)) = entities.get(id) {
                get_point_coords(EntityRef::Point(a.end), params, entities)
            } else {
                (0.0, 0.0)
            }
        }
    }
}

/// Get (start_x, start_y, end_x, end_y) for a line entity.
pub(crate) fn get_line_coords(
    line_id: EntityId,
    params: &[f64],
    entities: &SlotMap<EntityId, SketchEntity>,
) -> (f64, f64, f64, f64) {
    if let Some(SketchEntity::Line(l)) = entities.get(line_id) {
        let (sx, sy) = get_point_coords(EntityRef::Point(l.start), params, entities);
        let (ex, ey) = get_point_coords(EntityRef::Point(l.end), params, entities);
        (sx, sy, ex, ey)
    } else {
        (0.0, 0.0, 0.0, 0.0)
    }
}

/// Get (center_x, center_y) for a circle or arc entity.
pub(crate) fn get_circle_center(
    id: EntityId,
    params: &[f64],
    entities: &SlotMap<EntityId, SketchEntity>,
) -> (f64, f64) {
    match entities.get(id) {
        Some(SketchEntity::Circle(c)) => {
            get_point_coords(EntityRef::Point(c.center), params, entities)
        }
        Some(SketchEntity::Arc(a)) => {
            get_point_coords(EntityRef::Point(a.center), params, entities)
        }
        _ => (0.0, 0.0),
    }
}

/// Get radius for a circle entity.
fn get_radius(id: EntityId, params: &[f64], entities: &SlotMap<EntityId, SketchEntity>) -> f64 {
    match entities.get(id) {
        Some(SketchEntity::Circle(c)) => params[c.param_radius],
        Some(SketchEntity::Arc(a)) => {
            // For arcs, compute radius from center to start point
            let (cx, cy) = get_point_coords(EntityRef::Point(a.center), params, entities);
            let (sx, sy) = get_point_coords(EntityRef::Point(a.start), params, entities);
            ((sx - cx).powi(2) + (sy - cy).powi(2)).sqrt()
        }
        _ => 0.0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::entity::{SketchLine, SketchPoint};

    fn setup_two_points() -> (SlotMap<EntityId, SketchEntity>, Vec<f64>) {
        let mut entities = SlotMap::with_key();
        let p1 = entities.insert(SketchEntity::Point(SketchPoint {
            param_x: 0,
            param_y: 1,
        }));
        let p2 = entities.insert(SketchEntity::Point(SketchPoint {
            param_x: 2,
            param_y: 3,
        }));
        // p1 at (0, 0), p2 at (10, 0)
        let params = vec![0.0, 0.0, 10.0, 0.0];
        let _ = (p1, p2); // These are used implicitly via EntityRef::Point
        (entities, params)
    }

    #[test]
    fn test_coincident_residual() {
        let (entities, params) = setup_two_points();
        let ids: Vec<_> = entities.keys().collect();
        let constraint = Constraint::Coincident {
            point_a: EntityRef::Point(ids[0]),
            point_b: EntityRef::Point(ids[1]),
        };
        let res = compute_constraint_residuals(&constraint, &params, &entities);
        assert_eq!(res.len(), 2);
        assert!((res[0] - (-10.0)).abs() < 1e-12); // 0 - 10
        assert!((res[1] - 0.0).abs() < 1e-12); // 0 - 0
    }

    #[test]
    fn test_horizontal_residual() {
        let mut entities = SlotMap::with_key();
        let p1 = entities.insert(SketchEntity::Point(SketchPoint {
            param_x: 0,
            param_y: 1,
        }));
        let p2 = entities.insert(SketchEntity::Point(SketchPoint {
            param_x: 2,
            param_y: 3,
        }));
        let line = entities.insert(SketchEntity::Line(SketchLine { start: p1, end: p2 }));
        // p1 at (0, 0), p2 at (10, 5) - diagonal line
        let params = vec![0.0, 0.0, 10.0, 5.0];

        let constraint = Constraint::Horizontal { line };
        let res = compute_constraint_residuals(&constraint, &params, &entities);
        assert_eq!(res.len(), 1);
        // Wrapped angle from the horizontal axis: atan2(5, 10)
        assert!((res[0] - 5.0f64.atan2(10.0)).abs() < 1e-12);
    }

    #[test]
    fn test_horizontal_vertical_residual_wrapped_angle() {
        let mut entities = SlotMap::with_key();
        let p1 = entities.insert(SketchEntity::Point(SketchPoint {
            param_x: 0,
            param_y: 1,
        }));
        let p2 = entities.insert(SketchEntity::Point(SketchPoint {
            param_x: 2,
            param_y: 3,
        }));
        let line = entities.insert(SketchEntity::Line(SketchLine { start: p1, end: p2 }));

        // Left-pointing oblique line: angle wraps from pi - theta to -theta.
        let params = vec![0.0, 0.0, -10.0, 5.0];
        let res_h =
            compute_constraint_residuals(&Constraint::Horizontal { line }, &params, &entities);
        assert!((res_h[0] - (-5.0f64.atan2(10.0))).abs() < 1e-12);
        let res_v =
            compute_constraint_residuals(&Constraint::Vertical { line }, &params, &entities);
        assert!((res_v[0] - (-10.0f64).atan2(5.0)).abs() < 1e-12);

        // Exactly vertical line is not a stationary point of Horizontal.
        let params = vec![0.0, 0.0, 0.0, 10.0];
        let res_h =
            compute_constraint_residuals(&Constraint::Horizontal { line }, &params, &entities);
        assert!((res_h[0] - std::f64::consts::FRAC_PI_2).abs() < 1e-12);
        let res_v =
            compute_constraint_residuals(&Constraint::Vertical { line }, &params, &entities);
        assert!(res_v[0].abs() < 1e-12);

        // Degenerate zero-length line keeps a finite zero residual.
        let params = vec![0.0, 0.0, 0.0, 0.0];
        let res_h =
            compute_constraint_residuals(&Constraint::Horizontal { line }, &params, &entities);
        assert_eq!(res_h[0], 0.0);
        let res_v =
            compute_constraint_residuals(&Constraint::Vertical { line }, &params, &entities);
        assert_eq!(res_v[0], 0.0);
    }

    #[test]
    fn test_distance_residual() {
        let (entities, params) = setup_two_points();
        let ids: Vec<_> = entities.keys().collect();
        let constraint = Constraint::Distance {
            point_a: EntityRef::Point(ids[0]),
            point_b: EntityRef::Point(ids[1]),
            distance: 8.0,
        };
        let res = compute_constraint_residuals(&constraint, &params, &entities);
        assert_eq!(res.len(), 1);
        // Actual distance is 10, target is 8
        assert!((res[0] - 2.0).abs() < 1e-12);
    }

    #[test]
    fn test_fixed_residual() {
        let (entities, params) = setup_two_points();
        let ids: Vec<_> = entities.keys().collect();
        let constraint = Constraint::Fixed {
            point: EntityRef::Point(ids[0]),
            x: 1.0,
            y: 2.0,
        };
        let res = compute_constraint_residuals(&constraint, &params, &entities);
        assert_eq!(res.len(), 2);
        // Point at (0, 0), fixed at (1, 2)
        assert!((res[0] - (-1.0)).abs() < 1e-12);
        assert!((res[1] - (-2.0)).abs() < 1e-12);
    }

    /// Two lines sharing the origin: line_a along +x, line_b at `angle_deg`.
    fn setup_angle_lines(
        angle_deg: f64,
    ) -> (SlotMap<EntityId, SketchEntity>, EntityId, EntityId, Vec<f64>) {
        let mut entities = SlotMap::with_key();
        let p0 = entities.insert(SketchEntity::Point(SketchPoint {
            param_x: 0,
            param_y: 1,
        }));
        let p1 = entities.insert(SketchEntity::Point(SketchPoint {
            param_x: 2,
            param_y: 3,
        }));
        let p2 = entities.insert(SketchEntity::Point(SketchPoint {
            param_x: 4,
            param_y: 5,
        }));
        let p3 = entities.insert(SketchEntity::Point(SketchPoint {
            param_x: 6,
            param_y: 7,
        }));
        let line_a = entities.insert(SketchEntity::Line(SketchLine { start: p0, end: p1 }));
        let line_b = entities.insert(SketchEntity::Line(SketchLine { start: p2, end: p3 }));
        let theta = angle_deg.to_radians();
        let params = vec![
            0.0,
            0.0,
            10.0,
            0.0,
            0.0,
            0.0,
            10.0 * theta.cos(),
            10.0 * theta.sin(),
        ];
        (entities, line_a, line_b, params)
    }

    #[test]
    fn test_angle_residual_unsigned_cosine() {
        // (actual_deg, target_deg, expected zero?)
        let cases = [
            (90.0, 90.0, true),
            (40.0, 40.0, true),
            (-40.0, 40.0, true),
            (140.0, 140.0, true),
            (0.0, 0.0, true),
            (180.0, 180.0, true),
            // Supplementary angle must not satisfy a 40° target.
            (140.0, 40.0, false),
            // 40° must not satisfy an 80° target.
            (40.0, 80.0, false),
        ];
        for (actual_deg, target_deg, expected_zero) in cases {
            let (entities, line_a, line_b, params) = setup_angle_lines(actual_deg);
            let constraint = Constraint::Angle {
                line_a,
                line_b,
                angle_rad: target_deg.to_radians(),
                vertex_a: None,
                vertex_b: None,
            };
            let res = compute_constraint_residuals(&constraint, &params, &entities);
            assert_eq!(res.len(), 1);
            let expected = actual_deg.to_radians().cos() - target_deg.to_radians().cos();
            assert!(
                (res[0] - expected).abs() < 1e-12,
                "actual={actual_deg}, target={target_deg}: residual={}, expected={expected}",
                res[0]
            );
            if expected_zero {
                assert!(res[0].abs() < 1e-12);
            } else {
                assert!(res[0].abs() > 1e-3);
            }
        }
    }

    #[test]
    fn test_angle_residual_with_shared_vertex() {
        // line_a: (0,0) -> (10,0), vertex at Start.
        // line_b: (10cosθ, 10sinθ) -> (0,0), vertex at End.
        // Rays leaving the vertex are (10,0) and (10cosθ, 10sinθ), so the
        // interior angle is θ. A line-direction angle would give 180° - θ.
        let theta_deg = 120.0_f64;
        let theta = theta_deg.to_radians();
        let (entities, line_a, line_b, mut params) = setup_angle_lines(0.0);
        params[4] = 10.0 * theta.cos();
        params[5] = 10.0 * theta.sin();
        params[6] = 0.0;
        params[7] = 0.0;

        let constraint = Constraint::Angle {
            line_a,
            line_b,
            angle_rad: theta,
            vertex_a: Some(AngleVertex::Start),
            vertex_b: Some(AngleVertex::End),
        };
        let res = compute_constraint_residuals(&constraint, &params, &entities);
        assert_eq!(res.len(), 1);
        assert!(res[0].abs() < 1e-12, "interior 120° residual={}", res[0]);

        // The supplementary 60° must not satisfy the interior 120° constraint.
        let wrong = Constraint::Angle {
            line_a,
            line_b,
            angle_rad: 60.0_f64.to_radians(),
            vertex_a: Some(AngleVertex::Start),
            vertex_b: Some(AngleVertex::End),
        };
        let wrong_res = compute_constraint_residuals(&wrong, &params, &entities);
        assert!(
            (wrong_res[0] - (-1.0)).abs() < 1e-12,
            "interior 120° vs 60° residual={}",
            wrong_res[0]
        );
    }

    fn setup_tangent_line(
        sc: &[f64],
        r: f64,
    ) -> (SlotMap<EntityId, SketchEntity>, EntityId, EntityId, Vec<f64>) {
        // Line endpoints at params[0..4] (`sc` = [sx, sy, ex, ey]).
        // Circle center fixed at (0, 0) in params[4..6], radius at params[6].
        let mut entities = SlotMap::with_key();
        let p1 = entities.insert(SketchEntity::Point(SketchPoint {
            param_x: 0,
            param_y: 1,
        }));
        let p2 = entities.insert(SketchEntity::Point(SketchPoint {
            param_x: 2,
            param_y: 3,
        }));
        let line = entities.insert(SketchEntity::Line(SketchLine { start: p1, end: p2 }));
        let center = entities.insert(SketchEntity::Point(SketchPoint {
            param_x: 4,
            param_y: 5,
        }));
        let circle = entities.insert(SketchEntity::Circle(crate::entity::SketchCircle {
            center,
            param_radius: 6,
        }));
        let params = vec![sc[0], sc[1], sc[2], sc[3], 0.0, 0.0, r];
        (entities, line, circle, params)
    }

    #[test]
    fn test_tangent_residual_signed_distance() {
        // Horizontal line y = 10, circle center (0, 0), tangent point (0, 10)
        // at the line end -> distance(center, line) == distance(center, point).
        let (entities, line, circle, params) = setup_tangent_line(&[-10.0, 10.0, 0.0, 10.0], 10.0);
        let constraint = Constraint::Tangent {
            line,
            curve: circle,
            at_point: EntityRef::LineEnd(line),
        };
        let res = compute_constraint_residuals(&constraint, &params, &entities);
        assert_eq!(res.len(), 1);
        assert!(res[0].abs() < 1e-12, "tangent residual={}", res[0]);

        // Line through the center (y = 0) with tangent point (10, 0) must give
        // a non-zero residual -radius (old dot-product was stationary here).
        let (entities, line, circle, params) = setup_tangent_line(&[-10.0, 0.0, 10.0, 0.0], 10.0);
        let constraint = Constraint::Tangent {
            line,
            curve: circle,
            at_point: EntityRef::LineEnd(line),
        };
        let res = compute_constraint_residuals(&constraint, &params, &entities);
        assert!(
            (res[0] + 10.0).abs() < 1e-12,
            "line through center residual={}",
            res[0]
        );

        // Radius parameter must not affect the residual (no radius gradient).
        let (entities2, line2, circle2, params2) =
            setup_tangent_line(&[-10.0, 10.0, 0.0, 10.0], 25.0);
        let constraint2 = Constraint::Tangent {
            line: line2,
            curve: circle2,
            at_point: EntityRef::LineEnd(line2),
        };
        let res2 = compute_constraint_residuals(&constraint2, &params2, &entities2);
        assert!(res2[0].abs() < 1e-12, "resized circle residual={}", res2[0]);
    }

    #[test]
    fn test_tangent_residual_degenerate_line_returns_zero() {
        let (entities, line, circle, params) = setup_tangent_line(&[0.0, 0.0, 0.0, 0.0], 10.0);
        let constraint = Constraint::Tangent {
            line,
            curve: circle,
            at_point: EntityRef::LineEnd(line),
        };
        let res = compute_constraint_residuals(&constraint, &params, &entities);
        assert_eq!(res, vec![0.0]);
    }

    #[test]
    fn test_angle_residual_degenerate_line_returns_zero() {
        let (entities, line_a, line_b, mut params) = setup_angle_lines(40.0);
        params[6] = 0.0;
        params[7] = 0.0;
        let constraint = Constraint::Angle {
            line_a,
            line_b,
            angle_rad: 40.0_f64.to_radians(),
            vertex_a: None,
            vertex_b: None,
        };
        let res = compute_constraint_residuals(&constraint, &params, &entities);
        assert_eq!(res, vec![0.0]);
    }
}
