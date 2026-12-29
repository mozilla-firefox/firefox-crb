/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// @ts-nocheck - TODO - Remove this to type check this file.

/**
 * This module handles the generation of embeddings using a dedicated
 * machine learning (ML) engine.
 * reference -> https://source.firefox.dev/docs/toolkit/components/ml/
 *
 * An embedding is a n-dimensional numerical representation of text
 * (e.g., mdn documentation). The embedding generation involves converting
 * text data such as title to meaningful vectors. These vectors could be
 * compared using multi-dimensional distance measures such as cosine distance.
 * Each vector is made up of values representing the relationship with
 * features defined by the model.
 *
 * Production callers MUST go through the `embeddingsGeneratorFactory`
 * singleton (`forPlaces` / `forGeneral`) so the policy for picking an
 * embedding family stays in one place and stays stable for the lifetime of
 * the process. `EmbeddingsGenerator.forTest` is provided for tests and dev
 * tooling.
 *
 * Note: The "engine" referenced in this module is specifically an ML engine
 * used for feature extraction and embedding generation.
 */
import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = {};

XPCOMUtils.defineLazyServiceGetter(
  lazy,
  "mlUtils",
  "@mozilla.org/ml-utils;1",
  Ci.nsIMLUtils
);

ChromeUtils.defineESModuleGetters(lazy, {
  createEngine: "chrome://global/content/ml/EngineProcess.sys.mjs",
  EngineProcess: "chrome://global/content/ml/EngineProcess.sys.mjs",
  Region: "resource://gre/modules/Region.sys.mjs",
  RegionLocaleMap: "moz-src:///toolkit/modules/RegionLocaleMap.sys.mjs",
});

ChromeUtils.defineLazyGetter(lazy, "console", () => {
  return console.createInstance({
    maxLogLevelPref: "browser.ml.logLevel",
    logModule: "GeckoMLEmbeddingsGenerator",
  });
});

// We set a limit for semantic search to see if device has at least 7 GiB
// Note: 8GB is ~7.48 GiB. So threshold has been set as 7 GiB (i.e 7.518 GB)
const REQUIRED_MEMORY_BYTES = 7 * 1024 * 1024 * 1024;
const REQUIRED_CPU_CORES = 2;

// Pref holding a JSON list overriding ENGINE_METADATA_BY_REGION.
const PREF_PREFERRED_EMBEDDING_ENGINES =
  "browser.ml.embedGen.preferredEmbeddingEngines";

// Default embedding-dimension envelope for engines that do not pin a list of
// supportedDimensions: multiple of 8, in [128, 2048].
const EMBEDDING_DIM_MIN = 128;
const EMBEDDING_DIM_MAX = 2048;
const EMBEDDING_DIM_GRANULARITY = 8;

function isValidOnnxEmbeddingDim(dim) {
  return (
    Number.isInteger(dim) &&
    dim >= EMBEDDING_DIM_MIN &&
    dim <= EMBEDDING_DIM_MAX &&
    dim % EMBEDDING_DIM_GRANULARITY === 0
  );
}

const staticEmbeddingsOptions = Object.freeze({
  // See https://huggingface.co/Mozilla/static-embeddings/blob/main/models/minishlab/potion-retrieval-32M/README.md
  subfolder: "models/minishlab/potion-retrieval-32M",
  // Available: fp32, fp16, fp8_e5m2, fp8_e4m3
  dtype: "fp16",
  // Use zstd compression.
  compression: true,
});

/**
 * Kinds of text a caller embeds, selecting the model's input prefix.
 */
export const EMBEDDING_TEXT_TYPE = Object.freeze({
  QUERY: "query",
  PAGE_TITLE: "pageTitle",
  BODY: "body",
});

const PREFIX_KEY_BY_TEXT_TYPE = Object.freeze({
  [EMBEDDING_TEXT_TYPE.QUERY]: "queryPrefix",
  [EMBEDDING_TEXT_TYPE.PAGE_TITLE]: "pageTitlePrefix",
  [EMBEDDING_TEXT_TYPE.BODY]: "bodyPrefix",
});

/**
 * @typedef {object} EmbedOptions
 * @property {string} purpose
 *   The purpose of the run, e.g. memories:embed-query. Required.
 * @property {string} [textType]
 *   One of EMBEDDING_TEXT_TYPE.*, prepends the model's matching prefix. Texts
 *   are embedded as is when unset.
 */

