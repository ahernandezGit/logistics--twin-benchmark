# Contexto de Projeto: Benchmark Aberto de Gêmeos Digitais 3D na Web (Three.js vs. Babylon.js)

Atue como um **Engenheiro Principal de Computação Gráfica Web (WebGPU/WebGL)** e **Arquiteto de Software Sênior**. Utilize este documento como fonte única de verdade (*Single Source of Truth*) para todas as decisões de arquitetura, implementação, otimização e documentação deste repositório.

---

## 1. Motivação Estratégica (Contexto do *Job Position*)

Este projeto nasce como uma prova de conceito (PoC) de nível de produção e portfólio técnico aberto, desenhada para demonstrar domínio arquitetural em processos seletivos e consultorias focadas em **portar aplicações 3D industriais pesadas (como ecossistemas proprietários ou Unity) para tecnologias web open-source (Three.js, Babylon.js, WebGL2 e WebGPU)**.

### Premissas de Posicionamento Técnico
* **Engenharia orientada a *trade-offs*:** O objetivo não é declarar um "vencedor" absoluto entre motores, mas produzir dados empíricos, reproduzíveis e auditáveis sobre limites de RAM do navegador, uso de VRAM, ergonomia de API e latência de integração.
* **Independência de Propriedade Intelectual (IP Clean):** O domínio escolhido (**Centro Logístico**) é propositalmente neutro e desvinculado de nichos corporativos restritos (como óleo e gás, embarcações marítimas ou CAD proprietário de nuvem de pontos), garantindo 100% de segurança jurídica para publicação open-source.
* **Autoridade Executiva e Técnica:** A demo precisa ser imediatamente compreensível e visualmente impactante para gestores/stakeholders, ao mesmo tempo em que sustenta escrutínio rigoroso de engenheiros gráficos da comunidade.

---

## 2. Objetivo e Público-Alvo

### Objetivo
Construir um **framework de benchmark determinístico, extensível e de alta credibilidade** que compare **Three.js** e **Babylon.js** em um cenário realista de **Gêmeo Digital Industrial**, avaliando quatro eixos críticos:
1. **Memória e Ciclo de Vida:** Consumo de JS Heap, alocação de buffers/texturas na GPU, impacto de compressão e prevenção de *memory leaks* em ciclos repetidos de montagem e destruição (`.dispose()`).
2. **Representação Geométrica:** Malhas estáticas instanciadas em massa vs. geometria paramétrica/procedural gerada em tempo real vs. renderização híbrida com *Gaussian Splatting*.
3. **Performance de Integração e Computação na GPU:** Latência de sincronização entre objetos dinâmicos do grafo de cena e simulação física/partículas executada via **WebGPU Compute Shaders** (TSL vs. WGSL).
4. **Estabilidade de Renderização:** Comportamento sob carga contínua (latência de GPU por estágio e percentis de *frame time*).

### Público-Alvo
* **Stakeholders e Gerentes de Engenharia:** Buscam evidências concretas para decidir a stack web de um Gêmeo Digital e mitigar riscos de performance no navegador.
* **Arquitetos e Engenheiros 3D Web:** Buscam referências reais de otimização, padrões de uso de WebGPU/TSL/WGSL e telemetria avançada além do "FPS médio".
* **Comunidades Open-Source (Three.js, Babylon.js, WebGPU):** Potenciais contribuidores que poderão auditar, otimizar adaptadores via Pull Request e expandir a matriz de hardware.

---

## 3. O Cenário de Referência: Gêmeo Digital de Centro Logístico

A cena unifica todos os testes em um ambiente coerente e facilmente reconhecível: um **galpão logístico em operação**.

### Paradigmas de Representação Avaliados
1. **Malhas Estáticas em Massa (Assets Curados):** Paletes, caixas, empilhadeiras, contêineres e cargas selecionados offline a partir dos catálogos **Objaverse-XL** (escala extrema) e **ObjaversePlusPlus** (curadoria, densidade poligonal controlada e materiais PBR).
2. **Geometria Paramétrica / Procedural:** Corredores inteiros de porta-paletes (*racks* metálicos, vigas, prateleiras e esteiras) gerados dinamicamente via parâmetros (altura, largura, níveis, vãos), comparando o custo de geração em tempo real + baixa pegada de memória contra o carregamento das mesmas estruturas como malhas estáticas.
3. **Renderização Híbrida (*3D Gaussian Splatting* / *2DGS* / *Gaussian Triangles*):** Casca do galpão logístico (paredes, piso, entorno capturado) representada em *splats*, coexistindo no mesmo *depth buffer* com malhas dinâmicas (empilhadeiras) e partículas da simulação. Permite comparar *alpha blending/depth sorting* (radix sort em GPU) e qualidade de superfícies planas/normais para colisão (3DGS vs. 2DGS/Gaussian Triangles).

