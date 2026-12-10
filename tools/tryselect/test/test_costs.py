# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import os
import sys
from datetime import datetime, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import Mock

import mozunit
import pytest
import taskgraph
from taskcluster.exceptions import TaskclusterFailure
from taskgraph.generator import TaskGraphGenerator
from taskgraph.graph import Graph
from taskgraph.taskgraph import TaskGraph
from taskgraph.util import docker as taskgraph_docker
from tryselect import costs
from tryselect.costs import (
    ESTIMATE_DATASET,
    ESTIMATE_FILENAME,
    REFERENCE_URL,
    choose_cost_optimization,
    critical_path_seconds,
    group_drop_details,
    show_costs,
    show_optimization,
)
from tryselect.selectors import fuzzy


def test_drop_details_group_complete_suites_with_matching_reasons():
    autoland = "Targeted on Autoland by default."
    drops = [
        ("mochitest-a11y-2", 2, autoland),
        ("mochitest-a11y-1", 2, autoland),
        ("xpcshell-1", 2, None),
        ("web-platform-tests-1", 3, "Different coverage."),
        ("web-platform-tests-2", 3, None),
        ("mochitest-a11y-1-cf", 2, autoland),
    ]
    selected_tasks = {
        label: SimpleNamespace(task={"extra": {"chunks": {"total": 2}}})
        for label, _, _ in drops
    }

    assert group_drop_details(drops, selected_tasks) == [
        ("mochitest-a11y-*", 2, autoland),
        *drops[2:],
    ]