/**
 * @typedef {object} EngineMetadata
 * @property {string} featureId
 *   ML feature id, see FEATURES in EngineProcess.sys.mjs.
 * @property {[string, string[]][]} supportedRegions
 *   RegionLocaleMap entries this engine is used for.
 * @property {string[]} [backendsSupported]
 *   Backends usable for general callers, in order of preference.
 * @property {string[]} [backendsSupportedPlaces]
 *   Backends usable for Places semantic history, in order of preference.
 * @property {number} [embeddingDimension]
 *   Required for contextual backends. Static backends fall back to their
 *   preferred dimension when unset or unsupported.
 * @property {string} [modelId]
 *   Override the model Remote Settings picks for the feature.
 * @property {string} [queryPrefix]
 * @property {string} [pageTitlePrefix]
 * @property {string} [bodyPrefix]
 *   Text that embed() and embedMany() prepend to each kind of input, selected
 *   with textType.
 * @property {number} [relativeCloseDistance]
 */

/**
 * Ordered list of engines; the first one matching the home region and app
 * locale, and having an available backend, wins.
 *
 * @type {EngineMetadata[]}
 */
const ENGINE_METADATA_BY_REGION = Object.freeze([
  {
    featureId: "moz-embeddings-de-en",
    supportedRegions: [
      ["DE", ["en-*", "de-*"]],
      ["AT", ["en-*", "de-*"]],
      ["*", ["de-*"]],
    ],
    backendsSupported: ["best-onnx"],
    backendsSupportedPlaces: ["onnx-native"],
    embeddingDimension: 256,
    queryPrefix: "query: ",
    pageTitlePrefix: "query: ",
    bodyPrefix: "",
    relativeCloseDistance: 1.0,
  },
  {
    featureId: "simple-text-embedder",
    supportedRegions: [["*", ["*"]]],
    backendsSupported: ["best-onnx"],
    backendsSupportedPlaces: ["onnx-native"],
    embeddingDimension: 384,
    relativeCloseDistance: 1.0,
  },
]);

/**
 * Forces static embeddings for every caller. Tests can set
 * `browser.ml.embedGen.preferredEmbeddingEngines` to its JSON serialization,
 * or pass it as `config` to {@link EmbeddingsGenerator.forTest}.
 *
 * @type {EngineMetadata[]}
 */
export const EXAMPLE_STATIC_EMBEDDING_FORCE = Object.freeze([
  {
    featureId: "simple-text-embedder",
    supportedRegions: [["*", ["*"]]],
    backendsSupported: ["static-embeddings"],
    backendsSupportedPlaces: ["static-embeddings"],
    relativeCloseDistance: 1.0,
  },
]);

/**
 * @param {string} json
 * @returns {EngineMetadata[]}
 */
function parseEngineMetadata(json) {
  if (!json) {
    return ENGINE_METADATA_BY_REGION;
  }
  try {
    const parsed = JSON.parse(json);
    if (Array.isArray(parsed)) {
      return parsed;
    }
  } catch (ex) {}
  lazy.console.error(`Invalid ${PREF_PREFERRED_EMBEDDING_ENGINES}: ${json}`);
  return ENGINE_METADATA_BY_REGION;
}

XPCOMUtils.defineLazyPreferenceGetter(
  lazy,
  "preferredEmbeddingEngines",
  PREF_PREFERRED_EMBEDDING_ENGINES,
  "",
  null,
  parseEngineMetadata
);

// Registry of engine configurations keyed by backend. resolveEngineOptions()
// clones the entry and fills in the feature, model and dimension.
const ENGINE_OPTIONS = new Map([
  [
    "best-onnx",
    {
      taskName: "feature-extraction",
      featureId: "simple-text-embedder",
      numThreads: 2,
      backend: "best-onnx",
    },
  ],
  [
    "onnx-native",
    {
      taskName: "feature-extraction",
      featureId: "simple-text-embedder",
      numThreads: 2,
      backend: "onnx-native",
    },
  ],
  [
    "static-embeddings",
    {
      featureId: "simple-text-embedder",
      engineId: "simple-text-embedder-static-engine",
      modelId: "mozilla/static-embeddings",
      modelRevision: "v1.0.0",
      taskName: "static-embeddings",
      modelHub: "mozilla",
      backend: "static-embeddings",
      supportedDimensions: [32, 64, 128, 256, 512],
      preferredDimension: 512,
    },
  ],
]);

/**
 * Picks the first engine matching the region and locale that has an
 * available backend for the caller.
 *
 * @param {object} params
 * @param {boolean} params.isPlaces
 * @param {?string} params.region
 * @param {string} params.locale
 * @param {EngineMetadata[]} params.config
 * @returns {?(EngineMetadata & {backend: string})}
 */
