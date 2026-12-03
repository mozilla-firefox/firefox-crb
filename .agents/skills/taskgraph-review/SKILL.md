---
name: taskgraph-review
description: Use this skill when reviewing or writing patches to gecko_taskgraph or android_taskgraph transforms, taskcluster/kinds YAML, taskcluster/config.yml or .taskcluster.yml.
---

# Guidelines for taskgraph patches

Apply each rule only to lines the patch adds or changes, and do not comment on unchanged code. Check the changed files against the rules below. Where a finding depends on exact behaviour, read the code that enforces it, named in each rule, rather than relying on this summary. The rules cover `taskcluster/gecko_taskgraph/`, `taskcluster/android_taskgraph/`, `taskcluster/kinds/`, `taskcluster/config.yml` and `.taskcluster.yml`. Upstream `taskgraph` and `mozilla-taskgraph` are pinned in `taskcluster/requirements.in` and are not in this tree. For behaviour that depends on them, say when you could not verify it against the pinned release.

## 1. Transforms

`android_taskgraph` transforms follow the same conventions as `gecko_taskgraph`, and `gecko_taskgraph` registers it.

- **Generators.** Transform functions are generators: they `yield` their tasks.
- **Validation first.** Attach a schema with `transforms.add_validate(...)` before the first `@transforms.add` function (see `transforms/duplicate.py`).
- **Schema base.** New schemas subclass msgspec `Schema` with `kw_only=True`. `LegacySchema` (voluptuous) remains in `transforms/task.py` and `transforms/job/__init__.py`; do not add new uses.
- **Pass-through fields.** A schema whose fields a later transform consumes needs `forbid_unknown_fields=False`. Keep the default when the transform consumes every field, as `TaskDescriptionSchema` does.
- **Parameter schemas.** `GeckoParametersSchema` uses `rename=None`. Parameter keys use underscores, and the `Schema` default renames to kebab-case.
- **Partial mutation.** Set one key with `.setdefault()`. Assigning a whole dict drops sibling keys that a kind YAML already set.
- **Parameter values.** Do not build field values with f-strings from parameters. Put a `{placeholder}` template in the kind YAML and fill it with `task_context` (`from-parameters`, `substitution-fields`). Firefox's `release-level` context is registered in `gecko_taskgraph/task_context.py`.
- **Keyed values.** Prefer a `by-<attribute>:` key, resolved with `resolve_keyed_by`, over a new branch in Python. Existing transforms already branch on platform, so a new branch needs a reason.
- **Naming.** Name each function for what it does and keep it to one job. `add_index_routes` says more than `add_task_config`.
- **Determinism.** The graph must be identical across runs. `taskcluster/test/test_determinism.py` generates it three times and compares the results. Do not depend on set iteration order or on unsorted input.
- **Copies.** When one input yields several tasks, deep-copy each output. Prefer `deepcopy` from `taskgraph.util.copy`; the stdlib `copy` module also appears in-tree.

## 2. Kind YAML

- **Layout.** Kinds live in `taskcluster/kinds/<kind>/kind.yml`. A kind can split its tasks into files named under `tasks-from:` (see `kinds/toolchain/kind.yml`).
- **Loader and transforms.** Kinds use `loader: taskgraph.loader.transform:loader` and list their transforms explicitly, including `gecko_taskgraph.transforms.task` (see `kinds/build-signing/kind.yml`). Do not assume a transform is added for you.
- **Run conditions.** Use `run-on-projects`, `run-on-hg-branches`, `run-on-git-branches` or `run-on-repo-type`. `run-on-tasks-for` does not appear in Firefox. An empty `run-on-projects` means the task never runs automatically, but a dependent task can still pull it in (`taskcluster/docs/attributes.md`). `try` must not appear in `run-on-projects`: `verify_run_known_projects` rejects it.
- **Naming.** Field keys are kebab-case. Attribute names are mixed (`release_artifacts` is snake_case). `taskcluster/docs/attributes.md` is authoritative for the name to use.
- **Shared fields.** Values shared by all tasks of a kind belong in `task-defaults`, not in each entry.
- **Dependencies.** `kind-dependencies` lists every kind whose tasks the transforms read. `self` and `decision` are reserved dependency labels.
- **Formatting.** Separate top-level sections and task entries with blank lines. YAML follows `taskcluster/.yamllint`.
- **Decision image.** The decision `image:` in `.taskcluster.yml` is pinned by tag and digest. No test checks the digest. A changed `image:` must keep the tag and the digest together.

