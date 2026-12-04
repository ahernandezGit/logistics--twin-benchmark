import type { SimulationState } from './contract';
import type { CameraDescriptor } from './scene-description';

const MIN_PITCH_RAD = 0.04;
const MAX_PITCH_RAD = Math.PI / 2 - 0.04;
const MIN_RADIUS = 3;
const MAX_RADIUS = 250;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export class OrbitCameraController {
  private readonly initTargetX: number;
  private readonly initTargetY: number;
  private readonly initTargetZ: number;
  private readonly initYaw: number;
  private readonly initPitch: number;
  private readonly initRadius: number;

  private targetX: number;
  private targetY: number;
  private targetZ: number;
  private yaw: number;
  private pitch: number;
  private radius: number;
  private dirty = true;

  constructor(initial: CameraDescriptor) {
    this.initTargetX = initial.target[0];
    this.initTargetY = initial.target[1];
    this.initTargetZ = initial.target[2];

    const dx = initial.position[0] - this.initTargetX;
    const dy = initial.position[1] - this.initTargetY;
    const dz = initial.position[2] - this.initTargetZ;

    const r = Math.max(0.5, Math.hypot(dx, dy, dz));
    this.initRadius = clamp(r, MIN_RADIUS, MAX_RADIUS);
    this.initYaw = Math.atan2(dz, dx);
    this.initPitch = clamp(
      Math.asin(clamp(dy / r, -0.99, 0.99)),
      MIN_PITCH_RAD,
      MAX_PITCH_RAD,
    );

    this.targetX = this.initTargetX;
    this.targetY = this.initTargetY;
    this.targetZ = this.initTargetZ;
    this.yaw = this.initYaw;
    this.pitch = this.initPitch;
    this.radius = this.initRadius;
  }

  orbit(deltaYawRad: number, deltaPitchRad: number): void {
    this.yaw += deltaYawRad;
    this.pitch = clamp(this.pitch + deltaPitchRad, MIN_PITCH_RAD, MAX_PITCH_RAD);
    this.dirty = true;
  }

  zoom(scaleFactor: number): void {
    if (!Number.isFinite(scaleFactor) || scaleFactor <= 0) return;
    this.radius = clamp(this.radius * scaleFactor, MIN_RADIUS, MAX_RADIUS);
    this.dirty = true;
  }

  pan(deltaRightPx: number, deltaUpPx: number, viewportHeight: number): void {
    const scale = (this.radius / Math.max(200, viewportHeight)) * 1.4;
    const sinYaw = Math.sin(this.yaw);
    const cosYaw = Math.cos(this.yaw);
    const sinPitch = Math.sin(this.pitch);
    const cosPitch = Math.cos(this.pitch);

    // Camera right vector: (sin(yaw), 0, -cos(yaw))
    const rightX = sinYaw;
    const rightZ = -cosYaw;

    // Camera up vector: (-cos(yaw)*sin(pitch), cos(pitch), -sin(yaw)*sin(pitch))
    const upX = -cosYaw * sinPitch;
    const upY = cosPitch;
    const upZ = -sinYaw * sinPitch;

    this.targetX += (rightX * deltaRightPx + upX * deltaUpPx) * scale;
    this.targetY = Math.max(0, this.targetY + upY * deltaUpPx * scale);
    this.targetZ += (rightZ * deltaRightPx + upZ * deltaUpPx) * scale;
    this.dirty = true;
  }

  reset(): void {
    this.targetX = this.initTargetX;
    this.targetY = this.initTargetY;
    this.targetZ = this.initTargetZ;
    this.yaw = this.initYaw;
    this.pitch = this.initPitch;
    this.radius = this.initRadius;
    this.dirty = true;
  }

  applyToSimulationState(state: SimulationState, force = false): void {
    if (!this.dirty && !force) {
      state.cameraDirty = false;
      return;
    }

    const cosPitch = Math.cos(this.pitch);
    state.cameraPosition[0] =
      this.targetX + Math.cos(this.yaw) * cosPitch * this.radius;
    state.cameraPosition[1] = this.targetY + Math.sin(this.pitch) * this.radius;
    state.cameraPosition[2] =
      this.targetZ + Math.sin(this.yaw) * cosPitch * this.radius;

    state.cameraTarget[0] = this.targetX;
    state.cameraTarget[1] = this.targetY;
    state.cameraTarget[2] = this.targetZ;
    state.cameraDirty = true;
    this.dirty = false;
  }

  getPosition(): [number, number, number] {
    const cosPitch = Math.cos(this.pitch);
    return [
      this.targetX + Math.cos(this.yaw) * cosPitch * this.radius,
      this.targetY + Math.sin(this.pitch) * this.radius,
      this.targetZ + Math.sin(this.yaw) * cosPitch * this.radius,
    ];
  }

  getTarget(): [number, number, number] {
    return [this.targetX, this.targetY, this.targetZ];
  }
}

export function attachCanvasOrbitControls(
  canvas: HTMLCanvasElement,
  controller: OrbitCameraController,
): () => void {
  let dragMode: 'none' | 'orbit' | 'pan' = 'none';
  let activePointerId = -1;
  let lastX = 0;
  let lastY = 0;

  canvas.style.cursor = 'grab';
  canvas.style.touchAction = 'none';

  const onPointerDown = (e: PointerEvent): void => {
    if (e.button === 0 && !e.shiftKey) {
      dragMode = 'orbit';
    } else if (e.button === 2 || e.button === 1 || (e.button === 0 && e.shiftKey)) {
      dragMode = 'pan';
    } else {
      return;
    }

    e.preventDefault();
    activePointerId = e.pointerId;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.style.cursor = 'grabbing';
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic events in tests may not allow pointer capture.
    }
  };

  const onPointerMove = (e: PointerEvent): void => {
    if (dragMode === 'none') return;
    if (activePointerId !== -1 && e.pointerId !== activePointerId) return;

    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;

    if (dragMode === 'orbit') {
      controller.orbit(dx * 0.006, dy * 0.006);
    } else {
      controller.pan(-dx, dy, canvas.clientHeight || canvas.height || 900);
    }
  };

  const endDrag = (e: PointerEvent): void => {
    if (dragMode === 'none') return;
    if (activePointerId !== -1 && e.pointerId !== activePointerId) return;
    dragMode = 'none';
    activePointerId = -1;
    canvas.style.cursor = 'grab';
    try {
      if (canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore synthetic pointer event cleanup issues.
    }
  };

  const onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const clamped = clamp(e.deltaY, -240, 240);
    controller.zoom(Math.exp(clamped * 0.0012));
  };

  const onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  const onDblClick = (): void => {
    controller.reset();
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', onContextMenu);
  canvas.addEventListener('dblclick', onDblClick);

  return () => {
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerup', endDrag);
    canvas.removeEventListener('pointercancel', endDrag);
    canvas.removeEventListener('wheel', onWheel);
    canvas.removeEventListener('contextmenu', onContextMenu);
    canvas.removeEventListener('dblclick', onDblClick);
    canvas.style.cursor = '';
    canvas.style.touchAction = '';
  };
}