function pickEngineMetadata({ isPlaces, region, locale, config }) {
  for (const metadata of config) {
    try {
      if (
        !new lazy.RegionLocaleMap(metadata.supportedRegions).matches(
          region,
          locale
        )
      ) {
        continue;
      }
    } catch (ex) {
      lazy.console.error("Invalid embedding engine metadata", metadata, ex);
      continue;
    }
    const backends = isPlaces
      ? metadata.backendsSupportedPlaces
      : metadata.backendsSupported;
    const backend = backends?.find(b => ENGINE_OPTIONS.has(b));
    if (!backend) {
      continue;
    }
    if (
      backend !== "static-embeddings" &&
      !isValidOnnxEmbeddingDim(metadata.embeddingDimension)
    ) {
      lazy.console.error(
        `Unsupported embedding size ${metadata.embeddingDimension} for ${metadata.featureId}`
      );
      continue;
    }
    return { ...metadata, backend };
  }
  return null;
}

/**
 * Resolves engine options for the current home region and app locale.
 *
 * @param {object} params
 * @param {boolean} params.isPlaces
 * @param {EngineMetadata[]} [params.config]
 *   Defaults to the `browser.ml.embedGen.preferredEmbeddingEngines` pref,
 *   itself defaulting to ENGINE_METADATA_BY_REGION.
 * @param {?string} [params.region]
 * @param {string} [params.locale]
 * @returns {?{options: object, metadata: EngineMetadata}}
 *   null when no engine is available.
 */
function resolveEngineOptions({
  isPlaces,
  config = lazy.preferredEmbeddingEngines,
  region = lazy.Region.home,
  locale = Services.locale.appLocale,
}) {
  const metadata = pickEngineMetadata({ isPlaces, region, locale, config });
  if (!metadata) {
    lazy.console.info(
      `No embedding engine available (places: ${isPlaces}, region: ${region}, locale: ${locale})`
    );
    return null;
  }
  const options = { ...ENGINE_OPTIONS.get(metadata.backend) };

  if (metadata.backend === "static-embeddings") {
    const dim = options.supportedDimensions.includes(
      metadata.embeddingDimension
    )
      ? metadata.embeddingDimension
      : options.preferredDimension;
    options.embeddingDimension = dim;
    options.staticEmbeddingsOptions = {
      ...staticEmbeddingsOptions,
      dimensions: dim,
    };
    return { options, metadata };
  }

  options.featureId = metadata.featureId;
  options.embeddingDimension = metadata.embeddingDimension;
  if (metadata.modelId) {
    options.modelId = metadata.modelId;
  }
  return { options, metadata };
}

function createGenerator(resolved) {
  return resolved
    ? new EmbeddingsGenerator(resolved.options, resolved.metadata)
    : null;
}

/**
 * Builds {@link EmbeddingsGenerator} instances for production callers.
 *
 * Use the `embeddingsGeneratorFactory` singleton.
 */
export class EmbeddingsGeneratorFactory {
  /**
   * Places semantic history. Only engines with a backend listed in
   * `backendsSupportedPlaces` are considered.
   *
   * @returns {?EmbeddingsGenerator}
   *   null when no engine is available for the region, locale and platform.
   */
  forPlaces() {
    return createGenerator(resolveEngineOptions({ isPlaces: true }));
  }

  /**
   * Smart Window memories, navigation, and other general callers. Falls back
   * to the built-in engines if the configured ones have none available, so
   * this always returns a generator.
   *
   * @returns {EmbeddingsGenerator}
   */
  forGeneral() {
    return createGenerator(
      resolveEngineOptions({ isPlaces: false }) ??
        resolveEngineOptions({
          isPlaces: false,
          config: ENGINE_METADATA_BY_REGION,
        })
    );
  }
}

export const embeddingsGeneratorFactory = new EmbeddingsGeneratorFactory();

export class EmbeddingsGenerator {
  #engine = undefined;
  #promiseEngine;
  #embeddingSize;
  #metadata;
  options;

  /**
   * Internal — use {@link EmbeddingsGeneratorFactory} via the
   * `embeddingsGeneratorFactory` singleton, or
   * {@link EmbeddingsGenerator.forTest}.
   *
   * @param {object} resolvedOptions Engine options from `resolveEngineOptions`.
   * @param {EngineMetadata} [metadata] Engine metadata from `resolveEngineOptions`.
   */
  constructor(resolvedOptions, metadata = {}) {
    this.options = resolvedOptions;
    this.#embeddingSize = resolvedOptions.embeddingDimension;
    this.#metadata = metadata;
  }

