# Architectural Decision Records (ADRs)

This document records the foundational engineering and methodology decisions for **Logistics Twin Benchmark** (`@ltb/*`).

---

## ADR-001: Node.js 22 LTS and pnpm 9+ Toolchain
- **Context:** Modern WebGPU packages (`three/webgpu`, Vite 6, Playwright, `typescript-eslint`) require Node >= 20 and modern workspace resolution.
- **Decision:** Standardize on **Node.js 22 LTS** and **pnpm 9+** with `save-exact=true` in `.npmrc`.
- **Consequences:** Reproducible dependency graphs across contributors and CI; older Node runtimes (e.g., Node 16) are unsupported.

## ADR-002: CC0-First Asset Strategy for v0.1 (`dataset-v1`)
- **Context:** Objaverse-XL / ObjaversePlusPlus require large downloads, heterogeneous license auditing (CC-BY attribution chains), and extensive mesh cleanup, introducing high risk for v0.1.
- **Decision:** In v0.1, `dataset-v1` uses **CC0-1.0** geometry baked directly from `@ltb/core` procedural generators plus curated CC0 packs (Kenney, Quaternius, Poly Haven). Objaverse-XL/PlusPlus is deferred to `dataset-v2`.
- **Consequences:** 100% deterministic, IP-clean, and locally verifiable (`sha256`) assets from day one, enabling apples-to-apples comparison between runtime procedural generation and pre-baked GLB loading.

## ADR-003: Neutral `SceneDescription` Owned by `@ltb/core`
- **Context:** If each engine adapter builds its own scene geometry or instance transforms independently, subtle differences in vertex counts, winding, or placement can invalidate benchmark comparisons.
- **Decision:** `@ltb/core` generates a single engine-agnostic `SceneDescription` containing typed-array geometry (`positions`, `normals`, `indices`), `MeshSource` (procedural or GLB bytes), `MaterialDescriptor`s, and SoA column-major `Float32Array` `InstanceBatch` matrices.
- **Consequences:** Triangle and instance ground truth is guaranteed identical across all engines by construction.

## ADR-004: `@ltb/core` Owns Deterministic Simulation (`sync(state)`)
- **Context:** Having each adapter advance its own simulation state risks divergence over time and duplicates PRNG/pathing logic.
- **Decision:** Replace `stepSimulation(dt, state)` with `sync(state: SimulationState)` on `EngineAdapter`. `@ltb/core` runs fixed-timestep deterministic updates and passes state to adapters solely for GPU/scene-graph synchronization.
- **Consequences:** Frame-for-frame deterministic parity and zero duplicated simulation logic across adapters.

## ADR-005: Allocation-Free Telemetry via `readTelemetry(out)`
- **Context:** Returning a fresh object from `getTelemetry()` on every frame creates garbage-collection pressure inside the hot measurement loop.
- **Decision:** Adapters implement `readTelemetry(out: FrameTelemetry): void`, mutating a preallocated struct initialized with `NaN` (`createFrameTelemetry()`).
- **Consequences:** Zero per-frame heap allocations from telemetry collection.

## ADR-006: Explicit `AdapterCapabilities` Negotiation
- **Context:** Not all browsers, GPUs, or backends support optional WebGPU features such as `timestamp-query`, compute shaders, or Gaussian splats.
- **Decision:** `adapter.init()` returns `AdapterCapabilities` (`backend`, `timestampQuery`, `compute`, `splats`). Unavailable timing metrics remain `NaN` (serialized/displayed as `N/A`), never simulated or estimated.
- **Consequences:** Honest, machine-readable capability reporting in benchmark outputs.

## ADR-007: `estimatedGpuBytes` Instead of Claimed VRAM Observation
- **Context:** Web browsers intentionally do not expose physical or allocated GPU VRAM due to fingerprinting and security boundaries.
- **Decision:** Compute `estimatedGpuBytes` in `@ltb/core` directly from `SceneDescription` (unique vertex/index buffers + `64 * instanceCount` matrix bytes) as a deterministic lower bound, alongside engine-reported resource counters as a cross-check.
- **Consequences:** Transparent, defensible GPU memory accounting without misleading VRAM claims.

