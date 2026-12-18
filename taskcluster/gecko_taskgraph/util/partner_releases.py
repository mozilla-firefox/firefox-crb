# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

from taskgraph.util.taskcluster import (
    get_artifact,
    get_task_definition,
    state_task,
)

from gecko_taskgraph.util.partners import (
    get_partner_config_entries,
    should_publish_partner,
)

PARTNER_PUSH_KIND = "release-partner-beetmover-push-to-release"
PARTNER_BEETMOVER_KINDS = (
    "release-partner-repack-beetmover",
    "release-partner-attribution-beetmover",
)


def partner_push_labels(release_type):
    """Return the tasks an off-cycle push must rebuild for this channel."""
    labels = {"firefox-partner-push-to-release"}
    if release_type in ("beta", "release"):
        labels.update({
            "release-partner-repack-bouncer-sub-firefox",
            "release-partner-bouncer-check-firefox",
            "release-partner-bouncer-aliases-firefox",
        })
    return labels


def _partners_needing_uploads(partner_config):
    """Index published builds whose upload IDs have yet to be resolved."""
    return {
        (kind, partner, subpartner): entry
        for kind, partner, subpartner, entry in get_partner_config_entries(
            partner_config
        )
        if kind in ("release-partner-repack", "release-partner-attribution")
        and should_publish_partner(entry)
        and not entry.get("upload_tasks")
    }


def _matching_partner_uploads(kind, payload, entries):
    """Yield the selected builds uploaded by a single Beetmover task."""
    for artifact in payload.get("upstreamArtifacts", []):
        path = artifact.get("locale", "").split("/")
        if len(path) < 6 or path[0] != "partner-repacks":
            continue
        key = (kind.removesuffix("-beetmover"), path[1], path[2])
        entry = entries.get(key)
        if entry and path[3] == f"v{entry['build_number']}":
            yield key


def filter_partner_upload_dependencies(config, dependencies):
    """Keep upload labels only for selected builds without a saved task ID."""
    entries = _partners_needing_uploads(config.params["release_partner_config"] or {})
    for name, label in list(dependencies.items()):
        task = config.kind_dependencies_tasks.get(label)
        if not task or task.kind not in PARTNER_BEETMOVER_KINDS:
            continue
        if not entries or not any(
            _matching_partner_uploads(task.kind, task.task["payload"], entries)
        ):
            del dependencies[name]


def record_partner_upload_tasks(partner_config, graph, label_to_taskid):
    """Associate published config entries with the uploads actually scheduled by a graph."""
    entries = _partners_needing_uploads(partner_config)
    found = {key: set() for key in entries}
    for label, task in graph.items():
        if task["kind"] not in PARTNER_BEETMOVER_KINDS:
            continue
        for key in _matching_partner_uploads(
            task["kind"], task["task"]["payload"], entries
        ):
            if label not in label_to_taskid:
                raise ValueError(
                    f"Partner upload {label} was not scheduled in its supplied graph"
                )
            found[key].add(label_to_taskid[label])
    for key, entry in entries.items():
        if not found[key]:
            raise ValueError(
                f"No supplied uploads for {key[1]}/{key[2]} build {entry['build_number']}"
            )
        entry["upload_tasks"] = sorted(found[key])


def get_partner_upload_tasks(partner_config, *, require_uploads=False):
    """Collect the upload IDs recorded for published partner entries."""
    task_ids = set()
    for kind, partner, subpartner, entry in get_partner_config_entries(partner_config):
        if kind not in (
            "release-partner-repack",
            "release-partner-attribution",
        ) or not should_publish_partner(entry):
            continue
        uploads = entry.get("upload_tasks")
        if require_uploads and (
            not isinstance(uploads, list)
            or not uploads
            or not all(isinstance(task_id, str) and task_id for task_id in uploads)
        ):
            raise ValueError(f"No supplied uploads for {partner}/{subpartner}")
        if uploads:
            task_ids.update(uploads)
    return sorted(task_ids)


def find_completed_release_push(previous_graph_ids, parameters):
    """Find a completed regular Firefox push in the graphs chosen by the caller."""
    for graph_id in previous_graph_ids:
        action = get_task_definition(graph_id).get("extra", {}).get("action", {})
        flavor = (
            action.get("context", {}).get("input", {}).get("release_promotion_flavor")
        )
        if action.get("name") != "release-promotion" or flavor not in (
            "push_firefox",
            "ship_firefox",
        ):
            continue
        previous = get_artifact(graph_id, "public/parameters.yml")
        if any(
            previous.get(key) != parameters[key]
            for key in ("project", "head_rev", "version", "build_number")
        ):
            continue
        labels = get_artifact(graph_id, "public/label-to-taskid.json")
        task_id = labels.get("firefox-push-to-release")
        if not task_id or state_task(task_id) != "completed":
            continue
        payload = get_task_definition(task_id).get("payload", {})
        if all((
            payload.get("product") == "firefox",
            payload.get("version") == parameters["version"],
            payload.get("build_number") == parameters["build_number"],
        )):
            return task_id
    return None
