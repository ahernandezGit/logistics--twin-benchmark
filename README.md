# Logistics Twin Benchmark

> **Status:** `v0.2` (Dynamic Operations, WebGPU Compute Flood Stress & GPU Timestamps)

An open, deterministic, and reproducible Web 3D benchmark comparing **Three.js** (`WebGPURenderer`) and **Babylon.js** (`WebGPUEngine` / `Engine`) in a realistic **Industrial Logistics Digital Twin** scenario.

Built with **engineering trade-offs** in mind: rather than declaring a single "winner", this framework produces auditable telemetry across frame-time percentiles (`P50` / `P95` / `P99` / `1% Low`), GPU pass timestamp queries (`gpuComputeMs` / `gpuRenderMs`), Time to First Frame (TTFF), CPU encoding cost, estimated GPU footprint, and heap memory behavior.

### Scene Modes
- **`baseline`**: Static high-density warehouse digital twin (orbital camera fixed, instanced static racks/pallets/cargo).
- **`operation` (Mode 1)**: Deterministic smooth orbital camera sweeping the warehouse plus animated instanced forklifts/AGVs (`forkliftCount`) patrolling aisles at `60 Hz` fixed-step.
- **`flood-stress` (Mode 2, WebGPU-only)**: Zero-copy GPU particle flood simulation (`Compute` -> `Render` via shared `StorageBuffer`s) colliding with static rack voxel occupancy (`64×16×64`) and dynamic forklift obstacles, supporting both `'idiomatic'` (Three.js TSL vs. Babylon.js WGSL) and `'shared-wgsl'` (`wgslFn` vs. `ComputeShader`) kernels.

### Automation URL Parameters
`/?engine=three|babylon&backend=webgpu|webgl2&mode=baseline|operation|flood-stress&shader=idiomatic|shared-wgsl&strategy=parametric|static-mesh&compression=raw|compressed&racks=400&forklifts=16&particles=50000&seed=42&warmup=2&measure=10&task=benchmark|leak|explore&autorun=1`

---

## Quick Start

### Prerequisites
- **Node.js >= 22 LTS**
- **pnpm >= 9** (`corepack enable && corepack prepare pnpm@latest-9 --activate`)

### Setup & Run
```bash
# 1. Install workspace dependencies
pnpm install

# 2. Generate and verify the deterministic dataset-v1 GLB assets
pnpm data:build
pnpm data:verify

# 3. Typecheck, lint, and run unit tests
pnpm typecheck
pnpm lint
pnpm test

# 4. Build and launch the production preview (required for valid benchmarks)
pnpm build
pnpm preview
```

---

## Architecture Overview

- `packages/core` (`@ltb/core`): Engine-agnostic PRNG, warehouse layout generator, `SceneDescription` builder, `EngineAdapter` contract, ring-buffer statistics, and benchmark runner.
- `packages/adapter-three` (`@ltb/adapter-three`): Idiomatic Three.js `WebGPURenderer` adapter (`InstancedMesh`, `matrixAutoUpdate = false`).
- `packages/adapter-babylon` (`@ltb/adapter-babylon`): Idiomatic Babylon.js `WebGPUEngine` / `Engine` adapter (`ThinInstance`, `freezeWorldMatrix`, `useRightHandedSystem = true`).
- `packages/ui` (`@ltb/ui`): Dependency-free Vanilla TypeScript control panel, live Canvas 2D frame-time chart, and JSON report exporter.
- `data-pipeline` (`@ltb/data-pipeline`): Deterministic offline GLB baking and SHA-256 manifest verification.
- `apps/web` (`@ltb/web`): Vite application configured with `COOP`/`COEP` headers and single-engine dynamic loading per run.

---

## Documentation

- [Benchmark Methodology](./docs/METHODOLOGY.md) — Metric definitions, execution phases, Chromium flags, and known asymmetries.
- [Architecture Decision Records](./docs/DECISIONS.md) — Rationale behind core contracts, asset strategy, and isolation guarantees.
- [Project Context (PT-BR)](./CONTEXT.MD) — Full strategic specification and milestone roadmap (`v0.1` -> `v0.3`).

---

## License

Released under the [MIT License](./LICENSE) (`Copyright (c) 2026 Alex Hernandez`).

Curated 3D models and PBR textures in `dataset-v1` (`wooden_crate_02`, `concrete_floor_02`, `blue_metal_plate`) are sourced from [Poly Haven](https://polyhaven.com/) under **CC0-1.0**.