## ADR-008: Vanilla TypeScript UI (`@ltb/ui`)
- **Context:** Frameworks such as React or Vue add bundle overhead, scheduler ticks, and reconciliation allocations that can skew memory and frame-time telemetry.
- **Decision:** Implement `@ltb/ui` in dependency-free Vanilla TypeScript using direct DOM manipulation and a Canvas 2D ring-buffer frame chart.
- **Consequences:** Minimal runtime footprint and zero framework interference during measurement loops.

## ADR-009: Fresh Page & Single Dynamic Engine Import per Run
- **Context:** Loading both Three.js and Babylon.js in the same JS realm contaminates `usedJSHeapSize`, `measureUserAgentSpecificMemory()`, and WebGPU/WebGL driver state.
- **Decision:** Triggering a run navigates to a clean URL (`autorun=1`) and dynamically imports **only** the selected `@ltb/adapter-*` module.
- **Consequences:** Isolated heap, shader cache, and bundle measurements per engine run.

## ADR-010: Materials Sourced from `SceneDescription`, Not GLBs
- **Context:** Embedded GLTF materials can differ in shader graph complexity or texture bindings across loaders, breaking visual and shader-compilation parity.
- **Decision:** All materials are defined by `MaterialDescriptor` in `SceneDescription`. Baked GLBs carry geometry only; any default/loaded materials or textures produced by engine GLTF loaders are disposed immediately.
- **Consequences:** Comparable PBR shader graphs (`MeshStandardMaterial` vs. `PBRMetallicRoughnessMaterial`) across engines.

## ADR-011: Babylon.js `scene.useRightHandedSystem = true`
- **Context:** `@ltb/core` uses a right-handed Y-up coordinate system (matching glTF 2.0 and Three.js). Babylon.js defaults to left-handed coordinates.
- **Decision:** Set `scene.useRightHandedSystem = true` in `@ltb/adapter-babylon` immediately after scene creation.
- **Consequences:** Identical camera framing, rotation directions, and column-major transform interpretation without per-matrix handedness conversion.

## ADR-012: Babylon.js Barrel Import (`@babylonjs/core`) in v0.1
- **Context:** Deep ES-module imports (`@babylonjs/core/Engines/webgpuEngine`, etc.) reduce bundle size in Babylon.js, whereas `@babylonjs/core` pulls in the barrel index.
- **Decision:** Use `@babylonjs/core` barrel imports in v0.1 for implementation clarity, explicitly documenting the resulting bundle-size asymmetry in [METHODOLOGY.md](./METHODOLOGY.md) with a `TODO` to evaluate tree-shaken deep imports in a follow-up optimization pass.
- **Consequences:** Clear baseline code today; bundle-size comparisons between Three.js and Babylon.js in v0.1 must be read with this caveat.

## ADR-013: Local Vendoring of Babylon `glslang`/`twgsl` & Three Tone Mapping
- **Context:** By default, `WebGPUEngine.initAsync()` fetches `glslang.js/wasm` and `twgsl.js/wasm` from `cdn.babylonjs.com`, which introduces external network requests and violates COEP/reproducibility. Additionally, GLTF parsing across engines must extract pure geometry without leaking loader materials or `__root__` transforms.
- **Decision:** Vendor `glslang` and `twgsl` directly from `@babylonjs/core/assets/` into `apps/web/public/vendor/babylon/` and pass local paths to `initAsync()`. Extract GLB geometry via `VertexData.ExtractFromMesh()` and dispose the `AssetContainer` immediately. Standardize Three.js `WebGPURenderer` on `SRGBColorSpace` + `ACESFilmicToneMapping`.
- **Consequences:** Zero external CDN requests during benchmark runs (`externalRequests.length === 0`) and clean, leak-free GLB geometry ingestion.