@pytest.mark.skipif(os.name == "nt", reason="fzf not installed on host")
@pytest.mark.parametrize(
    "hardware_status, details",
    [
        (200, None),
        (404, None),
        (200, "y"),
        (200, "n"),
        (200, "prompt"),
        (200, "no-prompt"),
    ],
)
def test_list_costs(
    run_mach, responses, monkeypatch, capfd, tmp_path, hardware_status, details
):
    def unexpected_push(*args, **kwargs):
        pytest.fail("--list-costs reached the push path")

    monkeypatch.setattr(fuzzy, "push_to_try", unexpected_push)
    monkeypatch.setattr("tryselect.push.LARGE_PUSH_THRESHOLD", 0)
    index_lookup = Mock(return_value={})
    monkeypatch.setattr(
        "taskgraph.optimize.strategies.find_task_id_batched", index_lookup
    )
    monkeypatch.setattr(
        "taskgraph.optimize.strategies.status_task_batched", lambda _: {}
    )
    monkeypatch.setattr(
        "gecko_taskgraph.util.chunking._load_manifest_runtimes_data", lambda: {}
    )
    parameters = tmp_path / "parameters.yml"
    parameters.write_text(
        "files_changed: [tools/tryselect/costs.py]\n"
        "existing_tasks: {docker-image-image_builder: H8I_PJw7TxSFTVrnPw3JpA}\n",
        encoding="utf-8",
    )
    day = "2026-11-23"
    price_day = "2026-11-24"
    build_pool = "gecko-1/b-linux-docker-amd"
    azure_pool = "gecko-t/win11-64-25h2"
    build = "build-linux64/opt"
    azure_test = "test-windows11-64-25h2/opt-cppunittest-1proc"
    hardware_test = "test-windows11-64-24h2-shippable/opt-talos-damp-inspector"
    size = "c3d-standard-16-lssd"
    region = "us-east1"
    year = str(datetime.now(timezone.utc).year)
    reference = {
        "schema_version": 1,
        "worker_pools": {
            "date": day,
            "pools": {
                build_pool: {
                    "provider_id": "fxci-level1-gcp",
                    "instance_types": [size, "c3d-standard-30-lssd"],
                },
                azure_pool: {
                    "provider_id": "azure2",
                    "instance_types": ["Standard_F8alds_v7"],
                },
            },
        },
        "spot": {
            "date": price_day,
            "weekly_csv": (
                "Provider,Instance type,Average USD/hour\n"
                "GCP,c3d-standard-16,0.10\n"
                "Azure,Standard_F8alds_v7,0.30\n"
            ),
        },
        "launch_configs": {
            build_pool: {
                "provider_id": "fxci-level1-gcp",
                "configs": [
                    {
                        "region": region,
                        "machineType": size,
                        "scheduling": {"provisioningModel": "SPOT"},
                        "disks": [
                            {
                                "type": "PERSISTENT",
                                "initializeParams": {"diskSizeGb": 60},
                            },
                            {
                                "type": "SCRATCH",
                                "initializeParams": {"diskType": "local-ssd"},
                            },
                        ],
                    }
                ],
            },
        },
        "disk_prices": {
            "gcp": {
                "provider": "gcp",
                "date": price_day,
                "currency": "USD",
                "rates": [
                    {
                        "region": region,
                        "meter": meter,
                        "machine_family": family,
                        "usage_type": usage,
                        "unit": "gibibyte hour",
                        "tier_minimum": 0,
                        "usd": usd,
                    }
                    for meter, family, usage, usd in (
                        ("Balanced provisioned space", "", "OnDemand", "0.0001"),
                        ("Local SSD provisioned space", "All", "Spot", "0.000064"),
                    )
                ],
            },
        },
        "hardware_costs": {
            "schema_version": 1,
            "usd_per_device_hour": (
                {year: {"NUC": "0.176046715841"}} if hardware_status == 200 else {}
            ),
        },
        "task_durations": {
            "schema_version": 1,
            "window_end": day,
            "tasks": [
                {
                    "name": name,
                    "worker_pool": pool,
                    "mean_duration_seconds": seconds,
                    "mean_queue_seconds": 120,
                }
                for name, pool, seconds in (
                    (build, build_pool, 1800),
                    (azure_test, azure_pool, 600),
                    (hardware_test, "releng-hardware/win11-64-24h2-hw", 300),
                    (build, "gecko-3/b-linux-docker-amd", 10000),
                    ("source-test-mozlint-py-ruff", "gecko-t/t-linux-docker-amd", 60),
                )
            ],
        },
    }
    base = f"{REFERENCE_URL}/{ESTIMATE_DATASET}"
    url = f"{base}/{day}/1-1/{ESTIMATE_FILENAME}"
    responses.get(
        f"{base}/latest.json",
        json={"date": day, "files": {ESTIMATE_FILENAME: url}},
    )
    responses.get(url, json=reference)

    best_effort_cost = "Best effort cost estimate — $0.07 (partial)"
    best_effort_time = "Best effort task time estimate — 0:46:00 total worker time"
    detail_args = []
    mach_args = []
    prompted = []
    if details:
        detail_args.append("--with-estimate")
        if details in ("y", "n"):
            detail_args.append(details)
    if details in ("prompt", "no-prompt"):
        monkeypatch.setattr(sys.stdin, "isatty", lambda: True)
        monkeypatch.setattr(sys.__stdout__, "isatty", lambda: True)
        monkeypatch.setattr(sys.__stderr__, "isatty", lambda: True)
        monkeypatch.delenv("MOZ_AUTOMATION", raising=False)

        def answer(prompt):
            printed = capfd.readouterr().out
            assert f"{best_effort_cost}\n{best_effort_time}" in printed
            assert "Task breakdown" not in printed
            prompted.append(printed)
            assert prompt == "Show the task breakdown? [y/N] "
            return "y"

        monkeypatch.setattr("builtins.input", answer)
        if details == "no-prompt":
            mach_args.append("--no-interactive")

    assert (
        run_mach([
            *mach_args,
            "try",
            "fuzzy",
            "--list-costs",
            "-p",
            str(parameters),
            *detail_args,
            "--rebuild",
            "2",
            "-q",
            f"^{build}$",
            "-q",
            f"^{azure_test}$",
            "-q",
            f"^{hardware_test}$",
        ])
        == 0
    )
    index_lookup.assert_called_once()
    assert bool(prompted) == (details == "prompt")
    captured = capfd.readouterr()
    if not prompted:
        assert "Loading FXCI pricing data...\n\n" in captured.err
    output = "".join(prompted) + captured.out
    assert "Taskgraph preview:" in output
    assert "new tasks, 1 task dependency satisfied." in output
    if details:
        assert f"{best_effort_cost}\n{best_effort_time} (4/" in output
        assert "Disk capacity included" not in output
        assert "Disk included" not in output
        assert "Best effort elapsed time estimate — " in output
        assert "Longest dependency chain" not in output
        assert "Cloud compute time — 0:40:00 (2/" in output
        assert "Hardware time — 0:05:00 (1/1 tasks)" in output
        assert "Undetermined worker time — 0:01:00 (1/" in output
        assert "Cost estimate coverage:" not in output
        assert (
            "Firefox CI task duration history through 2026-11-23 UTC.\n"
            f"Firefox CI 7-day average Spot rates through {price_day} UTC." in output
        )
        if details in ("n", "no-prompt"):
            assert "Task breakdown" not in output
            assert azure_test not in output
            return
        _, _, breakdown = output.partition("\nTask breakdown\n")
        rows = {
            line.split()[0]: line.split()[1:] for line in breakdown.splitlines()[1:]
        }
        assert rows[azure_test] == ["gecko-t/win11-64-25h2", "0:10:00", "$0.05000000"]
        assert rows[hardware_test] == [
            "releng-hardware/win11-64-24h2-hw",
            "0:05:00",
            "$0.01467056",
        ]
        assert rows[build][-2:] == ["0:30:00", "Unknown"]
        assert "source-test-mozlint-py-ruff" in rows
        assert "docker-image-image_builder" not in rows
        assert any(row[-2:] == ["Unknown", "Unknown"] for row in rows.values())
        return

    assert "7-day average Spot rates" in output
    _, gcp, azure, hardware, unknown = output.strip().split("\n\n")
    assert gcp.startswith("GCP\n")
    assert azure.startswith("Azure\n")
    for section in (gcp, azure):
        assert " ".join(section.splitlines()[1].split()) == (
            "VMs (est.) VM size Avg. USD/hour"
        )
    count, size, price = gcp.splitlines()[2].split()
    assert float(count) > 0
    assert (size, price) == ("c3d-standard-16-lssd", "$0.13000")
    assert azure.splitlines()[2].split() == ["1", "Standard_F8alds_v7", "$0.30000"]
    assert hardware.startswith("Hardware\n")
    assert " ".join(hardware.splitlines()[1].split()) == (
        "Tasks Worker pool Device USD/device-hour"
    )
    expected_rate = "$0.17605" if hardware_status == 200 else "TBD"
    assert hardware.splitlines()[2].split() == [
        "1",
        "releng-hardware/win11-64-24h2-hw",
        "NUC",
        expected_rate,
    ]
    assert unknown.startswith("Undetermined / unknown\n")
    assert f"{count} GCP c3d-standard-30-lssd Hourly rate unknown" in " ".join(
        unknown.split()
    )
    assert "VM type undetermined" in unknown
    assert "VM counts estimate" not in output
    assert "Workers can serve multiple runs" not in output
    assert "GCP rates cover CPU and RAM" not in output


