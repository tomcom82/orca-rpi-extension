// The user's zoom on top of the camera rig: pinch, ctrl+wheel or plain wheel. The camera sits at
// `target + eye * scale`; zooming about a point scales the whole rig about that point, so whatever
// is under the fingers stays under them. Pure, so it is tested without WebGL.
import { Vector3 } from 'three'

export type ZoomRig = { target: Vector3; scale: number }
export type ZoomLimits = { min: number; max: number; /** Furthest the target may drift from the origin. */ reach: number }

/** Galaxy view: in to about a star's neighbourhood, out until the whole disc is small, inside the sky shell. */
export const GALAXY_ZOOM: ZoomLimits = { min: 0.3, max: 2, reach: 600 }
/** System view: around the sun only, so `reach` is 0. */
export const SYSTEM_ZOOM: ZoomLimits = { min: 0.45, max: 2.5, reach: 0 }

export const restRig = (): ZoomRig => ({ target: new Vector3(), scale: 1 })

/** Zooms by `factor` (< 1 in, > 1 out) about `point` on the plane being looked at; `point` null
 *  zooms about the target. The scale is clamped to the limits; the target stays within `reach`. */
export function zoomAbout(rig: ZoomRig, factor: number, point: Vector3 | null, limits: ZoomLimits): ZoomRig {
  const scale = Math.min(limits.max, Math.max(limits.min, rig.scale * factor))
  const k = scale / rig.scale
  const about = point ?? rig.target
  const target = about.clone().add(rig.target.clone().sub(about).multiplyScalar(k))
  if (target.length() > limits.reach) target.setLength(limits.reach)
  return { target, scale }
}

/** The zoom factor for one wheel event. A trackpad pinch arrives as a wheel with ctrlKey and small
 *  deltas, so it zooms faster per unit than a mouse wheel; line-mode deltas are about 16 px a line. */
export function wheelFactor(e: { deltaY: number; deltaMode: number; ctrlKey: boolean }): number {
  const pixels = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1)
  return Math.exp(pixels * (e.ctrlKey ? 0.01 : 0.0015))
}
