#!/usr/bin/env python3
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

r"""Generate YAML for a Firefox partner repack on an existing ShipIt release.

Run these commands from your Firefox checkout. Submit each YAML payload
using the Release Promotion action in Treeherder.

After Firefox promotion, prepare a repack on Try. The action uses the
partner manifest's platforms and locales.

    ./mach python --virtualenv taskgraph -- \
        taskcluster/scripts/release/off-cycle-partner-respin.py \
        --version 162.0b3 --partner sample-configs --subpartner public-001

Save the promote_partner_repack task ID from Treeherder. Once the regular
Firefox push completes, use that ID to publish the repack if the push
didn't already include it.

    ./mach python --virtualenv taskgraph -- \
        taskcluster/scripts/release/off-cycle-partner-respin.py \
        --version 162.0b3 --phase post-push --respin TASK_ID

Use the same release arguments for both steps. Run the regular Firefox
Push and Ship phases in ShipIt.
"""

import argparse
import sys
from collections import defaultdict
from datetime import datetime, timezone

import requests
import yaml
from gecko_taskgraph.util.partner_releases import find_completed_release_push
from gecko_taskgraph.util.partners import (
    get_partner_config_entries,
    get_partner_config_subset,
    merge_partner_configs,
)
from taskcluster.exceptions import TaskclusterRestFailure
from taskgraph.util.taskcluster import get_artifact, get_task_definition

REPACK_KIND = "release-partner-repack"
PROMOTE_PARTNER = "promote_firefox_partner_repack"
PUSH_PARTNER = "push_firefox_partner"
SHIPIT = "https://shipit-api.mozilla-releng.net"
SHIPIT_STAGING = "https://api.shipit.staging.mozilla-releng.net"


def find_release(args):
    branch = args.branch.lower()
    if branch == "try":
        shipit = SHIPIT_STAGING
    else:
        shipit = SHIPIT
        branch = f"releases/mozilla-{branch}"
    response = requests.get(
        f"{shipit}/releases",
        params={
            "product": "firefox",
            "branch": branch,
            "version": args.version,
            "status": "scheduled,shipped",
        },
        timeout=10,
    )
    response.raise_for_status()

    releases_by_build = defaultdict(list)
    for release in response.json():
        if args.revision is not None and release["revision"] != args.revision:
            continue
        releases_by_build[release["build_number"]].append(release)

    build_number = args.build_number
    if build_number is None:
        build_number = max(releases_by_build, default=None)

    matches = releases_by_build.get(build_number, [])
    if not matches:
        build = f" build {build_number}" if build_number is not None else ""
        raise ValueError(
            f"No ShipIt release found for Firefox {args.version}{build} on {branch}"
        )
    if len(matches) > 1:
        raise ValueError(
            f"Multiple ShipIt releases match Firefox {args.version} build {build_number}. "
            "Select a release with --revision"
        )
    return matches[0]


def action_input(graph_id):
    """Return the input to the Release Promotion action that created the graph."""
    action = get_task_definition(graph_id).get("extra", {}).get("action", {})
    if action.get("name") != "release-promotion":
        raise ValueError(f"{graph_id} is not a Release Promotion action task")
    return action["context"]["input"]


def get_respin_config(graph_ids, identity):
    """Merge the selected partner repacks, keeping each entry's source graph."""
    configs = []
    for graph_id in graph_ids:
        if action_input(graph_id)["release_promotion_flavor"] != PROMOTE_PARTNER:
            raise ValueError(f"{graph_id} is not a partner repack promotion")
        respin = get_artifact(graph_id, "public/parameters.yml")
        if any(respin[key] != value for key, value in identity.items()):
            raise ValueError(
                f"Partner promotion {graph_id} belongs to a different release"
            )
        config = get_partner_config_subset(
            respin["release_partner_config"], kinds=[REPACK_KIND]
        )
        for _, _, _, entry in get_partner_config_entries(config):
            entry.pop("upload_tasks", None)
            entry["graph_id"] = graph_id
        configs.append(config)
    return merge_partner_configs(configs)


