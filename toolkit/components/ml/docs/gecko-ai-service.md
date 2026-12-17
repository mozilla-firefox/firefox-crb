(gecko-ai-service)=

# GeckoAIService

`GeckoAIService` runs models on the user's machine for browser features. It lives in the parent process, runs the models on llama.cpp in the {ref}`HWInference process <hwinference-architecture>`, and takes care of everything between a feature's call and the result: downloading the model file, loading it, sharing it between callers, unloading it when nobody needs it, and recovering when the process crashes.

Each task the service can run is a method on it. Today there is one:

| Task | Method | Page |
| --- | --- | --- |
| Text embedding | `embed(texts, options)` | {doc}`gecko-ai-service-embed` |

Everything else on this page applies to every task: how models are named and kept loaded, how to check that a client can use the service, which errors to expect, and what telemetry records.

```{toctree}
:maxdepth: 1

gecko-ai-service-embed
gecko-ai-service-internals
```

## Is this what you need?

- If your feature gets embeddings from `EmbeddingsGenerator`, keep using it. It routes contextual embeddings to this service when `browser.ml.embedGen.useLlamaCpp` is on and the client can run llama.cpp.
- If you need a task the service does not offer yet, such as text generation, use `createEngine` (see {doc}`api`).
- If you are changing the service itself, read {doc}`gecko-ai-service-internals`.

## A first call

```js
const { GeckoAIService } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/ml/GeckoAIService.sys.mjs"
);

const { embeddings } = await GeckoAIService.embed(["first text", "second text"], {
  model: {
    id: "mozilla/all-minilm-l6-v2",
    revision: "v1.0.0",
    file: "all-MiniLM-L6-v2-Q8_0.gguf",
  },
  featureId: "my-feature",
  purpose: "my-feature:embed-query",
  numThreads: 2,
  ttlMs: 120_000,
});
```

The first call downloads the model file if it isn't cached, starts the HWInference process, loads the model and runs the texts. Calls made within the next two minutes find the model already loaded. After that, the service unloads it.

## How the service works

### You hold nothing

A call returns a result, not a handle. There is no engine to create, check or terminate. Each call says how long the service should keep what it needed loaded afterwards, with `ttlMs`, and the service decides the rest. Coming from `createEngine`, this replaces both `timeoutMS` and the liveness checks that callers had to do before each run.

### Models

A model is a GGUF file on the model hub, named by `{ id, revision, file }`. The file is downloaded through the same hub and cache as the models of `createEngine`.

Pin the revision. Results from two revisions of a model are not guaranteed to be compatible, and if your feature stores results, such as embedding vectors, it should store the model next to them.

The service loads each file once, however many callers and tasks use it.

### Contexts and purposes

To run a task on a loaded model, the service opens a context on it: the buffers and threads of that task, which are much smaller than the model. Each call passes a `purpose`, a string such as `semantic-history:embed-query` that names what the call is for, and the service keeps one context per purpose.

A purpose is two things at once:

- **A queue.** Calls with the same purpose run one after the other. Calls with different purposes run at the same time on the same model. Give a call its own purpose when it must not wait behind others: a query the user is typing should not sit behind a batch of background indexing.
- **A telemetry label.** Runs are recorded under their purpose, so the two kinds of calls of a feature can be told apart in the field.