### Modos e Fases de Execução da Cena
* **Modo 0 — Baseline (Estático):** Galpão carregado, câmera fixa. Mede memória base, *Time to First Frame* (TTFF) e *draw calls*.
* **Modo 1 — Operação Normal (Cinemática & Grafo de Cena):** Câmera em rotação orbital suave ao redor do centroide global do galpão enquanto dezenas/centenas de empilhadeiras e AGVs percorrem rotas determinísticas nos corredores. Mede custo de atualização de matrizes (`Matrix4`), *instancing* e *frustum culling* dinâmico.
* **Modo 2 — Estresse Crítico (Inundação via WebGPU Compute Shaders):** Dispara uma simulação de inundação com milhões de partículas escoando pelos corredores e colidindo contra estruturas estáticas (porta-paletes) e obstáculos móveis (empilhadeiras) por meio de uma estrutura espacial na GPU (*Voxel Grid* ou *Signed Distance Field* - SDF), usando pipeline *zero-copy* entre *Compute Pass* e *Render Pass*.

---

## 4. Diretrizes de Engenharia (Recomendações da Revisão Sênior)

Todas as implementações devem obedecer rigorosamente às seguintes salvaguardas técnicas:

### A. Determinismo Absoluto nos Dados (Curadoria Offline)
* **Proibido** consultar APIs externas (ex.: Objaverse) em tempo de execução durante o benchmark (evita variação de rede, *rate-limits* e quebra de reprodutibilidade).
* **Estratégia `dataset-v1` (v0.1) vs. `dataset-v2`:** Na **v0.1**, utilizar ativos **CC0-1.0** curados (Kenney, Quaternius, Poly Haven) somados a GLBs pré-gerados (*baked*) diretamente a partir dos geradores procedurais do núcleo (`@ltb/core`), garantindo um manifesto imutável e versionado (`dataset-v1.json`) com UIDs fixos e hashes SHA-256. A curadoria offline em massa dos catálogos **Objaverse-XL / ObjaversePlusPlus** (com filtros por contagem de polígonos, PBR e verificação rigorosa de licenças CC0/CC-BY) passa a compor o **`dataset-v2`**.
* **Pipeline Duplo de Compressão:** Incluir o mesmo conjunto de assets em **GLB cru** e em **GLB otimizado (Meshopt/Draco + texturas KTX2/Basis Universal)** para medir tempo de decodificação em Web Workers e pico de RAM no upload para a GPU.

### B. Telemetria de Nível de Produção (Sem Armadilhas de Browser)
* **Execução exclusivamente em build de produção:** Os benchmarks devem rodar sempre sobre `vite build` + `vite preview`, nunca sobre o servidor de desenvolvimento (`vite dev`).
* **Um único motor por página:** Cada execução carrega apenas o adaptador selecionado via `import()` dinâmico em uma página/contexto limpo, evitando contaminação cruzada de heap, caches de shaders e estado de GPU.
* **Nunca depender apenas de FPS médio.** Coletar e reportar:
  * **Memória de GPU honesta (`estimatedGpuBytes`):** Como navegadores não expõem VRAM física ou alocada de forma confiável, o núcleo (`@ltb/core`) calcula `estimatedGpuBytes` a partir da `SceneDescription` (buffers de vértices/índices únicos + `64 * count` bytes de matrizes de instância) como limite inferior determinístico (*lower bound*), complementado pelos contadores internos de geometrias/texturas de cada motor como verificação cruzada.
  * **Tempo de CPU por frame (`cpuFrameMs`) além do intervalo de `rAF`:** O VSync pode travar o intervalo de `requestAnimationFrame` em 60/120 Hz. Medir explicitamente `cpuFrameMs` (tempo JS de `sync` + `render`) ao lado do intervalo entre frames.
  * **Tempo real de GPU por estágio (`timestamp-query`):** Uso opcional de WebGPU `GPUQuerySet` separando *Compute Pass* (inundação), *Sort Pass* (splats) e *Render Pass*. Quando o recurso não estiver disponível no adaptador, reportar explicitamente `NaN` / `"N/A"` — **nunca** valores estimados.
  * **Estabilidade de Frame:** *Frame Time* $P_{50}$, $P_{95}$, $P_{99}$ e *1% Low* (média do pior 1% dos intervalos de frame, em ms e FPS, expondo *shader stutter* e pausas de Garbage Collection).
  * **Time to First Frame (TTFF):** Medido de `performance.mark('ltb:load-start')` até o callback `requestAnimationFrame` imediatamente após o primeiro `render()` pós-carga (momento de apresentação, com pré-compilação de shaders já concluída).
  * **Teste de Memory Leak (`.dispose()`):** Rotina automatizada que monta e destrói o galpão 10 vezes consecutivas, registrando contadores internos de geometrias/texturas e memória JS (`performance.memory` / `performance.measureUserAgentSpecificMemory()` com headers HTTP `COOP`/`COEP` configurados). Nota: `measureUserAgentSpecificMemory()` é exclusiva do Chromium, assíncrona e **exclui** memória de GPU.