## ADR-014: Dual Raw + Meshopt Compressed GLBs (`KHR_mesh_quantization` + `EXT_meshopt_compression`)
- **Context:** Measuring upload and parse trade-offs requires both raw uncompressed GLBs and Meshopt-compressed GLBs, without introducing external CDN decoder fetches in Babylon.js or quantization scale mismatches when instancing.
- **Decision:** Bake both `raw` and `compressed` (`quantize()` + `meshopt({ level: 'medium' })`) GLBs in `@ltb/data-pipeline`, vendor Babylon's `meshopt_decoder.js` into `apps/web/public/vendor/babylon/meshopt/`, and decode/bake node dequantization transforms into Float32 attributes during adapter GLB ingestion (`GLTFLoader` + `MeshoptDecoder` in Three.js; `MeshoptCompression.Configuration` + `VertexData.transform()` in Babylon.js).
- **Consequences:** Identical world-space geometry bounds and triangle counts across `parametric`, `static-mesh (raw)`, and `static-mesh (compressed)` with 0 external requests.

## ADR-015: Automated 10× Mount/Dispose Leak Test Protocol
- **Context:** Single-run benchmarks do not expose retained GPU buffers, uncollected geometries, or growing JS closures across repeated scene lifecycles.
- **Decision:** Implement `runLeakTest()` in `@ltb/core` to run `N` consecutive `init` -> `loadScene` -> 3 frames -> `dispose()` cycles, invoking `--expose-gc` `gc()` (when present) and computing OLS heap slope (`heapSlopeBytesPerCycle`) skipping cycle 1 cold-start warmup (`analyzeLeakSamples`).
- **Consequences:** Automated, reproducible `.dispose()` hygiene verification alongside `measureUserAgentSpecificMemory()` before/after sampling.

## ADR-016: CC0 Poly Haven Assets & Local KTX2 (Basis Universal) Transcoding
- **Context:** Benchmarking realistic GPU memory and upload costs requires real PBR textures and artist-authored meshes alongside procedural racks, without introducing third-party CDN requests or licensing encumbrances.
- **Decision:** Curate **CC0-1.0** Poly Haven `wooden_crate_02` (5,176 triangles, normalized to pallet bounds) for `cargo` in `static-mesh` mode and 6 `512×512` PBR maps (`wooden_crate_02`, `concrete_floor_02`, `blue_metal_plate`) baked in dual **raw PNG** and **UASTC+Zstd KTX2** formats (`ktx2-encoder`). Vendor Three.js `basis_transcoder` (`/vendor/three/basis/`) and Babylon.js `babylon.ktx2Decoder.js` + WASM transcoders (`/vendor/babylon/ktx2/`) locally. Keep `parametric` mode pure procedural without textures.
- **Consequences:** Full comparison across procedural vs. static GLB + raw PNG vs. Meshopt+KTX2 compression with zero external network requests.

## ADR-017: Deterministic Orbital Camera & Forklift Patrols in `@ltb/core`
- **Context:** Mode 1 (`operation`) must stress per-frame dynamic transform uploads and frustum-wide visibility across Three.js and Babylon.js without drifting trajectories or per-frame GC pressure.
- **Decision:** Implement `stepWarehouseSimulation()` in `@ltb/core` (`packages/core/src/simulation.ts`) using preallocated typed arrays (`cameraPosition`, `cameraTarget`, `forkliftMatrices`, `forkliftObstacles`) in `SimulationState` (`createSimulationState()`). Compute fixed-timestep orbital camera poses and aisle-patrol forklift matrices deterministically on CPU, updating `InstancedMesh.instanceMatrix` (Three.js, `frustumCulled = false`) and `thinInstanceSetBuffer(..., false)` + `thinInstanceBufferUpdated('matrix')` + `alwaysSelectAsActiveMesh = true` (Babylon.js).
- **Consequences:** Identical motion paths across both engines with zero per-frame JS heap allocations in `sync()` and `render()`.

