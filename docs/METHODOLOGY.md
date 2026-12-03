# Benchmark Methodology (v0.2)

This document defines the measurement protocol, metric definitions, browser environment requirements, and known engine asymmetries for **Logistics Twin Benchmark**.

---

## 1. Core Principles

1. **Production Builds Only:** All benchmark measurements MUST run against the production bundle (`pnpm build` followed by `pnpm preview`), never the Vite dev server (`vite dev`).
2. **One Engine per Page:** Each benchmark run loads in a fresh page context via dynamic import (`@ltb/adapter-three` or `@ltb/adapter-babylon`), preventing cross-engine heap, shader cache, and WebGPU device contamination.
3. **Deterministic Ground Truth:** Scene layout, instance counts, transforms, and triangle counts are computed once in `@ltb/core` (`SceneDescription`) using a seeded PRNG (`splitmix32` + `sfc32`).
4. **Honest Unavailable Metrics:** Optional hardware features (such as WebGPU `timestamp-query`) are reported as `NaN` / `"N/A"` when unsupported—never approximated.

---

## 2. Controlled Rendering Modes (`v0.2`)

All modes share these baseline invariants:
- **Canvas Size:** Fixed `1600 × 900` CSS/physical pixels (`devicePixelRatio` forced to `1` on renderer/engine).
- **Antialiasing / MSAA:** Disabled (`antialias: false`).
- **Shadows:** Disabled in v0.2.
- **Coordinate System:** Right-handed, Y-up, meters.
- **Lighting & Materials:** Defined centrally via `SceneDescription` descriptors (`DirectionalLight` + ambient/hemispheric fill, PBR metallic-roughness).

Scene modes progress through three workload tiers:
1. **Mode 0 (`baseline`)**: Static warehouse layout, fixed orbital camera, frozen static instances (`matrixAutoUpdate = false` in Three.js; `thinInstanceSetBuffer(..., true)` + `freezeWorldMatrix()` + `freezeActiveMeshes()` in Babylon.js).
2. **Mode 1 (`operation`)**: Deterministic `60 Hz` fixed-step simulation (`stepWarehouseSimulation`) animating a smooth orbital camera around the warehouse centroid and instanced yellow forklifts patrolling aisles (`dynamicBatches`). Tests dynamic per-frame matrix uploads without per-frame JS heap allocations.
3. **Mode 2 (`flood-stress`, WebGPU-only)**: Zero-copy GPU particle flood simulation (`Compute` -> `Render` via shared GPU `StorageBuffer`s) colliding with static rack occupancy (`64×16×64` `VoxelGridDescriptor`) and dynamic forklift bounding spheres (`forkliftObstacles`):
   - `shaderMode = 'idiomatic'`: Compares native Three.js TSL compute nodes against Babylon.js WGSL `ComputeShader` (`workgroup_size(64)`).
   - `shaderMode = 'shared-wgsl'`: Uses verbatim shared WGSL physics kernels (`WGSL_FLOOD_INTEGRATE_VEL`, `WGSL_FLOOD_COLLIDE_OBSTACLE`, `WGSL_FLOOD_INTEGRATE_POS`) in Three.js via `wgslFn` and in Babylon.js via `ComputeShader`.

---

## 3. Execution Phases

Every run proceeds sequentially through four phases:
1. **`init`**: Canvas sizing and adapter initialization (`WebGPURenderer.init()` or `WebGPUEngine.initAsync()` / `Engine`).
2. **`load`**: Layout generation, optional GLB fetch (`static-mesh` mode), `SceneDescription` construction, buffer upload, and **explicit shader precompilation** (`compileAsync` / `whenReadyAsync`).
3. **`warmup`** *(default: `2 s`)*: Unrecorded `requestAnimationFrame` loop to stabilize JIT compilation, GPU driver scheduling, and memory caches.
4. **`measure`** *(default: `10 s`)*: Allocation-free hot loop collecting frame intervals, CPU frame times, and engine counters into preallocated `Float64Array` ring buffers.

---