  /**
   * Tests and dev tooling only. Production callers MUST use the
   * `embeddingsGeneratorFactory` singleton so policy stays in one place.
   *
   * @param {object} [opts]
   * @param {EngineMetadata[]} [opts.config]
   *   Defaults to the `browser.ml.embedGen.preferredEmbeddingEngines` pref.
   * @param {boolean} [opts.isPlaces]
   * @param {?string} [opts.region] Defaults to the home region.
   * @param {string} [opts.locale] Defaults to the app locale.
   * @returns {?EmbeddingsGenerator}
   */
  static forTest({ config, isPlaces = false, region, locale } = {}) {
    return createGenerator(
      resolveEngineOptions({ isPlaces, config, region, locale })
    );
  }

  get embeddingSize() {
    return this.#embeddingSize;
  }

  /**
   * Returns model metadata that affects how embeddings are stored persistently.
   * If any of these values change, embeddings should be recomputed.
   *
   * Note that we are using only feature information passed in the constructor and
   * don't rely on inference manager details. This is to keep from persistent
   * embeddings to rerun unless needed and not require the ML Engine to be created
   * (which may trigger a model download) before the dimension can be checked.
   *
   * @returns {{
   *   featureId: string,
   *   embeddingDimension: number,
   *   modelId: string | undefined
   * }}
   */
  get modelContext() {
    const { featureId, embeddingDimension, modelId } = this.options || {};
    return { featureId, embeddingDimension, modelId };
  }

  /**
   * Model specific details for callers. The prefixes are applied by
   * `embed` and `embedMany` through their `textType` option.
   *
   * @returns {{
   *   queryPrefix: string,
   *   pageTitlePrefix: string,
   *   bodyPrefix: string,
   *   relativeCloseDistance: number | undefined
   * }}
   */
  get embeddingMetadata() {
    const {
      queryPrefix = "",
      pageTitlePrefix = "",
      bodyPrefix = "",
      relativeCloseDistance,
    } = this.#metadata;
    return { queryPrefix, pageTitlePrefix, bodyPrefix, relativeCloseDistance };
  }

  /**
   * Checks if there is sufficient physical memory available.
   *
   * Compares the system's total physical memory against a defined
   * threshold (REQUIRED_MEMORY_BYTES). It retrieves the total memory
   * using the lazy.mlUtils.totalPhysicalMemory property and returns
   * a boolean indicating whether the available memory meets or exceeds
   * the threshold.
   *
   * @returns {boolean}
   *   - **true** if the total physical memory is equal to or greater
   *     than REQUIRED_MEMORY_BYTES.
   *   - **false** if the total physical memory is less than
   *     REQUIRED_MEMORY_BYTES.
   */
  isEnoughPhysicalMemoryAvailable() {
    lazy.console.debug(
      `totalPhysicalMemory = ${lazy.mlUtils.totalPhysicalMemory}`
    );
    return lazy.mlUtils.totalPhysicalMemory >= REQUIRED_MEMORY_BYTES;
  }

  /**
   * Checks if there are sufficient CPU cores available.
   *
   * Compares the system's optimal CPU concurrency against a defined
   * threshold (REQUIRED_CPU_CORES). It retrieves the number of available
   * CPU cores using the `lazy.mlUtils.getOptimalCPUConcurrency()` method
   * and returns a boolean indicating whether the available cores meet
   * or exceed the threshold.
   *
   * @returns {boolean}
   *   - **true** if the number of CPU cores is equal to or greater
   *     than REQUIRED_CPU_CORES.
   *   - **false** if the number of CPU cores is less than
   *     REQUIRED_CPU_CORES.
   */
  isEnoughCpuCoresAvailable() {
    lazy.console.debug(
      `Number of CPU cores = ${lazy.mlUtils.getOptimalCPUConcurrency()}`
    );
    return lazy.mlUtils.getOptimalCPUConcurrency() >= REQUIRED_CPU_CORES;
  }

  /**
   * Whether this machine can run the engine's backend. Only onnx-native has
   * to be checked, as it needs the native ONNX runtime; the check starts the
   * inference process the first time and is cached for the session.
   *
   * @returns {Promise<boolean>}
   */
  async canLoadRequiredEngine() {
    if (this.options.backend !== "onnx-native") {
      return true;
    }
    return lazy.EngineProcess.requestIsNativeOnnxRuntimeAvailable();
  }

  /**
   * Creates an ML engine if it does not already exist.
   *
   * @private
   * @returns {Promise<void>}
   *   Resolves when the engine is created or already exists.
   * @throws {Error}
   *   If the engine cannot be initialized.
   */
  async createEngineIfNotPresent() {
    if (!this.#engine) {
      try {
        this.#engine = await lazy.createEngine(this.options);
      } catch (ex) {
        lazy.console.error(`Unable to initialize the ML engine. Error:` + ex);
        throw new Error("Unable to initialize the ML engine.", { cause: ex });
      }
    }
  }