* **Protocolo Estatístico e Flags de Execução:**
  * Protocolo oficial: fase de *warm-up*, `N` execuções independentes, contexto/página limpa por execução, ordem aleatória dos motores e publicação de mediana com intervalo de confiança.
  * Execuções oficiais no Chromium exigem `--disable-gpu-vsync --disable-frame-rate-limit`, `--js-flags=--expose-gc` e `--enable-precise-memory-info`.
  * **Atenção a Headless / SwiftShader:** Chromium headless pode fazer fallback silencioso para **SwiftShader** (renderização por software). Registrar sempre os metadados reais de `navigator.gpu.requestAdapter().info` no relatório.
* **Exportação Padronizada:** Gerar relatórios em **JSON/CSV** contendo metadados de hardware, navegador, SO e séries temporais completas, compatível com execução automatizada via **Playwright**.

### C. Neutralidade e Otimização Idiomática (Zero Viés)
* Cada motor deve usar suas melhores práticas oficiais (ex.: `matrixAutoUpdate = false` e `InstancedMesh`/`BatchedMesh` no Three.js; `freezeWorldMatrix()`, `ThinInstance`, `useRightHandedSystem = true` e `WebGPUEngine` no Babylon.js).
* Documentar explicitamente assimetrias arquiteturais:
  * **v0.2 (Compute Shaders):** Além de comparar **TSL** (*Three.js Shading Language*) versus **WGSL** explícito no Babylon.js, executar também o **mesmo kernel WGSL** em ambos os motores (`wgslFn` no Three.js vs. `ComputeShader` no Babylon.js) para isolar o overhead do motor do overhead da linguagem de shader.
  * **v0.3 (Gaussian Splatting):** No Three.js, considerar **Spark (`sparkjs`)** ou implementação WebGPU customizada, pois `@mkkellogg/gaussian-splats-3d` é exclusivo de WebGL; no Babylon.js, utilizar `GaussianSplattingMesh` nativo. *Risco mapeado:* é necessário obter ou capturar uma casca de galpão logístico em 3DGS com licença aberta para a v0.3.

### D. Foco em Extensibilidade para a Comunidade
* O código do núcleo (orquestrador, rotas das empilhadeiras, telemetria, UI e exportação) não deve conter nenhuma importação direta de `three` ou `@babylonjs/core`.
* Facilitar que especialistas de cada comunidade abram Pull Requests otimizando seus adaptadores ou adicionando novos motores (ex.: PlayCanvas, WebGPU puro, R3F).

---

## 5. Arquitetura Proposta

### Padrão Central: Contrato `EngineAdapter` e `SceneDescription`

O núcleo (`@ltb/core`) é dono da `SceneDescription` (malhas procedurais ou bytes GLB, descritores de material, `InstanceBatch` em `Float32Array` SoA, câmera e iluminação) e da simulação determinística. Cada adaptador apenas sincroniza o estado e renderiza, preenchendo um struct pré-alocado de telemetria sem alocações no *hot-loop*. Para medições justas de memória, apenas um motor é carregado por página via `import()` dinâmico.

```typescript
export type Backend = 'webgpu' | 'webgl2';
export type SceneMode = 'baseline' | 'operation' | 'flood-stress'; // v0.1 implements 'baseline' only
export type GeometryStrategy = 'static-mesh' | 'parametric' | 'hybrid-splat'; // v0.1: first two
export type Compression = 'raw' | 'compressed'; // v0.1: 'raw' only

export interface BenchmarkConfig {
  engine: string;
  backend: Backend;
  geometryStrategy: GeometryStrategy;
  compression: Compression;
  rackCount: number;
  forkliftCount: number;
  particleCount: number;
  seed: number;
  width: number;
  height: number;
  warmupSeconds: number;
  measureSeconds: number;
  liveUi: boolean;
  engineOptions: Record<string, boolean>;
}

export interface AdapterCapabilities {
  backend: Backend;
  timestampQuery: boolean;
  compute: boolean;
  splats: boolean;
}

export interface AdapterInitOptions {
  backend: Backend;
  width: number;
  height: number;
  engineOptions: Record<string, boolean>;
}

export interface LoadMetrics {
  parseMs: number;
  uploadMs: number;
  compileMs: number;
}

export interface FrameTelemetry {
  gpuComputeMs: number;
  gpuSortMs: number;
  gpuRenderMs: number;
  drawCalls: number;
  triangles: number;
  activeGeometries: number;
  activeTextures: number;
} // NaN = unavailable

export interface SimulationState {
  frame: number;
  timeS: number;
}

export interface EngineAdapter {
  readonly id: string;
  readonly name: string;
  readonly version: string;

  init(canvas: HTMLCanvasElement, opts: AdapterInitOptions): Promise<AdapterCapabilities>;
  loadScene(scene: SceneDescription): Promise<LoadMetrics>;
  setMode(mode: SceneMode): void;
  sync(state: SimulationState): void;
  render(): void;
  readTelemetry(out: FrameTelemetry): void; // fill preallocated object, never allocate
  dispose(): Promise<void>;
}

export type AdapterFactory = () => EngineAdapter;
export function createFrameTelemetry(): FrameTelemetry; // all NaN
```

