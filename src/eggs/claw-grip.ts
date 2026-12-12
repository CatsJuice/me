import type { Body } from 'cannon-es'
import { Vec3 } from 'cannon-es'

/** Joint lengths in metres, before scaling the claw to the median prize. */
export const UPPER = 0.09
export const LOWER = 0.085
export const TIP = 0.011

export function pose(open: number): { spread: number, inward: number } {
  return { spread: 0.22 + 0.68 * open, inward: 0.62 - 0.57 * open }
}

// Forward kinematics at the centre of the rubber pad. One table serves both the
// wall stops and the three independent contact sweeps as the fingers close.
const STEPS = 64
const arc = Array.from({ length: STEPS + 1 }, (_, i) => {
  const { spread, inward } = pose(i / STEPS)
  const lower = spread - inward
  const elbow = 0.036 + Math.sin(spread) * UPPER
  const radius = elbow + Math.sin(lower) * (LOWER + 0.004) - Math.cos(lower) * 0.022
  const depth = 0.025 + Math.cos(spread) * UPPER + Math.cos(lower) * (LOWER + 0.004) + Math.sin(lower) * 0.022
  return { radius, depth, edge: Math.max(elbow, radius) + TIP }
})
export const fingers = [0, 1, 2].map((i) => {
  const angle = i * Math.PI * 2 / 3 + Math.PI / 3
  return {
    angle,
    x: Math.sin(angle),
    z: Math.cos(angle),
  }
})
interface Point { x: number, y: number, z: number }

export function wallLimit(pos: Point, scale: number, w: number, d: number, finger: number): number {
  const { x, z } = fingers[finger]!
  const room = Math.min(
    Math.abs(x) < 1e-6
      ? Infinity
      : (w / 2 - pos.x * Math.sign(x)) / Math.abs(x),
    (d / 2 - pos.z * Math.sign(z)) / Math.abs(z),
  ) / scale
  if (room >= arc[STEPS]!.edge)
    return 1
  let i = STEPS
  while (i > 0 && arc[i]!.edge > room)
    i--
  return i / STEPS
}

/**
 * Close each rubber tip against the oriented box, stopping at its first contact.
 * The claw only needs this sweep at the bottom of the drop, not during every physics step.
 */
export function contacts(body: Body, size: number, pos: Point, scale: number, w: number, d: number): number[] {
  const pad = new Vec3()
  const local = new Vec3()
  const r = TIP * scale
  const half = size / 2
  return fingers.map(({ x, z }, finger) => {
    const start = Math.round(wallLimit(pos, scale, w, d, finger) * STEPS)
    for (let i = start; i > 0; i--) {
      const { radius, depth } = arc[i]!
      pad.set(pos.x + x * radius * scale, pos.y - depth * scale, pos.z + z * radius * scale)
      body.pointToLocalFrame(pad, local)
      const dx = Math.max(0, Math.abs(local.x) - half)
      const dy = Math.max(0, Math.abs(local.y) - half)
      const dz = Math.max(0, Math.abs(local.z) - half)
      if (dx * dx + dy * dy + dz * dz <= r * r)
        return i / STEPS
    }
    return 0
  })
}

/**
 * A soft grip at a point above the box's centre. Applying the spring there,
 * rather than translating the centre, lets gravity rotate an off-centre catch.
 * All velocities and forces are evaluated at the fixed physics timestep.
 */
export class Grip {
  private readonly pivot = new Vec3()
  private readonly arm = new Vec3()
  private readonly force = new Vec3()
  private readonly speed = new Vec3()
  private readonly offset = new Vec3()
  private readonly lift: number
  private readonly travel: number

  constructor(private readonly body: Body, size: number, pos: Point, touches: number) {
    const p = body.position
    const dx = pos.x - p.x
    const dz = pos.z - p.z
    const error = Math.hypot(dx, dz) / size
    // The fingers cradle the lower half. A poor two-finger catch has only a
    // short ledge to rest on and slides out as the claw rises.
    this.travel = (touches < 3 && error > 0.22) || error > 0.42
      ? size * 0.8
      : Infinity
    this.lift = pos.y
    const pivot = new Vec3(dx * 0.28, size * 0.28, dz * 0.28)
    body.vectorToLocalFrame(pivot, this.pivot)
    this.offset.set(p.x + pivot.x - pos.x, p.y + pivot.y - pos.y, p.z + pivot.z - pos.z)
    body.wakeUp()
  }

  /** Returns false if the pads ran out of purchase or the box snagged on the pile. */
  hold(pos: Point, size: number): boolean {
    const b = this.body
    b.quaternion.vmult(this.pivot, this.arm)
    const p = b.position
    const f = this.force
    f.set(
      pos.x + this.offset.x - p.x - this.arm.x,
      pos.y + this.offset.y - p.y - this.arm.y,
      pos.z + this.offset.z - p.z - this.arm.z,
    )
    if (pos.y - this.lift > this.travel || f.lengthSquared() > (size * 0.46) ** 2)
      return false
    b.angularVelocity.cross(this.arm, this.speed)
    this.speed.vadd(b.velocity, this.speed)
    // 120 Hz integration, 0.12 kg box. Cap the force so a trapped box
    // cannot launch the rest of the pile while breaking loose.
    f.scale(210, f)
    f.addScaledVector(-6.4, this.speed, f)
    const force = f.length()
    if (force > 6)
      f.scale(6 / force, f)
    b.applyForce(f, this.arm)
    b.angularVelocity.scale(0.958, b.angularVelocity)
    return true
  }
}