def build_payload(args, release):
    phases = {
        phase["name"]: phase["actionTaskId"]
        for phase in release["phases"]
        if phase["submitted"] and phase["actionTaskId"]
    }
    promotion = (
        phases.get("promote_firefox_rc")
        or phases.get("promote_firefox")
        or phases.get("ship_firefox")
    )
    if not promotion:
        raise ValueError(
            "ShipIt has not submitted a Firefox promotion for this release"
        )

    base_input = action_input(promotion)
    base_graphs = base_input["previous_graph_ids"] + [promotion]
    decision = base_graphs[0]
    parameters = get_artifact(promotion, "public/parameters.yml")
    identity = {
        "project": release["project"],
        "head_rev": release["revision"],
        "version": release["version"],
        "build_number": release["build_number"],
    }
    if any(parameters[key] != value for key, value in identity.items()):
        raise ValueError(
            f"Promotion {promotion} does not match the selected ShipIt release"
        )

    actions = get_artifact(decision, "public/actions.json")
    action_properties = next(
        (
            action["schema"]["properties"]
            for action in actions["actions"]
            if action["name"] == "release-promotion"
        ),
        {},
    )
    flavors = action_properties.get("release_promotion_flavor", {}).get("enum", ())
    flavor = {"promote": PROMOTE_PARTNER, "post-push": PUSH_PARTNER}[args.phase]
    if flavor not in flavors:
        raise ValueError(f"Decision {decision} does not support {flavor}")

    config_schema = action_properties.get("release_partner_config", {})
    repack_schema = config_schema.get("properties", {}).get(REPACK_KIND)
    payload = {
        "release_promotion_flavor": flavor,
        "version": release["version"],
        "build_number": release["build_number"],
        "previous_graph_ids": base_graphs,
    }
    if next_version := base_input.get("next_version"):
        payload["next_version"] = next_version

    if args.phase == "promote":
        # Check backwards-compatibility flag
        if not repack_schema or not repack_schema.get(
            "x-resolves-platforms-and-locales"
        ):
            raise ValueError(
                f"Decision {decision} cannot resolve repack platforms and locales. "
                "Use the old respin script if this release supports "
                "release_partner_build_number. Otherwise, supply the full "
                "release_partner_config in Treeherder."
            )
        if PUSH_PARTNER not in flavors:
            raise ValueError(
                f"Decision {decision} does not support off-cycle partner publication"
            )
        partner_build_number = int(datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S"))
        payload["release_partner_config"] = {
            REPACK_KIND: {
                args.partner: {args.subpartner: {"build_number": partner_build_number}}
            }
        }
        return payload

    regular_push = phases.get("push_firefox") or phases.get("ship_firefox")
    if not regular_push:
        raise ValueError(
            "ShipIt has not submitted a regular Firefox push for this release"
        )
    if not find_completed_release_push([regular_push], identity):
        raise ValueError(
            "A completed regular Firefox push is required for --phase post-push"
        )

    respin_ids = list(dict.fromkeys(args.respin))
    config = get_respin_config(respin_ids, identity)
    publishable = {
        partner
        for _, partner, _, entry in get_partner_config_entries(config)
        if entry.get("publish_to_releases")
    }
    if not publishable:
        raise ValueError(
            "The supplied respins contain no repacks marked publish_to_releases"
        )
    partners = [args.partner] if args.partner and args.partner != "all" else []
    if partners and args.partner not in publishable:
        raise ValueError(
            f"No publishable repack for {args.partner} in the supplied respins"
        )

    previous_graph_ids = []
    for graph_id in base_graphs + [regular_push] + respin_ids:
        if graph_id not in previous_graph_ids:
            previous_graph_ids.append(graph_id)

    payload["previous_graph_ids"] = previous_graph_ids
    if repack_schema is None:
        payload["release_partners"] = partners or sorted(publishable)
    else:
        payload["release_partner_config"] = get_partner_config_subset(config, partners)
    return payload


def main():
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    release_args = parser.add_argument_group("ShipIt release")
    release_args.add_argument(
        "-v",
        "--version",
        required=True,
        help="Firefox version, e.g. 162.0b3 (required)",
    )
    release_args.add_argument(
        "-b",
        "--branch",
        default="try",
        help=(
            "Defaults to try. For production use beta, release, esr140, etc. "
            "This also switches which ShipIt (prod vs staging) to use."
        ),
    )
    release_args.add_argument(
        "--revision",
        help=(
            "Full revision hash to distinguish releases with the same "
            "version and build number."
        ),
    )
    release_args.add_argument(
        "--build-number",
        type=int,
        help="Firefox build number. Defaults to the highest match.",
    )

    repack_args = parser.add_argument_group("Partner repack")
    repack_args.add_argument(
        "--phase",
        choices=("promote", "post-push"),
        default="promote",
        help=(
            "promote (default) uploads the repack to candidates. "
            "post-push publishes selected repacks after the regular Firefox push."
        ),
    )
    repack_args.add_argument(
        "-p",
        "--partner",
        help=(
            "Required for promote. For post-push, use this to limit "
            "publication to one partner."
        ),
    )
    repack_args.add_argument(
        "--subpartner", help="Required for promote. Omit for post-push."
    )
    repack_args.add_argument(
        "--respin",
        action="append",
        default=[],
        metavar="TASK_ID",
        help=(
            "Required for post-push. Use the promote_partner_repack task ID "
            "from Treeherder. Repeat --respin for multiple repacks. If you "
            "respun a subpartner more than once, pass only the ID you want "
            "to publish."
        ),
    )
    args = parser.parse_args()
    if args.phase == "promote":
        if args.respin:
            parser.error("--respin requires --phase post-push")
        if not args.partner or not args.subpartner or args.partner == "all":
            parser.error("Promotion requires --partner and --subpartner")
        if "/" in args.partner or "/" in args.subpartner:
            parser.error("--partner and --subpartner must be separate names")
    else:
        if not args.respin:
            parser.error("--phase post-push requires --respin")
        if args.subpartner:
            parser.error("--subpartner is only used during promotion")

    try:
        release = find_release(args)
        payload = build_payload(args, release)
    except (
        OSError,
        ValueError,
        RuntimeError,
        TaskclusterRestFailure,
        requests.RequestException,
    ) as exc:
        parser.exit(1, f"Error: {exc}\n")
    yaml.safe_dump(payload, sys.stdout, sort_keys=False)
    print(
        "Submit via Treeherder → Release Promotion at "
        f"https://treeherder.mozilla.org/jobs?repo={release['project']}&revision={release['revision']}",
        file=sys.stderr,
    )


if __name__ == "__main__":
    main()