def test_elapsed_time_uses_dependencies_and_overlaps_independent_tasks():
    tasks = {
        "build-id": SimpleNamespace(label="build"),
        "first-id": SimpleNamespace(label="first-test"),
        "second-id": SimpleNamespace(label="second-test"),
        "lint-id": SimpleNamespace(label="lint"),
    }
    graph = SimpleNamespace(
        tasks=tasks,
        graph=Graph(
            set(tasks),
            {("first-id", "build-id", "build"), ("second-id", "build-id", "build")},
        ),
    )
    durations = {"build": 600, "first-test": 300, "second-test": 180, "lint": 970}
    assert critical_path_seconds(graph, durations, {}) == 970
    waits = {"build": 60, "first-test": 30, "second-test": 150}
    assert critical_path_seconds(graph, durations, waits) == 990


def test_optimization_keeps_tier_one_and_shared_dependencies(capsys):
    def task(tier, projects=(), kind="test", **attributes):
        return SimpleNamespace(
            kind=kind,
            attributes={"run_on_projects": projects, **attributes},
            task={"extra": {"treeherder": {"tier": tier}}},
        )

    selected = {
        "autoland-tier-2": task(2, ["autoland"], run_on_git_branches=["autoland"]),
        "try-tier-1": task(1, ["try"]),
        "try-tier-2": task(2, ["try"]),
        "try-tier-3": task(3, ["try"]),
        "protected-test": task(2, ["try"]),
        "required-test": task(2, ["try"]),
        "unpriced-test": task(3, ["try"]),
        "unknown-tier": task(None, ["try"]),
        "explicit-build": task(2, ["try"], kind="build"),
    }
    graph_tasks = {
        **selected,
        "lint": task(2, kind="source-test", always_target=True),
        "shared-build": task(2, kind="build"),
        "unused-build": task(2, kind="build"),
        "lint-toolchain": task(2, kind="toolchain"),
    }
    graph = TaskGraph(
        graph_tasks,
        Graph(
            set(graph_tasks),
            {
                ("autoland-tier-2", "shared-build", "build"),
                ("try-tier-2", "shared-build", "build"),
                ("try-tier-3", "unused-build", "build"),
                ("try-tier-1", "shared-build", "build"),
                ("try-tier-1", "required-test", "test"),
                ("lint", "lint-toolchain", "toolchain"),
            },
        ),
    )
    generator = SimpleNamespace(
        target_task_graph=graph,
        target_task_set=SimpleNamespace(tasks=selected),
        full_task_graph=graph,
        graph_config=None,
        parameters={
            "target_tasks_method": "try_tasks",
            "do_not_optimize": ["protected-test"],
        },
    )
    costs = {
        label: Decimal("0.50") for label in graph_tasks if label != "unpriced-test"
    }
    show_optimization(generator, graph_tasks, costs)
    output = capsys.readouterr().out
    assert "Suggested savings — $1.50 (partial) (4 fewer new tasks" in output
    assert "After suggested drops — $4.50 (9 new tasks)" in output
    rows = output.split("Suggested tests to drop\n")[1].splitlines()
    expected_drops = [
        "try-tier-2",
        "try-tier-3",
        "unpriced-test",
    ]
    assert [row.split()[0] for row in rows[1:-1]] == expected_drops
    kept, drops = show_optimization(generator, graph_tasks, costs, summary_only=True)
    assert [label for label, _, _ in drops] == expected_drops
    assert set(kept) == selected.keys() - set(expected_drops)
    summary = capsys.readouterr().out
    assert "Suggested savings" in summary
    assert "Suggested tests to drop" not in summary

    kept, drops = show_optimization(
        generator, graph_tasks, costs, summary_only=True, tier1_only=True
    )
    strict_drops = {
        *expected_drops,
        "autoland-tier-2",
        "explicit-build",
        "unknown-tier",
    }
    assert {label for label, _, _ in drops} == strict_drops
    assert set(kept) == selected.keys() - strict_drops
    assert ("autoland-tier-2", 2, "Targeted on Autoland by default.") in drops
    assert ("try-tier-2", 2, None) in drops
    assert (
        "Suggested savings — $3.00 (partial) (7 fewer new tasks"
        in capsys.readouterr().out
    )