### Estrutura de Monorepo Sugerida

```text
logistics-twin-benchmark/
├── data-pipeline/                 # Scripts offline (Python/Node) para curadoria Objaverse-XL / PlusPlus
│   ├── filter_objaverse.py        # Filtros por polígonos, PBR e licença
│   ├── compress_assets.sh         # Pipeline gltf-transform (Meshopt/Draco + KTX2)
│   └── manifests/dataset-v1.json  # Manifesto congelado e versionado
├── packages/
│   ├── core/                      # Engine-agnostic: PRNG determinístico, layout do galpão, rotas AGV, telemetria
│   ├── adapter-three/             # Implementação Three.js (WebGPURenderer, TSL, InstancedMesh/BatchedMesh)
│   ├── adapter-babylon/           # Implementação Babylon.js (WebGPUEngine, WGSL ComputeShader, ThinInstance, 3DGS)
│   └── ui/                        # Painel de controle, gráficos de P95/P99 em tempo real, exportador JSON/CSV
├── apps/
│   └── web/                       # Aplicação Vite + headers COOP/COEP para medição precisa de memória
├── e2e/
│   └── benchmark.runner.spec.ts   # Runner Playwright para coleta automatizada e matriz de hardware
└── docs/
    ├── METHODOLOGY.md             # Protocolo estatístico, warm-up e regras de justiça entre motores
    └── POSTMORTEMS/               # Análises honestas de trade-offs por release

```

---

## 6. Roadmap Incremental (Controle de Escopo)

Não implementar todas as fases simultaneamente. Avançar por milestones fechados e auditáveis:

1. **Release v0.1 — Escala, Memória & Ciclo de Vida:**
* Setup do monorepo + headers COOP/COEP + contrato `EngineAdapter`.
* Manifesto `dataset-v1.json` (GLB cru vs. Meshopt/KTX2).
* Galpão logístico comparando **Malhas Estáticas Instanciadas vs. Porta-Paletes Paramétricos**.
* Telemetria base (TTFF, $P_{95}/P_{99}$, exportação JSON) + teste automatizado de *Memory Leak* no `.dispose()`.


2. **Release v0.2 — Dinâmica & WebGPU Compute Shaders:**
* Câmera orbital no centroide + sistema determinístico de empilhadeiras/AGVs nos corredores.
* Simulação de inundação em partículas com colisão via *Voxel Grid*/SDF na GPU (**TSL** no Three.js vs. **WGSL** no Babylon.js).
* Coleta de *GPU Timestamp Queries* separando tempo de *Compute* e *Render*.


3. **Release v0.3 — Renderização Híbrida (*Gaussian Splatting*):**
* Integração da casca do galpão em 3DGS (e experimento comparativo com 2DGS / *Gaussian Triangles*) compartilhando o *depth buffer* com malhas dinâmicas e partículas.
* Medição dedicada de *Sort Pass* na GPU e qualidade de oclusão.
* Runner Playwright + publicação da matriz aberta de hardware.



---

## 7. Instruções de Trabalho para a LLM

Ao responder solicitações neste projeto:

1. **Respeite o milestone atual:** Priorize código limpo, tipado (TypeScript estrito) e testável para a versão em desenvolvimento, sem introduzir complexidade de fases futuras antes da hora.
2. **Garanta paridade justa:** Sempre que escrever uma otimização em um adaptador (Three.js ou Babylon.js), proponha a contrapartida idiomática equivalente no outro adaptador.
3. **Preserve o determinismo:** Qualquer geração procedural, posicionamento de paletes ou movimento de empilhadeiras deve derivar de um PRNG com *seed* fixa no pacote `core`.
4. **Explicite *trade-offs*:** Ao sugerir soluções (ex.: estrutura de SDF, estratégia de *batching*, gerenciamento de *Storage Buffers*), justifique o impacto em RAM, VRAM, *draw calls* e compatibilidade de browser.
5. **Evite abstrações desnecessárias no hot-loop:** Dentro de `stepSimulation()` e `render()`, evite alocações de objetos temporários por frame para não contaminar a telemetria com pausas de Garbage Collection.