## ADR-018: Zero-Copy WebGPU Compute-to-Render Flood Simulation & Dual Shader Modes
- **Context:** Mode 2 (`flood-stress`) benchmarks GPU particle physics + obstacle collision via WebGPU Compute, where any CPU readback (`mapAsync`) would invalidate zero-copy GPU performance, and where compiler differences between TSL and hand-written WGSL must be testable explicitly.
- **Decision:** Store particle positions (`vec4<f32>` = `xyz` + `speedNorm`) in a shared GPU storage buffer (`StorageInstancedBufferAttribute` in Three.js; `StorageBuffer` with `BUFFER_CREATIONFLAG_VERTEX | BUFFER_CREATIONFLAG_STORAGE` wrapped by an instanced `VertexBuffer` + WGSL `ShaderMaterial` in Babylon.js) so compute outputs flow straight into instanced vertex shading with zero CPU readback. Expose `shaderMode: 'idiomatic' | 'shared-wgsl'`: `'idiomatic'` compares native Three.js TSL nodes against Babylon.js WGSL `ComputeShader`, while `'shared-wgsl'` passes identical WGSL physics functions (`packages/core/src/flood-wgsl.ts`) to Three.js via `wgslFn` and to Babylon.js via `ComputeShader`.
- **Consequences:** Supports both apples-to-apples physics-kernel benchmarking (`shared-wgsl`) and idiomatic ecosystem comparisons (`idiomatic`) with zero GPU-to-CPU roundtrips.

## ADR-019: Non-Blocking WebGPU Timestamp Queries & Honest `N/A` Reporting
- **Context:** Measuring GPU compute and render pass duration requires WebGPU `timestamp-query`, which may be disabled or unsupported on some GPUs/browsers and is asynchronous (`mapAsync` readback).
- **Decision:** Enable `trackTimestamp: true` on Three.js `WebGPURenderer` (resolving `TimestampQuery.COMPUTE` and `TimestampQuery.RENDER` non-blockingly) and `deviceDescriptor: { requiredFeatures: ['timestamp-query'] }` + `enableGPUTimingMeasurements = true` + `EngineInstrumentation` on Babylon.js `WebGPUEngine` (deriving `gpuRenderMs = max(0, totalGpuMs - gpuComputeMs)` using `ComputeShader.gpuTimeInFrame` and `gpuFrameTimeCounter`). Never block the frame loop for readbacks and always record `NaN` (`"N/A"` in UI, `null` / empty summary in JSON) whenever `timestamp-query` is unsupported.
- **Consequences:** Zero frame-loop stalls from GPU profiling and guaranteed integrity when hardware/driver timers are unavailable.

## ADR-020: Dual Visual Preset (`baseline` vs. `showcase`) with Offline IBL, Shadows & Fluid Shading
- **Context:** Pure baseline benchmarking disables shadows, IBL, and atmospheric cues to isolate raw instancing and compute cost, making metallic PBR racks appear dark and flood particles look like flat debug cubes. Users and reviewers also want a realistic digital-twin presentation and the ability to benchmark high-quality lighting overhead fairly across engines.
- **Decision:** Introduce `visualPreset: 'baseline' | 'showcase'` (`&visual=baseline|showcase`), leaving `'baseline'` bit-for-bit unchanged. In `'showcase'`, `@ltb/core` adds a cutaway industrial warehouse shell (perimeter H-columns, low safety curb, floor lane stripes, emissive high-bay LEDs) and smooth 20-triangle droplet geometry (`buildDroplet()`), while both adapters enable offline procedural IBL (`PMREMGenerator` + `RoomEnvironment` in Three.js; `RawCubeTexture` studio cubemap in Babylon.js), 2048×2048 PCF soft directional shadows, subtle `Exp2` fog, and identical Fresnel + Blinn-Phong specular fluid droplet shading with zero external network requests.
- **Consequences:** High-impact visuals for both live `Explore Scene` and `Run Benchmark`, enabling direct measurement of IBL + shadow + fluid shading cost across Three.js and Babylon.js without breaking v0.1/v0.2 baseline reproducibility.