@pytest.mark.skipif(os.name == "nt", reason="requires Unix file modes")
def test_windows_docker_context_hash_matches_linux(tmp_path, monkeypatch):
    from gecko_taskgraph.util import docker

    context = tmp_path / "context"
    context.mkdir()
    included = tmp_path / "scripts"
    included.mkdir()
    script = included / "run.sh"
    script.write_bytes(b"#!/bin/sh\n")
    script.chmod(0o755)
    (context / "Dockerfile").write_bytes(b"FROM scratch\n# %include scripts\n")
    expected = taskgraph_docker.generate_context_hash(str(tmp_path), "context", {})

    script.chmod(0o666)
    create_archive = taskgraph_docker.create_tar_from_files

    def windows_archive(stream, files):
        windows_paths = {
            name.replace("/", "\\"): value for name, value in files.items()
        }
        return create_archive(stream, windows_paths)

    monkeypatch.setattr(taskgraph_docker, "create_tar_from_files", windows_archive)
    monkeypatch.setattr(docker, "sys", SimpleNamespace(platform="win32"))
    monkeypatch.setattr(
        docker, "_executable_source_files", lambda _: {"scripts/run.sh"}
    )
    assert docker.generate_context_hash(str(tmp_path), "context", {}) == expected


@pytest.mark.parametrize(
    "before_push,continue_after_estimate", [(False, False), (True, False), (True, True)]
)
def test_reuse_lookup_failure(
    monkeypatch, capsys, before_push, continue_after_estimate
):
    def unavailable(_):
        assert not taskgraph.fast
        progress = capsys.readouterr().err
        assert "Generating the full Try task graph" in progress
        assert "Checking Taskcluster for reusable tasks" in progress
        raise TaskclusterFailure("index unavailable")

    monkeypatch.setattr(taskgraph, "fast", True)
    monkeypatch.setattr(
        TaskGraphGenerator, "target_task_graph", property(lambda _: None)
    )
    monkeypatch.setattr(TaskGraphGenerator, "morphed_task_graph", property(unavailable))
    answer = Mock(side_effect=["3", "2"])
    monkeypatch.setattr("builtins.input", answer)
    assert show_costs(
        None,
        {"parameters": {}},
        before_push=before_push,
        show_estimates=continue_after_estimate,
        continue_after_estimate=continue_after_estimate,
    ) == (0 if before_push else 1)
    assert taskgraph.fast
    output = capsys.readouterr()
    if before_push and not continue_after_estimate:
        assert "1. Continue with optimization (unavailable)" in output.out
        assert "2. Continue without optimization" in output.out
        assert "No suggested drops to show." in output.out
    else:
        assert not output.out
        answer.assert_not_called()
    assert "Could not check Taskcluster reuse" in output.err