## 3. Workers, caches and secrets

- **Aliases.** Use worker aliases from `workers.aliases` in `taskcluster/config.yml`, not raw `provisioner/worker-type` strings. Some aliases depend on `by-release-level`.
- **Trust level.** Use `{level}` in `worker-type` and `scopes`, so one kind runs at every trust level.
- **Caches.** Request caches with `use-caches` rather than naming them by hand. Cache names are prefixed `{trust_domain}-level-{level}-`, enforced by `check_run_task_caches` in `transforms/task.py`. Every cache mount point must be a Docker volume in the image (`check_caches_are_volumes`).
- **Secrets.** A task that reads a secret through `taskcluster-proxy` needs a `secrets:get:` scope. Only the `mozharness` and `hazard` run types accept `run.secrets`, which adds the scope through `setup_secrets` in `transforms/job/common.py`. Other run types, `run-task` included, list the scope under `scopes` themselves (see `kinds/repo-update/kind.yml`).
- **Chain of trust.** Tasks whose artifacts scriptworker consumes, such as signing and beetmover, set `worker.chain-of-trust`. The transform copies it into the payload as `features.chainOfTrust`.

## 4. Reuse before writing new code

Check whether one of these already covers the need. Each is imported by in-tree code, so it exists in the pinned taskgraph release.

- `from_deps` (`taskgraph.transforms.from_deps`), with Firefox's `group_by` functions in `gecko_taskgraph/util/dependencies.py`, such as `single-with-filters` and `platform`.
- `get_primary_dependency` and `get_dependencies` from `taskgraph.util.dependencies`.
- `task_context`, `matrix` and `chunking`. `kinds/source-test/kind.yml` and `kinds/linux-install-test/kind.yml` use them. Test chunking also lives in `gecko_taskgraph/util/chunking.py`.
- `cached_tasks`, which Firefox wraps in `gecko_taskgraph/util/cached_tasks.py`.
- `attrmatch` and `merge`, from `taskgraph.util.attributes` and `taskgraph.util.templates`, and `get_artifact_prefix` from `taskgraph.util.taskcluster`.
- `support_caches` from upstream, as used by `transforms/job/run_task.py`.
- Firefox's own `support_vcs_checkout` in `transforms/job/common.py`. Use it rather than an upstream version.
- From `mozilla_taskgraph`: `copy_attributes_from_dependent_job` (`util/attributes`), `release_level` (`util/attributes`), `get_release_config` (`worker_types`) and `get_signed_artifacts` (`util/signed_artifacts`).

## 5. Graph-wide invariants

- **Dependency count.** A task's dependencies must stay within `taskgraph.MAX_DEPENDENCIES`. Name the constant, not a number, when discussing the limit. `reverse_chunk_deps` splits fan-in to fit it.
- **Treeherder symbols.** Each symbol must be unique within its collection (`verify_task_graph_symbol`). A group symbol without a `treeherder.group-names` entry in `taskcluster/config.yml` gets an empty group description (`group_name_variant` in `transforms/task.py`).
- **Tiers.** A task must not depend on a task at a higher tier number (`verify_dependency_tiers`).
- **Aliases.** Toolchain and fetch aliases must be unique (`verify_aliases`).
- **Release projects.** On release projects, shippable tasks cannot use sccache (`verify_shippable_no_sccache`), and shippable or shipping-phase tasks cannot use the Gradle user-home cache (`verify_shipping_no_gradle_cache`).
- **Try expiry.** Expiry on try must stay within 28 days (`verify_try_expiration_policies`).
- **Documentation.** New `run.using` values need an entry in `taskcluster/docs/transforms/job.md`. New kinds need one in `taskcluster/docs/kinds.md`, new parameters in `taskcluster/docs/parameters.md`, and new task attributes in `taskcluster/docs/attributes.md`. Graph generation fails when a name is missing (`verify_docs`).
- **Release artifacts.** The `release_artifacts` attribute lists `public/build/...` artifact names, as set in `transforms/signing.py`.