  /**
   * Shuts down the ML engine if it has been initialized.
   *
   * @private
   * @returns {Promise<void>}
   */
  async shutdown() {
    await this.#engine.terminate?.();
  }

  /**
   * Embeds a single text using the ML engine.
   *
   * @param {string} text
   *   The input text to be embedded.
   * @param {EmbedOptions} options
   * @returns {Promise<any>}
   *   A promise that resolves with the embedding result from the engine.
   */
  async embed(text, options) {
    this.#requirePurpose(options);
    const { textType, ...runOptions } = options;
    const prefix = this.#prefixFor(textType);
    await this.ensureEngine();
    if (typeof text !== "string" || text.trim() === "") {
      throw new Error("Invalid input: text must be a non-empty string");
    }
    const request = {
      args: [prefix + text],
      options: { pooling: "mean", normalize: true },
    };
    return this.engineRun(request, runOptions);
  }

  /**
   * Generates embeddings for multiple texts (batch of text) using the
   * ML engine.
   *
   * This asynchronous method takes an array of input texts and returns
   * an array of corresponding embedding vectors. Each vector is a
   * float array of size `#embeddingSize`, representing the mean-pooled
   * and normalized embedding of the input text.
   *
   * @param {string[]} texts
   *   The array of texts to be embedded.
   * @param {EmbedOptions} options
   * @returns {Promise<number[][]>}
   *   A promise that resolves to an array of embedding vectors,
   *   where each vector is an array of floats with length equal to
   *  `#embeddingSize`.
   */
  async embedMany(texts, options) {
    this.#requirePurpose(options);
    const { textType, ...runOptions } = options;
    const prefix = this.#prefixFor(textType);
    await this.ensureEngine();

    if (!Array.isArray(texts)) {
      throw new Error("Expected an array of texts");
    }

    if (texts.length === 0) {
      throw new Error("embedMany received an empty array of texts");
    }

    if (prefix) {
      // Leave invalid inputs untouched so the engine still rejects them.
      texts = texts.map(text =>
        typeof text === "string" && text.trim() !== "" ? prefix + text : text
      );
    }

    // call the engine once with the batch of texts.
    let batchTensors = await this.engineRun(
      {
        args: this.options.backend == "static-embeddings" ? texts : [texts],
        options: { pooling: "mean", normalize: true, max_length: 100 },
      },
      runOptions
    );

    // If the result is triple nested, extract the inner array.
    if (
      Array.isArray(batchTensors) &&
      batchTensors.length === 1 &&
      Array.isArray(batchTensors[0])
    ) {
      if (batchTensors[0].length !== this.#embeddingSize) {
        batchTensors = batchTensors[0];
      }
    }
    return batchTensors;
  }

  /**
   * Ensures the ML engine is initialized.
   *
   * @returns {Promise<object>}
   *   A promise resolving to the initialized engine.
   */
  async ensureEngine() {
    if (this.#engine?.engineStatus == "closed") {
      this.#promiseEngine = null;
      this.#engine = null;
    }
    if (this.#promiseEngine) {
      return this.#promiseEngine;
    }
    let { promise, resolve, reject } = Promise.withResolvers();
    // Suppress unhandled rejection when there are no concurrent callers awaiting this promise.
    promise.catch(() => {});
    this.#promiseEngine = promise;
    try {
      await this.createEngineIfNotPresent();
      resolve(this.#engine);
    } catch (e) {
      this.#promiseEngine = null;
      reject(e);
      throw e;
    }
    return this.#engine;
  }

  /** @param {{ purpose?: string }} [options] */
  #requirePurpose(options) {
    if (!options?.purpose) {
      throw new Error("A run of the shared embedder needs a purpose");
    }
  }

  /**
   * @param {string} [textType] One of EMBEDDING_TEXT_TYPE.*
   * @returns {string}
   */
  #prefixFor(textType) {
    if (textType === undefined) {
      return "";
    }
    const key = PREFIX_KEY_BY_TEXT_TYPE[textType];
    if (!key) {
      throw new Error(`Unknown embedding text type ${textType}`);
    }
    return this.embeddingMetadata[key];
  }

  // for easier testing purpose
  async engineRun(request, options) {
    return await this.#engine.run(request, options);
  }

  // Helper to wrap createEngine for testing purpose
  createEngine(args) {
    return lazy.createEngine(args);
  }

  // Helper for test
  setEngine(mockEngine) {
    this.#engine = mockEngine;
  }
}