@pytest.mark.parametrize("details", [[], ["y"], ["n"]])
def test_with_estimate_requires_list_costs(capsys, details):
    with pytest.raises(SystemExit) as exc:
        fuzzy.FuzzyParser().parse_args(["--with-estimate", *details])
    assert exc.value.code == 2
    assert "--with-estimate requires --list-costs" in capsys.readouterr().err


def test_optimize_cost_conflicts_with_list_costs(capsys):
    with pytest.raises(SystemExit) as exc:
        fuzzy.FuzzyParser().parse_args(["--optimize-cost", "--list-costs"])
    assert exc.value.code == 2
    assert (
        "--optimize-cost cannot be combined with --list-costs"
        in capsys.readouterr().err
    )


@pytest.mark.parametrize(
    "flag,message",
    [
        ("-y", "-y/--yes requires --show-estimates or --optimize-cost"),
        ("--accept-optimization", "--accept-optimization requires --optimize-cost"),
    ],
)
def test_automatic_push_requires_a_cost_flag(capsys, flag, message):
    with pytest.raises(SystemExit, match="2"):
        fuzzy.FuzzyParser().parse_args([flag, "-q", "query"])
    assert message in capsys.readouterr().err


def test_optimize_cost_rejects_deferred_agentic_mode(capsys):
    with pytest.raises(SystemExit, match="2"):
        fuzzy.FuzzyParser().parse_args(["--optimize-cost", "agentic"])
    assert "--optimize-cost agentic is deferred to Phase 2" in capsys.readouterr().err


def test_accept_optimization_is_push_only():
    with pytest.raises(SystemExit, match="2"):
        fuzzy.CostEstimateParser().parse_args(["--optimize-cost", "-y", "-q", "query"])


def test_auto_optimization_keeps_selection_when_no_jobs_can_be_dropped(monkeypatch):
    original = {
        "version": 2,
        "parameters": {"try_task_config": {"tasks": ["original-*"]}},
    }
    monkeypatch.setattr(
        "builtins.input", Mock(side_effect=AssertionError("unexpected prompt"))
    )
    assert choose_cost_optimization(original, (["original-1"], []), accept=True) == 0
    assert fuzzy.task_labels_from_try_config(original) == ["original-*"]


def test_optimize_cost_can_precede_a_test_path():
    args = fuzzy.FuzzyParser().parse_args(["--optimize-cost", "dom/media"])
    assert args.optimize_cost == ["standard"]
    assert args.paths == ["dom/media"]
    assert fuzzy.FuzzyParser().parse_args([]).paths == []


@pytest.mark.parametrize(
    "flags, mode, preset_options, interactive",
    [
        ([], "y", "", True),
        ([], "y", "", False),
        (["--details"], "y", "", False),
        (["--rates-only"], None, "", False),
        (["--with-estimate", "y"], "y", "", False),
        (["--with-estimate", "n"], "n", "  with_estimate: y\n", False),
        (["--with-estimate"], "y", "", False),
    ],
)
def test_cost_estimate_is_a_preview(
    run_mach, monkeypatch, tmp_path, flags, mode, preset_options, interactive
):
    preset = tmp_path / "presets.yml"
    preset.write_text(
        f"sample:\n  selector: fuzzy\n  query: [fixture-task]\n  list_costs: false\n{preset_options}",
        encoding="utf-8",
    )
    monkeypatch.setenv("MACH_TRY_PRESET_PATHS", str(preset))

    task = SimpleNamespace(attributes={}, chunk_pattern="fixture-task")
    monkeypatch.setattr(
        fuzzy,
        "generate_tasks",
        Mock(return_value=SimpleNamespace(tasks={"fixture-task": task})),
    )
    monkeypatch.setattr(fuzzy, "fzf_bootstrap", Mock(return_value="fzf"))
    select = Mock(return_value=("fixture-task", ["fixture-task"]))
    monkeypatch.setattr(fuzzy, "run_fzf", select)
    config = {"parameters": {}}
    make_config = Mock(return_value=config)
    monkeypatch.setattr(fuzzy, "generate_try_task_config", make_config)
    estimate = Mock(return_value=0)
    monkeypatch.setattr("tryselect.costs.show_costs", estimate)
    push = Mock()
    monkeypatch.setattr(fuzzy, "push_to_try", push)

    mach_args = ["--no-interactive"]
    if interactive:
        monkeypatch.setattr(sys.stdin, "isatty", lambda: True)
        monkeypatch.setattr(sys.__stdout__, "isatty", lambda: True)
        monkeypatch.setattr(sys.__stderr__, "isatty", lambda: True)
        monkeypatch.delenv("MOZ_AUTOMATION", raising=False)
        mach_args = []
    assert run_mach([*mach_args, "cost", "estimate", "--preset", "sample", *flags]) == 0
    assert select.call_args.args[0][-2:] == ["-f", "fixture-task"]
    assert make_config.call_args.kwargs["check_push_size"] is False
    estimate.assert_called_once_with(None, config, mode, allow_cost_prompt=interactive)
    push.assert_not_called()