## 4. Metric Definitions

| Metric | Definition | Notes |
| :--- | :--- | :--- |
| **`frameIntervalMs`** | Delta (`t_n - t_{n-1}`) between consecutive `requestAnimationFrame` timestamps during `measure`. | Reflects end-to-end presentation cadence. Subject to VSync clamping unless Chromium VSync flags are disabled. |
| **`cpuFrameMs`** | `performance.now()` delta immediately wrapping `adapter.sync(state)` + `adapter.render()`. | Isolates JS/CPU scene traversal and command encoding overhead, independent of VSync wait. |
| **`gpuComputeMs`** | Non-blocking WebGPU `timestamp-query` compute-pass duration (`flood-stress`). | Three.js resolves `TimestampQuery.COMPUTE`; Babylon.js reads `ComputeShader.gpuTimeInFrame` (`ns -> ms`). Reports `NaN` / `"N/A"` if unsupported. |
| **`gpuRenderMs`** | Non-blocking WebGPU `timestamp-query` render-pass duration. | Three.js resolves `TimestampQuery.RENDER`; Babylon.js computes `max(0, gpuFrameTime - gpuComputeMs)` via `EngineInstrumentation`. Reports `NaN` / `"N/A"` if unsupported. |
| **`P50` / `P95` / `P99`** | Nearest-rank percentiles over sorted `frameIntervalMs` and `cpuFrameMs` samples. | Exposes tail latency, GC pauses, and shader stutter. |
| **`1% Low` (ms & FPS)** | Arithmetic mean of the worst 1% of frame intervals (`onePercentLowMs`), and `1000 / onePercentLowMs` (`onePercentLowFps`). | Sensitive indicator of worst-case frame drops. |
| **`ttffMs` (TTFF)** | Elapsed time from `performance.mark('ltb:load-start')` to the `requestAnimationFrame` callback immediately following the first post-load `render()`. | Captures time to first *presented* frame, including shader precompilation. |
| **`estimatedGpuBytes`** | Exact sum computed by `@ltb/core`: unique vertex + index buffer bytes plus `64 × instanceCount` transform bytes. | Deterministic lower bound; browser APIs do not expose true physical VRAM. |
| **JS Heap & Memory** | `performance.memory.usedJSHeapSize` sampled after load and after measure; plus `performance.measureUserAgentSpecificMemory()` when `crossOriginIsolated === true`. | Chromium-only; excludes GPU driver allocations. |

---

## 5. Statistical & Browser Protocol

For official comparative runs (and automated Playwright matrices):
- **Fresh Context per Run:** Open a clean browser page/context for each engine/strategy combination.
- **Randomized Order:** Randomize engine execution order across multi-run batches to avoid thermal throttling bias.
- **Replication:** Execute `N` independent runs per configuration and report median + confidence interval.
- **Required Chromium Flags (Official Telemetry):**
  - `--disable-gpu-vsync --disable-frame-rate-limit` (uncaps rAF from monitor refresh rate)
  - `--js-flags=--expose-gc` (allows explicit GC before memory baseline snapshots)
  - `--enable-precise-memory-info` (unlocks byte-granular `performance.memory`)
  - `--enable-unsafe-webgpu` (where required by headless/Linux environments)
- **Hardware Verification:** Headless Chromium may silently fall back to **SwiftShader** (CPU rasterizer). Always inspect `environment.gpuAdapterInfo` in the exported JSON report to confirm the physical GPU adapter.
- **Cross-Origin Isolation:** `apps/web` serves `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` on both `dev` and `preview` servers.

---

## 6. Known Asymmetries (v0.2)

