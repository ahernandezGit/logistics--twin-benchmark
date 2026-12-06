<div align="center">

# Logistics Twin Benchmark

**An open, deterministic, zero-CDN WebGPU & WebGL2 benchmark comparing Three.js and Babylon.js in an Industrial Logistics Digital Twin.**

[![Release](https://img.shields.io/badge/release-v0.2-38bdf8?style=flat-square)](https://github.com/ahernandezGit/logistics--twin-benchmark)
[![Three.js](https://img.shields.io/badge/Three.js-r187%20WebGPU-049ef4?style=flat-square)](https://threejs.org/)
[![Babylon.js](https://img.shields.io/badge/Babylon.js-9.38%20WebGPU-f97316?style=flat-square)](https://www.babylonjs.com/)
[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e?style=flat-square)](./LICENSE)
[![Dataset: CC0-1.0](https://img.shields.io/badge/Dataset-CC0--1.0-a855f7?style=flat-square)](./docs/METHODOLOGY.md)

<br />

<img src="./docs/media/flood-stress-orbit-180.gif" alt="WebGPU Compute Flood Stress — 250,000 zero-copy GPU particles colliding with 400 PBR warehouse racks and 16 moving forklifts" width="100%" />

*Live WebGPU capture (`flood-stress` · `showcase` preset): offline IBL, `2048×2048` PCF soft shadows, cutaway industrial warehouse shell, 400 PBR-textured racks, 16 patrolling forklifts, and 250,000 zero-copy Fresnel fluid droplets.*
[▶ Live demo — try this flood-stress scene](https://logistics--twin-benchmark.pages.dev/?engine=three&backend=webgpu&mode=flood-stress&visual=showcase&shader=idiomatic&particles=250000&forklifts=16&strategy=static-mesh&compression=compressed&racks=400&seed=42&warmup=2&measure=10&liveUi=1&task=explore&autorun=1)

</div>

---

## Why Logistics Twin Benchmark?

Most Web 3D benchmarks declare a single "FPS winner" on synthetic spinning cubes while ignoring VSync clamping, shader warm-up bias, asset compression, GPU pass timing, and memory leaks.

**Logistics Twin Benchmark** is built around **engineering trade-offs** and **reproducible telemetry**:
- **Engine-agnostic ground truth (`@ltb/core`)**: One deterministic PRNG (`splitmix32` + `sfc32`) generates identical warehouse layouts, instance transforms, triangle counts, and fixed-step (`60 Hz`) forklift trajectories for both engines.
- **Zero-copy WebGPU Compute -> Render**: In `flood-stress` mode, particle positions stay strictly on the GPU (`StorageBuffer` -> instanced vertex shader) with zero CPU readbacks, supporting both **idiomatic** shaders (Three.js TSL vs. Babylon.js WGSL) and a **verbatim shared WGSL physics kernel** (`wgslFn` vs. `ComputeShader`).
- **Honest GPU & CPU telemetry**: Non-blocking WebGPU `timestamp-query` measurements for `gpuComputeMs` and `gpuRenderMs` (reporting `N/A` if unsupported by hardware/driver — never estimated), alongside `P50` / `P95` / `P99` / `1% Low`, TTFF, and a `10×` mount/dispose memory leak test.
- **100% self-contained (`0` external requests)**: All Meshopt, KTX2/Basis Universal, `glslang`, and `twgsl` decoders are vendored locally under `apps/web/public/vendor/` with `COOP`/`COEP` headers enabled.
- **Dual Visual Presets (`baseline` vs. `showcase`)**: Keep pure, shadow-free baseline runs 100% reproducible, or switch to **`showcase`** (`&visual=showcase`) for offline procedural IBL, `2048×2048` PCF soft shadows, cutaway warehouse architecture (columns, safety curb, lane markings, high-bay LEDs), and glossy Fresnel/specular water droplets across both engines.
- **Interactive Explore Mode**: Inspect any scenario live with mouse orbit, pan, zoom, and camera reset without contaminating deterministic benchmark runs.

---

## Engine Parity (Three.js vs. Babylon.js)

<div align="center">
  <img src="./docs/media/engine-parity.png" alt="Side-by-side comparison of Three.js r187 WebGPU (shared-wgsl) and Babylon.js 9.38 WebGPU (WGSL) rendering the exact same warehouse digital twin and 50,000 flood particles" width="100%" />
</div>

Both engines render the exact same `SceneDescription` in a right-handed Y-up coordinate system (`useRightHandedSystem = true` in Babylon.js), isolated to **one engine per page** via dynamic imports so heap, shader caches, and WebGPU devices never cross-contaminate.

---

## Scene Modes & Geometry Strategies

### Scene Modes

| Mode | Backends | Workload | What It Stresses |
| :--- | :--- | :--- | :--- |
| **`baseline`** | WebGPU, WebGL2 | Static warehouse racks, pallets, cargo & fixed camera | Static instancing throughput, draw-call batching, TTFF & upload cost |
| **`operation`** | WebGPU, WebGL2 | Smooth orbital camera + animated forklifts patrolling aisles (`60 Hz`) | Per-frame dynamic matrix uploads (`InstancedMesh` / `ThinInstance`) & frustum-wide visibility |
| **`flood-stress`** | **WebGPU only** | Zero-copy GPU particle flood (`16k`–`250k` particles) colliding with static rack voxels & dynamic forklifts | WebGPU Compute pipelines, `StorageBuffer` -> vertex sharing, `idiomatic` TSL vs. `shared-wgsl` kernels |

### Geometry & Asset Strategies

| Strategy | Assets & Textures | Purpose |
| :--- | :--- | :--- |
| **`parametric`** | Pure procedural racks, pallets, cargo & forklifts | Zero-fetch baseline isolating pure draw/transform cost |
| **`static-mesh` (`raw`)** | Uncompressed GLBs + `512×512` PNG PBR maps (CC0 Poly Haven) | Baseline GLB parse & uncompressed VRAM/upload cost |
| **`static-mesh` (`compressed`)** | `KHR_mesh_quantization` + `EXT_meshopt_compression` GLBs (**-64.2%**) + UASTC/Zstd KTX2 textures (**-34.8%** disk, **4×** less VRAM) | Real-world compressed asset & GPU transcoding trade-offs |
| **`hybrid-splat`** *(v0.3 roadmap)* | 3D Gaussian Splatting + Radix Sort in GPU | Upcoming v0.3 hybrid digital twin workload |

---

## Telemetry Dashboard & Interactive Exploration

<div align="center">
  <img src="./docs/media/ui-telemetry.png" alt="Logistics Twin Benchmark web UI showing control panel, 3D WebGPU viewport, live frame-time chart, and detailed GPU/CPU/TTFF/memory result cards" width="96%" />
</div>

Every benchmark run produces a structured, exportable JSON report (`Export JSON`) covering:
- **Frame Interval (`rAF`)** & **CPU Frame (`sync + render`)**: Mean, `P50`, `P95`, `P99`, `1% Low` (ms & FPS), Min/Max.
- **GPU Compute Pass** & **GPU Render Pass**: Asynchronous WebGPU `timestamp-query` percentiles (or `N/A` when unavailable).
- **Load & TTFF Breakdown**: Adapter init, asset fetch, scene build, GLB parse, buffer upload, shader precompilation, and Time to First Frame.
- **Ground Truth & Hygiene**: Authoritative instance/triangle counts, estimated GPU bytes, JS heap & `measureUserAgentSpecificMemory()`, `crossOriginIsolated`, GPU adapter info, and `externalRequests` verification.

### Interactive `Explore Scene` Controls

Click **Explore Scene** in the control panel (or pass `task=explore&autorun=1`) to navigate any mode freely in real time:

| Input | Action |
| :--- | :--- |
| **Left-drag** | Orbit camera around warehouse |
| **Right-drag / Middle-drag / `Shift` + Left-drag** | Pan camera target |
| **Mouse Wheel** | Smooth zoom (`3 m` – `250 m`) |
| **Double-click** (or **Reset Camera**) | Reset to initial overview |

---

## Quick Start

### Prerequisites
- **Node.js >= 22 LTS**
- **pnpm >= 9** (`corepack enable && corepack prepare pnpm@latest-9 --activate`)

### Setup & Run
```bash
# 1. Install workspace dependencies
pnpm install

# 2. Generate and verify the deterministic dataset-v1 GLB & KTX2 assets
pnpm data:build
pnpm data:verify

# 3. Typecheck, lint, and run unit tests
pnpm typecheck
pnpm lint
pnpm test

# 4. Build and launch the production preview (required for valid benchmarks)
pnpm build
pnpm preview

# 5. (Optional) Run the automated Playwright WebGPU E2E suite in Chrome
pnpm e2e
```

### Automation URL Parameters

Every configuration can be launched headlessly or shared directly via URL:

```text
/?engine=three|babylon
  &backend=webgpu|webgl2
  &mode=baseline|operation|flood-stress
  &visual=baseline|showcase
  &shader=idiomatic|shared-wgsl
  &strategy=parametric|static-mesh
  &compression=raw|compressed
  &racks=400
  &forklifts=16
  &particles=50000
  &seed=42
  &warmup=2
  &measure=10
  &task=benchmark|leak|explore
  &autorun=1
```

---

## Architecture Overview

```text
├── packages/
│   ├── core/             # @ltb/core — PRNG, layout, SceneDescription, simulation, flood WGSL, orbit camera, runner & leak test
│   ├── adapter-three/    # @ltb/adapter-three — Three.js WebGPURenderer, TSL / wgslFn flood pass, GPU timestamps
│   ├── adapter-babylon/  # @ltb/adapter-babylon — Babylon.js WebGPUEngine / Engine, ComputeShader + WGSL ShaderMaterial
│   └── ui/               # @ltb/ui — Zero-dependency Vanilla TS control panel, Canvas 2D chart & JSON exporter
├── data-pipeline/        # @ltb/data-pipeline — Deterministic GLB + Meshopt + KTX2 baking & SHA-256 verification
├── apps/web/             # @ltb/web — Vite 8 app with COOP/COEP headers & single-engine dynamic loading
├── e2e/                  # Playwright Chrome WebGPU parity, leak-test & interactive explore E2E tests
└── docs/                 # Methodology, ADRs & captured media assets
```

---

## Roadmap

- [x] **v0.1** — Controlled baseline, `parametric` vs. `static-mesh` (raw + Meshopt/KTX2), CC0 Poly Haven dataset, `10×` leak test, zero-CDN vendoring, Playwright E2E.
- [x] **v0.2** — Mode 1 (`operation`: orbital camera + animated forklifts), Mode 2 (`flood-stress`: zero-copy WebGPU compute flood with `idiomatic` vs. `shared-wgsl`), non-blocking GPU timestamp queries, and interactive `Explore Scene` mode.
- [ ] **v0.3** — `hybrid-splat` (3D Gaussian Splatting + GPU Radix Sort) and multi-hardware comparative report.

---

## Documentation

- [Benchmark Methodology](./docs/METHODOLOGY.md) — Metric definitions, execution phases, Chromium flags, bundle sizes, and known engine asymmetries.
- [Architecture Decision Records](./docs/DECISIONS.md) — ADRs `001`–`019` documenting core contracts, asset pipeline, zero-copy compute, and timestamp query design.
- [Project Context (PT-BR)](./CONTEXT.MD) — Full strategic specification and roadmap (`v0.1` -> `v0.3`).

---

## License

Released under the [MIT License](./LICENSE) (`Copyright (c) 2026 Alex Hernandez`).

Curated 3D models and PBR textures in `dataset-v1` (`wooden_crate_02`, `concrete_floor_02`, `blue_metal_plate`) are sourced from [Poly Haven](https://polyhaven.com/) under **CC0-1.0**.