@pytest.mark.parametrize("tier1_only,with_estimate", [(False, "y"), (True, "n")])
def test_cost_estimate_can_preview_optimization(
    run_mach, monkeypatch, tier1_only, with_estimate
):
    task = SimpleNamespace(attributes={}, chunk_pattern="fixture-task")
    monkeypatch.setattr(
        fuzzy,
        "generate_tasks",
        Mock(return_value=SimpleNamespace(tasks={"fixture-task": task})),
    )
    monkeypatch.setattr(fuzzy, "fzf_bootstrap", Mock(return_value="fzf"))
    monkeypatch.setattr(
        fuzzy, "run_fzf", Mock(return_value=("query", ["fixture-task"]))
    )
    monkeypatch.setattr("tryselect.push.LARGE_PUSH_THRESHOLD", 0)
    push = Mock()
    monkeypatch.setattr(fuzzy, "push_to_try", push)
    estimate = Mock(return_value=0)
    monkeypatch.setattr("tryselect.costs.show_costs", estimate)

    mode = ["tier1-only"] if tier1_only else []
    assert (
        run_mach([
            "--no-interactive",
            "cost",
            "estimate",
            "--optimize-cost",
            *mode,
            "--with-estimate",
            with_estimate,
            "-q",
            "query",
        ])
        == 0
    )
    parameters, config, detail = estimate.call_args.args
    assert parameters is None
    assert config["parameters"]["try_task_config"]["tasks"] == ["fixture-task"]
    assert detail == with_estimate
    assert estimate.call_args.kwargs == {
        "allow_cost_prompt": False,
        "optimize": True,
        "tier1_only": tier1_only,
    }
    push.assert_not_called()


def test_cost_estimate_optimization_requires_an_estimate(run_mach, monkeypatch, capfd):
    bootstrap = Mock()
    monkeypatch.setattr(fuzzy, "fzf_bootstrap", bootstrap)
    assert (
        run_mach(["cost", "estimate", "--rates-only", "--optimize-cost", "-q", "query"])
        == 1
    )
    bootstrap.assert_not_called()
    assert (
        "--rates-only cannot be combined with --optimize-cost" in capfd.readouterr().err
    )


def test_standalone_cost_optimize_is_unavailable(run_mach, capfd):
    assert run_mach(["cost", "optimize"]) == 1
    assert "optimize" in capfd.readouterr().out


