# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import importlib.util
import sys
from copy import deepcopy
from pathlib import Path
from types import SimpleNamespace

import pytest
from mozunit import main

from gecko_taskgraph import GECKO

SCRIPT = Path(GECKO, "taskcluster/scripts/release/off-cycle-partner-respin.py")
KIND = "release-partner-repack"
IDENTITY = {"project": "try", "version": "162.0b3", "build_number": 2}


@pytest.fixture
def script():
    spec = importlib.util.spec_from_file_location("off_cycle_partner_respin", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.parametrize(
    "revision, build_number, expected",
    [(None, None, "new"), (None, 1, "old"), ("old", None, "old")],
)
def test_find_release(script, mocker, revision, build_number, expected):
    response = mocker.patch.object(script.requests, "get").return_value
    response.json.return_value = [
        {"build_number": 2, "revision": "new"},
        {"build_number": 1, "revision": "old"},
    ]
    args = SimpleNamespace(
        branch="try", version="162.0b3", revision=revision, build_number=build_number
    )
    assert script.find_release(args)["revision"] == expected


@pytest.mark.parametrize(
    "revision, build_number, error",
    [
        (
            None,
            None,
            "Multiple ShipIt releases match Firefox 162.0b3 build 2. "
            "Select a release with --revision",
        ),
        (None, 3, "No ShipIt release found for Firefox 162.0b3 build 3 on try"),
        ("missing", None, "No ShipIt release found for Firefox 162.0b3 on try"),
    ],
)
def test_find_release_requires_one_match(script, mocker, revision, build_number, error):
    response = mocker.patch.object(script.requests, "get").return_value
    response.json.return_value = [
        {"build_number": 2, "revision": "a"},
        {"build_number": 2, "revision": "b"},
    ]
    args = SimpleNamespace(
        branch="try", version="162.0b3", revision=revision, build_number=build_number
    )
    with pytest.raises(ValueError) as exc:
        script.find_release(args)
    assert str(exc.value) == error


def submitted_phases(names):
    return [
        {"name": f"{name}_firefox", "submitted": True, "actionTaskId": name}
        for name in names
    ]


@pytest.fixture
def release(monkeypatch, script):
    entry = {
        "build_number": 42,
        "locales": ["en-US"],
        "platforms": ["win32-shippable"],
        "upload_to_candidates": "true",
        "publish_to_releases": "true",
        "upload_tasks": ["respin-upload"],
    }

    actions = {
        "promote": {
            "release_promotion_flavor": "promote_firefox",
            "previous_graph_ids": ["decision"],
            "next_version": "162.0b4",
        },
        "ship": {
            "release_promotion_flavor": "ship_firefox",
            "previous_graph_ids": ["decision"],
            "next_version": "162.0b4",
        },
        "older": {"release_promotion_flavor": script.PROMOTE_PARTNER},
        "respin": {"release_promotion_flavor": script.PROMOTE_PARTNER},
        "wrong": {"release_promotion_flavor": script.PROMOTE_PARTNER},
    }
    monkeypatch.setattr(script, "action_input", actions.__getitem__)
    parameters = IDENTITY | {
        "head_rev": "rev",
        "level": "1",
        "release_type": "beta",
        "release_product": "firefox",
    }
    artifacts = {
        ("decision", "public/actions.json"): {
            "actions": [
                {
                    "name": "release-promotion",
                    "schema": {
                        "properties": {
                            "release_partner_config": {
                                "properties": {
                                    KIND: {"x-resolves-platforms-and-locales": True}
                                }
                            },
                            "release_promotion_flavor": {
                                "enum": [
                                    script.PROMOTE_PARTNER,
                                    "push_firefox_partner",
                                ]
                            },
                        }
                    },
                }
            ]
        },
        ("promote", "public/parameters.yml"): parameters
        | {
            "release_partner_config": {
                KIND: {"example": {"one": entry | {"build_number": 1}}}
            }
        },
        ("respin", "public/parameters.yml"): parameters
        | {"release_partner_config": {KIND: {"acme": {"one": entry}}}},
        ("ship", "public/parameters.yml"): parameters,
        ("older", "public/parameters.yml"): parameters
        | {
            "release_partner_config": {
                KIND: {
                    "acme": {"one": entry | {"build_number": 41}, "two": entry},
                    "other": {"one": entry},
                }
            }
        },
        ("wrong", "public/parameters.yml"): parameters | {"head_rev": "other"},
    }
    monkeypatch.setattr(script, "get_artifact", lambda *args: deepcopy(artifacts[args]))

    return IDENTITY | {
        "revision": "rev",
        "phases": submitted_phases(["promote", "push"]),
    }


def options(**kwargs):
    return SimpleNamespace(
        **(
            {
                "phase": "promote",
                "partner": None,
                "subpartner": None,
                "respin": [],
            }
            | kwargs
        )
    )


@pytest.mark.parametrize(
    "phases, source",
    [
        (["promote"], "promote"),
        (["promote", "push", "ship"], "promote"),
        (["ship"], "ship"),
    ],
)
def test_promote_emits_incomplete_partner_config(
    script, release, monkeypatch, phases, source
):
    monkeypatch.delenv("GITHUB_API_TOKEN", raising=False)
    release["phases"] = submitted_phases(phases)
    payload = script.build_payload(options(partner="acme", subpartner="one"), release)
    number = payload["release_partner_config"][KIND]["acme"]["one"]["build_number"]
    assert type(number) is int and number > 2
    assert payload == {
        "release_promotion_flavor": "promote_firefox_partner_repack",
        "version": "162.0b3",
        "build_number": 2,
        "next_version": "162.0b4",
        "previous_graph_ids": ["decision", source],
        "release_partner_config": {KIND: {"acme": {"one": {"build_number": number}}}},
    }


@pytest.mark.parametrize(
    "phases, push, graphs",
    [
        (["promote", "push"], "push", ["decision", "promote", "push", "respin"]),
        (
            ["promote", "push", "ship"],
            "push",
            ["decision", "promote", "push", "respin"],
        ),
        (["promote", "ship"], "ship", ["decision", "promote", "ship", "respin"]),
        (["ship"], "ship", ["decision", "ship", "respin"]),
    ],
)
def test_post_push_publishes_only_the_respin(
    script, release, mocker, phases, push, graphs
):
    release["phases"] = submitted_phases(phases)
    find = mocker.patch.object(
        script, "find_completed_release_push", return_value="beetmover"
    )
    payload = script.build_payload(
        options(phase="post-push", respin=["respin"]), release
    )
    find.assert_called_once_with([push], IDENTITY | {"head_rev": "rev"})
    assert payload == {
        "release_promotion_flavor": "push_firefox_partner",
        "version": "162.0b3",
        "build_number": 2,
        "next_version": "162.0b4",
        "previous_graph_ids": graphs,
        "release_partner_config": {
            KIND: {
                "acme": {
                    "one": {
                        "graph_id": "respin",
                        "build_number": 42,
                        "locales": ["en-US"],
                        "platforms": ["win32-shippable"],
                        "upload_to_candidates": "true",
                        "publish_to_releases": "true",
                    }
                }
            }
        },
    }


def test_post_push_combines_selected_respins(script, release, mocker):
    from gecko_taskgraph.actions import release_promotion

    mocker.patch.object(script, "find_completed_release_push", return_value="beetmover")
    payload = script.build_payload(
        options(phase="post-push", respin=["older", "respin"], partner="acme"),
        release,
    )
    builds = payload["release_partner_config"][KIND]
    assert list(builds) == ["acme"]
    assert builds["acme"]["one"]["graph_id"] == "respin"
    assert builds["acme"]["one"]["build_number"] == 42
    assert builds["acme"]["two"]["graph_id"] == "older"

    mocker.patch.object(
        release_promotion, "get_artifact", side_effect=script.get_artifact
    )
    selected = release_promotion.get_previous_partner_config(
        payload["previous_graph_ids"],
        IDENTITY | {"head_rev": "rev"},
        explicit_config=payload["release_partner_config"],
    )
    assert selected[KIND]["acme"]["one"]["upload_tasks"] == ["respin-upload"]


@pytest.mark.parametrize("submitted", [True, False])
def test_post_push_requires_shipit_push(script, release, mocker, submitted):
    find = mocker.patch.object(script, "find_completed_release_push", return_value=None)
    release["phases"][1]["submitted"] = submitted
    error = (
        "completed regular Firefox push" if submitted else "ShipIt has not submitted"
    )
    with pytest.raises(ValueError, match=error):
        script.build_payload(options(phase="post-push", respin=["respin"]), release)
    if not submitted:
        find.assert_not_called()


def test_post_push_rejects_graph_from_another_release(script, release, mocker):
    mocker.patch.object(script, "find_completed_release_push", return_value="beetmover")
    with pytest.raises(ValueError, match="belongs to a different release"):
        script.build_payload(options(phase="post-push", respin=["wrong"]), release)


@pytest.mark.parametrize(
    "args, expected_branch",
    [
        ([], "try"),
        (["--branch", "try"], "try"),
        (["--branch", "Try"], "try"),
        (["--branch", "beta"], "releases/mozilla-beta"),
        (["--branch", "Beta"], "releases/mozilla-beta"),
        (["-b", "release"], "releases/mozilla-release"),
        (["--branch", "esr140"], "releases/mozilla-esr140"),
    ],
)
def test_cli_selects_shipit_environment(
    script, release, monkeypatch, mocker, args, expected_branch
):
    get = mocker.patch.object(script.requests, "get")
    get.return_value.json.return_value = [release]
    argv = [str(SCRIPT), "-v", "162.0b3", "-p", "acme", "--subpartner", "one", *args]
    monkeypatch.setattr(sys, "argv", argv)
    script.main()

    shipit = script.SHIPIT_STAGING if expected_branch == "try" else script.SHIPIT
    assert get.call_args.args == (f"{shipit}/releases",)
    assert get.call_args.kwargs["params"]["branch"] == expected_branch


@pytest.mark.parametrize(
    "args",
    [
        ["--phase", "push", "--respin", "respin"],
        ["--phase", "ship", "--respin", "respin"],
        ["--phase", "post-push", "--respin", "respin", "--push", "push"],
    ],
)
def test_cli_rejects_regular_release_options(script, monkeypatch, mocker, args):
    lookup = mocker.patch.object(script, "find_release")
    monkeypatch.setattr(sys, "argv", [str(SCRIPT), "-v", "162.0b3", *args])
    with pytest.raises(SystemExit) as exc:
        script.main()
    assert exc.value.code == 2
    lookup.assert_not_called()


if __name__ == "__main__":
    main()