Documented differences between engines in this release:
1. **Bundle Size (Babylon Barrel Import):** `@ltb/adapter-babylon` imports from `@babylonjs/core` directly rather than deep tree-shaken subpaths (see [DECISIONS.md](./DECISIONS.md#adr-012-babylonjs-barrel-import-babylonjscore-in-v01)). Verified Vite 8 production chunk sizes (`pnpm build`):
   - **Shared entry (`@ltb/core` + `@ltb/ui` + `@ltb/web`):** `48.34 kB` (`16.53 kB` gzip)
   - **Three.js adapter chunk (`@ltb/adapter-three`, `three@0.187.0` + `MeshoptDecoder` + `KTX2Loader` + `ThreeFloodPass`):** `983.75 kB` (`275.72 kB` gzip)
   - **Babylon.js adapter core chunk (`@ltb/adapter-babylon`, `@babylonjs/core@9.38.1` + `BabylonFloodPass`):** `7,552.24 kB` (`1,687.74 kB` gzip), plus lazily split shader/loader sub-chunks
2. **Babylon `snapshotRendering`:** Exposed as an opt-in WebGPU flag (`engineOptions.snapshotRendering`) to measure Babylon's native WebGPU render-bundle snapshot optimization; Three.js has no direct 1:1 equivalent in this configuration.
3. **Shader Compilation & Tone Mapping:** Three.js uses `WebGPURenderer` TSL node materials with `SRGBColorSpace` and `ACESFilmicToneMapping`; Babylon.js uses `PBRMetallicRoughnessMaterial` with its standard pipeline.
4. **GLTF Parsing:** Three.js `GLTFLoader.parseAsync` vs. Babylon.js `LoadAssetContainerAsync` (extracting geometry via `VertexData.ExtractFromMesh` and disposing the container/materials immediately).
5. **Local WASM Compilers & Decoders:** Babylon's `glslang`, `twgsl`, `meshopt_decoder.js`, `babylon.ktx2Decoder.js`, and KTX2 WASMs (`/vendor/babylon/`), plus Three's `basis_transcoder` (`/vendor/three/basis/`), are all vendored locally so neither engine makes external CDN requests.
6. **Forced-Instance Triangle Counter (Babylon `flood-stress`):** Babylon's `Mesh.forcedInstanceCount` issues the instanced WebGPU draw call (`drawCalls` increments cleanly), while `scene.getActiveIndices()` only counts `thinInstanceCount`; `@ltb/core` `scene.triangles` remains the authoritative triangle ground truth.

---

## 7. Dataset-v1 Compression & Leak Test Protocol (v0.1)

- **Dual Asset & Texture Pipeline (`dataset-v1`, CC0-1.0):**
  - **Geometry GLBs (6 assets):** Procedural `rack-a..d` + `pallet` (`generated:@ltb/core`) and Poly Haven `wooden_crate_02` (`cargo`, 5,176 triangles normalized to pallet footprint).
    - `raw`: `229,304 B` total across all 6 GLBs (`Float32` positions/normals/UVs, `Uint16` indices).
    - `compressed`: `82,140 B` total (`KHR_mesh_quantization` + `EXT_meshopt_compression`, `level: 'medium'`) — **64.2% geometry payload reduction**.
  - **PBR Textures (`512×512`, 6 maps: `cargo-albedo/normal`, `floor-albedo/normal`, `rack-albedo/normal`):**
    - `raw` (PNG): `2,725,993 B` total (~`1.33 MiB` estimated GPU footprint per texture with mipmaps at 4 B/px).
    - `compressed` (UASTC + Zstd KTX2, 10 mip levels): `1,776,037 B` total (**34.8% disk/transfer reduction**, **4× GPU VRAM footprint reduction** to ~`0.33 MiB` per texture via hardware BC7/ASTC transcoding).
- **10× Mount/Dispose Leak Test:**
  - Executes 10 consecutive `init() -> loadScene() -> 3 frames -> dispose()` cycles.
  - Invokes `gc()` (`--js-flags=--expose-gc`) followed by 2 `rAF` ticks before sampling `jsHeapAfterDisposeBytes`.
  - Regression analysis skips Cycle 1 (cold JIT/pipeline allocations) and flags `warn` if OLS `heapSlopeBytesPerCycle > 512 KiB` or total post-baseline delta exceeds `5 MiB`; reports `inconclusive` when `performance.memory` is unavailable.