@pytest.mark.parametrize(
    "choices,can_optimize,scheduled,modes",
    [
        (["1"], True, ["keep-test-1"], ["tier1-only"]),
        (["wrong", "2"], True, ["drop-test-*", "keep-test-*"], []),
        (["1", "3", "2"], False, ["drop-test-*", "keep-test-*"], []),
        (["3", "3", "4"], True, None, []),
        (["4"], True, None, []),
        ([], True, None, []),
        (None, True, ["keep-test-1"], []),
        (None, True, ["keep-test-1"], ["tier1-only"]),
        (None, False, None, []),
    ],
)
def test_fuzzy_optimize_cost_choices(
    run_mach, monkeypatch, capfd, choices, can_optimize, scheduled, modes
):
    original = ["drop-test-*", "keep-test-*"]
    tasks = {
        label: SimpleNamespace(attributes={}, chunk_pattern=label) for label in original
    }
    monkeypatch.setattr(
        fuzzy, "generate_tasks", Mock(return_value=SimpleNamespace(tasks=tasks))
    )
    monkeypatch.setattr(fuzzy, "fzf_bootstrap", Mock(return_value="fzf"))
    monkeypatch.setattr(fuzzy, "run_fzf", Mock(return_value=("query", original)))
    monkeypatch.setattr(fuzzy, "check_working_directory", Mock())
    push = Mock(return_value=None)
    monkeypatch.setattr(fuzzy, "push_to_try", push)
    for stream in (sys.stdin, sys.__stdout__, sys.__stderr__):
        monkeypatch.setattr(stream, "isatty", lambda: True)
    monkeypatch.delenv("MOZ_AUTOMATION", raising=False)
    monkeypatch.setenv("TERM", "xterm")
    if can_optimize:
        monkeypatch.delenv("NO_COLOR", raising=False)
    else:
        monkeypatch.setenv("NO_COLOR", "1")
    automatic = choices is None
    responses = iter(choices or [])
    prompts = []

    def answer(prompt):
        assert not automatic
        push.assert_not_called()
        prompts.append(prompt)
        try:
            return next(responses)
        except StopIteration:
            raise EOFError from None

    def estimate(
        parameters,
        config,
        details,
        *,
        before_push,
        show_estimates,
        continue_after_estimate,
        accept_optimization,
        tier1_only,
    ):
        assert before_push and details == "n"
        assert not show_estimates
        assert not continue_after_estimate
        assert accept_optimization is automatic
        assert tier1_only == ("tier1-only" in modes)
        assert fuzzy.task_labels_from_try_config(config) == original
        suggestion = (
            (["keep-test-1"], [("drop-test-1", 2, "Separate subsystem.")])
            if can_optimize
            else None
        )
        monkeypatch.setattr(sys.stdout, "isatty", lambda: True)
        return choose_cost_optimization(config, suggestion, accept=accept_optimization)

    monkeypatch.setattr("builtins.input", answer)
    monkeypatch.setattr("tryselect.costs.show_costs", estimate)
    args = ["try", "fuzzy"]
    for mode in modes or ["standard"]:
        args.append("--optimize-cost")
        if mode != "standard":
            args.append(mode)
    if automatic:
        args = ["--no-interactive", *args, "-y"]
    assert run_mach([*args, "-q", "query"]) == (1 if scheduled is None else 0)
    captured = capfd.readouterr()
    output = captured.out
    if automatic:
        assert not prompts
        assert "1. Continue with optimization" not in output
        if can_optimize:
            assert "Dropping 1 of the selected jobs" in output
            assert (
                fuzzy.task_labels_from_try_config(
                    push.call_args.kwargs["try_task_config"]
                )
                == scheduled
            )
        else:
            assert "Cost optimization unavailable. Try push canceled." in captured.err
            push.assert_not_called()
        return
    assert "1. Continue with optimization" in output
    assert (
        "2. Continue without optimization\n3. See details\n4. Exit without pushing"
        in output
    )
    assert "Task cost breakdown" not in output
    assert "$0.15" not in output
    assert output.count("Jobs that would be dropped") == int(
        "3" in choices and can_optimize
    )
    if "3" in choices:
        assert output.count("(already shown)") == 1
        assert (
            prompts[choices.index("3") + 1]
            == "Enter 1 (optimize), 2 (without optimization), or 4 (exit): "
        )
        if can_optimize:
            assert "\x1b[9m3. See details\x1b[29m (already shown)" in output
            assert "drop-test-1" in output
            assert "Tier 2. Separate subsystem." in output
            assert "keep-test-1" not in output
        else:
            assert "3. See details (already shown)" in output
            assert "\x1b[9m" not in output
    if scheduled is None:
        push.assert_not_called()
        return
    push.assert_called_once()
    assert (
        fuzzy.task_labels_from_try_config(push.call_args.kwargs["try_task_config"])
        == scheduled
    )