Name a purpose after the feature, and add the kind of call after a colon, as described in [Passing a purpose to a run](api.md#passing-a-purpose-to-a-run).

(gecko-ai-service-lifetime)=

### Lifetime

What a call needed stays loaded for `ttlMs` milliseconds after the call ends. With the default of `0`, it is unloaded right after the call ends, and the next call loads it again.

- A later call can extend the time, but never shortens it.
- A context stays while any call runs on it, then until the latest time a call asked for.
- A model stays while any context is open on it, or while an [`ensure`](#loading-a-model-ahead-of-time) call keeps it.
- The HWInference process exits once nothing is loaded in it, including text generators created with `createEngine`, after a grace period set by `browser.ml.hwinference.browser_idle_shutdown_grace_ms`.

`ttlMs` cannot exceed `GeckoAIService.maxTtlMs`, which is ten minutes. A larger value is refused with a `RangeError`, not lowered.

### Crashes

If the HWInference process dies while a call is running, the service loads the model again in a new process and runs the call once more. The call fails only if the second process dies too. Calls don't need to retry on their own.

## Loading a model ahead of time

```js
await GeckoAIService.ensure(model, { featureId: "my-feature", ttlMs: 120_000 });
```

The first call of a task waits for the download and the load. If you know calls are coming, for example when a panel opens, call `ensure` first. It takes:

- `featureId`: as for any call.
- `ttlMs`: with `0` or nothing, `ensure` only downloads the file if it is missing, and starts no process. With a larger value, it also loads the model and keeps it that long.
- `flowId`: as for any call.

It resolves to `{ load }`, where `load` is `{ durationMs }` if this call started the load, and `null` otherwise. Unlike task calls, `ensure` is not retried if the process dies during the load.

You never need `ensure` for correctness: any task call does the same work when it has to.

## Options every call takes

| Option | Meaning |
| --- | --- |
| `featureId` | The name of your feature. The same name for every call your feature makes. Telemetry and the download of the model are attributed to it. Required. |
| `ttlMs` | How long to keep what the call needed, in milliseconds, from `0` to `GeckoAIService.maxTtlMs`. Defaults to `0`. |
| `flowId` | A non-empty string that ties the call to the other events of one user operation, or `MLTelemetry.NO_FLOW`. Defaults to one flow per `featureId`. See [Passing a flow id to a run](api.md#passing-a-flow-id-to-a-run). |

Task methods also take a `model`, a `purpose`, and options of their own, documented on each task's page.

## Checking that the client can use it

The service has no fallback: on a machine where llama.cpp can't run, every call fails. Check before you choose it, and decide what your feature does otherwise:

```js
const mlUtils = Cc["@mozilla.org/ml-utils;1"].getService(Ci.nsIMLUtils);
if (mlUtils.canUseLlamaCpp()) {
  // x86-64 with AVX2, or aarch64.
}
```

Every call also fails while `browser.ml.enable` is `false`.

(gecko-ai-service-errors)=

## Errors

Every failure is a rejected promise. The service never runs a failed call on another backend.

| Error | Cause | What to do |
| --- | --- | --- |
| `TypeError`, `RangeError` | An argument is invalid. Most are found before anything is loaded and record no telemetry. Each task page lists the exceptions. | Fix the call. |
| `Error`: "GeckoAIService is disabled" | `browser.ml.enable` is `false`, or became `false` during the call. A call that was still loading its model rejects with an `Error` saying the model was unloaded instead. Neither records telemetry. | Treat the task as unavailable. |
| An error of the model hub | The model file could not be downloaded or cached. | Try again later. |
| `NotSupportedError` | llama.cpp is not available on this client. | Don't retry. |
| `DataError` | The model file is unusable, or cannot run this task, or an input was rejected. | Check the model, then the input. |
| `AbortError` | The process died, twice in a row for task calls, or the download of the model was aborted. | Try again later. |
| `OperationError` | The process could not be started, or llama.cpp failed. After `browser.ml.hwinference.max_restarts` failures in a row, the process is no longer started. | Try again later. |

Each task page lists the errors specific to its arguments. Any other error is a bug: please file it in [Core :: Machine Learning](https://bugzilla.mozilla.org/enter_bug.cgi?product=Core&component=Machine%20Learning).

(gecko-ai-service-telemetry)=

## Telemetry

Calls record the same `firefox.ai.runtime` events as engines created with `createEngine`, with `backend: llama.cpp` and `host_process: hwinference`. There is no engine, so `engine_id` is not set on these events, and `model_id` is the `id` of the model.

| Event | Recorded when | Labeled with |
| --- | --- | --- |
| `engine_run` | A task call returns, or fails after its model and context were ready. | Its `purpose` |
| `engine_creation` | A call loads a model (`outcome: success`), or fails before running (`outcome: error`). | `featureId`, in the `purpose` field |
| `model_download` | A network fetch of the model file ends. | `featureId`, in the `engine_id` field |

To follow a feature in the field, query `engine_run` by purpose.

### What the keys measure

Some keys don't mean quite what their names suggest on these events:

- `wall_milliseconds` runs from the start of the call to its end, minus a model load the call started, which is recorded on `engine_creation`. Everything else counts: waiting behind earlier calls of the same purpose, waiting for a load another call started, opening the context, and reloading after a crash.
- `duration`, on `engine_creation`, is the length of the load, download included. On a failure, it runs from the start of the call to the failure, minus a load the call already recorded.
- `input_tokens` is the number of tokens of the inputs, before any cut.
- `process_losses` counts how many times the call lost the process, and is absent when it lost none.
- `device_kind` is set on successes only.
- `cpu_milliseconds` and `memory_bytes` are measured on the whole HWInference process, which also runs other tasks and other calls. Don't read them as the cost of one call.

### Where a failure shows up

A call goes through these steps: download the file, cache it, load llama.cpp, load the model, open a context, run. A failure before the run records an `engine_creation` with `outcome: error` and a `failed_step`:

| `failed_step` | What failed | Usual `error` |
| --- | --- | --- |
| `model-download` | Downloading the model file. A `model_download` event with `outcome: error` is recorded too. | An error of the model hub |
| `model-cache` | Storing or reading back the model file. | An error of the model hub |
| `runtime-load` | Loading llama.cpp. | `NotSupportedError` |
| `model-load` | Loading the model, starting the process, or the process died during the load. | `DataError`, `OperationError`, `AbortError` |
| `context-create` | Opening the context of the task. | `DataError`, `TypeError`, `OperationError`, `AbortError` |

An `AbortError` at `model-load` or `context-create` means the process died, and only shows once the retry lost it too: after two losses for a task call, one for `ensure`.

A failure during the run records an `engine_run` with `outcome: error`. If the process died twice, its `error` is `InferenceProcessCrash` and `process_losses` is `2`. A call that recovered from one crash succeeds with `process_losses: 1`.

A call that loads the model and then fails records both events: the load as a success, then the failure.

(gecko-ai-service-debugging)=

## Debugging

- `GeckoAIService.snapshot()` returns what is loaded now: `models`, each `{ id, revision, file, deviceKind }`, and `contexts`, each `{ purpose, model, numThreads }`.
- With `browser.ml.logLevel` set to `All`, the browser console shows the events of every call.
- `MOZ_LOG=HWInference:4` logs what the HWInference process does.
- Each task adds profiler markers to the HWInference process, described on its page.

## Preferences

- `browser.ml.enable`: when `false`, every call rejects, including the ones under way, and everything is unloaded.
- `browser.ml.hwinference.browser_idle_shutdown_grace_ms` (default two minutes): how long the HWInference process stays alive with nothing loaded. A call within that time doesn't need to start a new process.
- `browser.ml.hwinference.max_restarts` (default 3): how many crashes or failed launches in a row the process is allowed before it is no longer started.