@pytest.mark.parametrize(
    "flags,choices,selection",
    [
        ([], ["3", "2"], ["drop-test-1", "keep-test-1"]),
        ([], ["1", "3", "1"], ["keep-test-1"]),
        ([], ["5"], ["keep-test-1"]),
        ([], ["4"], None),
        (["--yes"], [], ["drop-test-1", "keep-test-1"]),
        (["-y"], [], ["drop-test-1", "keep-test-1"]),
        (["--optimize-cost", "--yes"], [], ["keep-test-1"]),
    ],
)
def test_show_estimates_pre_push_menu(
    run_mach, monkeypatch, capfd, flags, choices, selection
):
    pool = "gecko-t/linux"
    tasks = {
        label: SimpleNamespace(
            label=label,
            attributes={},
            chunk_pattern=label,
            task={"provisionerId": "gecko-t", "workerType": "linux"},
        )
        for label in ["drop-test-1", "keep-test-1"]
    }
    graph = TaskGraph(tasks, Graph(set(tasks), set()))
    generator = SimpleNamespace(
        target_task_graph=graph,
        target_task_set=graph,
        morphed_task_graph=graph,
        label_to_taskid={label: label for label in tasks},
    )
    generate = Mock(return_value=generator)
    monkeypatch.setattr("taskgraph.generator.TaskGraphGenerator", generate)
    monkeypatch.setattr(fuzzy, "generate_tasks", Mock(return_value=graph))
    monkeypatch.setattr(fuzzy, "fzf_bootstrap", Mock(return_value="fzf"))
    monkeypatch.setattr(fuzzy, "run_fzf", Mock(return_value=("query", list(tasks))))
    monkeypatch.setattr(fuzzy, "check_working_directory", Mock())
    push = Mock(return_value=None)
    monkeypatch.setattr(fuzzy, "push_to_try", push)

    price_day = datetime(2026, 12, 7, tzinfo=timezone.utc).date()
    bundle = {
        "schema_version": 1,
        "worker_pools": {
            "date": price_day.isoformat(),
            "pools": {
                pool: {
                    "provider_id": "fxci-level1-gcp",
                    "instance_types": ["c3d-standard-8"],
                }
            },
        },
        "spot": {
            "date": price_day.isoformat(),
            "weekly_csv": "Provider,Instance type,Average USD/hour\nGCP,c3d-standard-8,0.30\n",
        },
    }
    snapshot = SimpleNamespace(json=lambda **_: bundle)
    reference = Mock(return_value=(price_day, snapshot))
    monkeypatch.setattr(costs, "reference_file", reference)
    monkeypatch.setattr(costs, "estimated_disk_rates", lambda *_: {})
    durations = Mock(return_value=(price_day, dict.fromkeys(tasks, 3600), {}))
    monkeypatch.setattr(costs, "task_durations", durations)
    optimize = Mock(
        return_value=(["keep-test-1"], [("drop-test-1", 2, "Outside Autoland.")])
    )
    monkeypatch.setattr(costs, "show_optimization", optimize)

    for stream in (sys.stdin, sys.__stdout__, sys.__stderr__):
        monkeypatch.setattr(stream, "isatty", lambda: True)
    monkeypatch.delenv("MOZ_AUTOMATION", raising=False)
    answers = iter(choices)

    def answer(_):
        push.assert_not_called()
        return next(answers)

    monkeypatch.setattr("builtins.input", answer)
    mach_flags = [] if choices else ["--no-interactive"]
    assert run_mach([
        *mach_flags,
        "try",
        "fuzzy",
        "--show-estimates",
        *flags,
        "-q",
        "query",
    ]) == (0 if selection is not None else 1)
    output = capfd.readouterr().out
    assert "Best effort cost estimate — $0.60" in output
    assert "Best effort elapsed time estimate" in output
    assert ("1. Review cost optimization" in output) == bool(choices)
    if choices:
        assert "3. See details" in output.splitlines()
        assert "5. Optimize for cost and push" in output
    generate.assert_called_once()
    durations.assert_called_once()
    reference.assert_called_once_with(ESTIMATE_DATASET, ESTIMATE_FILENAME)
    first = choices[0] if choices else None
    direct_optimization = first == "5" or "--optimize-cost" in flags
    if first == "1" or direct_optimization:
        optimize.assert_called_once()
    else:
        optimize.assert_not_called()
    assert ("Jobs that would be dropped" in output) == (first == "1")
    if direct_optimization:
        assert "Applying cost optimization" in output
        assert "1. Continue with optimization" not in output
    assert ("Task breakdown" in output) == (first == "3")
    if selection is None:
        push.assert_not_called()
    else:
        push.assert_called_once()
        assert (
            fuzzy.task_labels_from_try_config(push.call_args.kwargs["try_task_config"])
            == selection
        )


def test_show_estimates_requires_an_interactive_push(run_mach, monkeypatch, capfd):
    bootstrap = Mock()
    monkeypatch.setattr(fuzzy, "fzf_bootstrap", bootstrap)
    assert (
        run_mach([
            "--no-interactive",
            "try",
            "fuzzy",
            "--show-estimates",
            "-q",
            "query",
        ])
        == 1
    )
    bootstrap.assert_not_called()
    assert "--show-estimates requires an interactive Try push" in capfd.readouterr().err


def test_fuzzy_optimize_cost_requires_interactive_push(run_mach, monkeypatch, capfd):
    bootstrap = Mock()
    monkeypatch.setattr(fuzzy, "fzf_bootstrap", bootstrap)
    assert (
        run_mach(["--no-interactive", "try", "fuzzy", "--optimize-cost", "-q", "query"])
        == 1
    )
    bootstrap.assert_not_called()
    assert "--optimize-cost requires an interactive Try push." in capfd.readouterr().err


if __name__ == "__main__":
    mozunit.main()
