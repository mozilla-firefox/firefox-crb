# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

from __future__ import annotations

from dataclasses import dataclass

from mozfile import json

DIRECTIONS = ("", "input", "output")
LIST_FILE_STYLES = ("linkerlist", "filelist", "list", "response")
INPUT_DISCOVERY = ("", "runner", "tool", "untracked")
OUTPUT_ROLES = ("primary", "import_library", "pdb", "map", "lto_dir")


@dataclass(frozen=True)
class RootedPath:
    root: str
    path: str

    def to_dict(self):
        return {"root": self.root, "path": self.path}

    @classmethod
    def from_dict(cls, data):
        return cls(data["root"], data["path"])


@dataclass(frozen=True)
class Arg:
    # The whole argument when path is None.
    text: str = ""
    # Text before and after the path.
    prefix: str = ""
    path: RootedPath | None = None
    suffix: str = ""
    # "input", "output", or "" when the path is neither.
    direction: str = ""

    def __post_init__(self):
        if self.direction not in DIRECTIONS:
            raise ValueError(f"unknown direction {self.direction!r}")
        if self.path is None:
            if self.prefix or self.suffix or self.direction:
                raise ValueError("prefix, suffix and direction need a path")
        elif self.text:
            raise ValueError("an Arg has either text or a path")

    def to_dict(self):
        data = {"kind": "arg"}
        if self.path is None:
            data["text"] = self.text
        else:
            data["path"] = self.path.to_dict()
            for key in ("prefix", "suffix", "direction"):
                if value := getattr(self, key):
                    data[key] = value
        return data

    @classmethod
    def from_dict(cls, data):
        path = data.get("path")
        return cls(
            text=data.get("text", ""),
            prefix=data.get("prefix", ""),
            path=RootedPath.from_dict(path) if path else None,
            suffix=data.get("suffix", ""),
            direction=data.get("direction", ""),
        )


@dataclass(frozen=True)
class ArgGroup:
    # The subst or moz.build variable the values come from, such as CXX.
    name: str
    # Arg, ArgGroup, InvocationParam or ListFile
    args: tuple

    def to_dict(self):
        return {
            "kind": "group",
            "name": self.name,
            "args": [a.to_dict() for a in self.args],
        }

    @classmethod
    def from_dict(cls, data):
        return cls(data["name"], _step_args(data["args"]))


@dataclass(frozen=True)
class InvocationParam:
    name: str
    # None when the value has to be given at run time.
    default: str | None = None

    def to_dict(self):
        data = {"kind": "param", "name": self.name}
        if self.default is not None:
            data["default"] = self.default
        return data

    @classmethod
    def from_dict(cls, data):
        return cls(data["name"], data.get("default"))


@dataclass(frozen=True)
class ListFile:
    path: RootedPath
    style: str
    # Arg
    contents: tuple
    # None when the entries are absolute.
    relative_to: RootedPath | None = None

    def __post_init__(self):
        if self.style not in LIST_FILE_STYLES:
            raise ValueError(f"unknown list file style {self.style!r}")

    def to_dict(self):
        data = {
            "kind": "list_file",
            "path": self.path.to_dict(),
            "style": self.style,
            "contents": [a.to_dict() for a in self.contents],
        }
        if self.relative_to is not None:
            data["relative_to"] = self.relative_to.to_dict()
        return data

    @classmethod
    def from_dict(cls, data):
        relative_to = data.get("relative_to")
        return cls(
            RootedPath.from_dict(data["path"]),
            data["style"],
            tuple(Arg.from_dict(a) for a in data["contents"]),
            RootedPath.from_dict(relative_to) if relative_to else None,
        )


_STEP_ARGS = {
    "arg": Arg,
    "group": ArgGroup,
    "param": InvocationParam,
    "list_file": ListFile,
}


def _step_args(data):
    return tuple(_STEP_ARGS[a["kind"]].from_dict(a) for a in data)


@dataclass(frozen=True)
class Step:
    # A tool with its fixed arguments.
    executable: ArgGroup | None = None
    # Or a Python module whose main(argv) returns the exit status.
    module: str = ""
    # Arg, ArgGroup, InvocationParam or ListFile
    args: tuple = ()
    # Run a module step with python -m even when it is the only one.
    fresh_process: bool = False

    def __post_init__(self):
        if (self.executable is None) == (not self.module):
            raise ValueError("a Step has either an executable or a module")
        for arg in self.args:
            if not isinstance(arg, tuple(_STEP_ARGS.values())):
                raise ValueError(f"unsupported Step argument {arg!r}")

    def to_dict(self):
        data = {"args": [a.to_dict() for a in self.args]}
        if self.executable is not None:
            data["executable"] = self.executable.to_dict()
        else:
            data["module"] = self.module
        if self.fresh_process:
            data["fresh_process"] = True
        return data

    @classmethod
    def from_dict(cls, data):
        executable = data.get("executable")
        return cls(
            executable=ArgGroup.from_dict(executable) if executable else None,
            module=data.get("module", ""),
            args=_step_args(data["args"]),
            fresh_process=data.get("fresh_process", False),
        )


@dataclass(frozen=True)
class Output:
    path: RootedPath
    role: str = "primary"
    directory: bool = False
    # The tool decides whether the output exists.
    optional: bool = False

    def __post_init__(self):
        if self.role not in OUTPUT_ROLES:
            raise ValueError(f"unknown output role {self.role!r}")

    def to_dict(self):
        data = {"path": self.path.to_dict(), "role": self.role}
        for key in ("directory", "optional"):
            if getattr(self, key):
                data[key] = True
        return data

    @classmethod
    def from_dict(cls, data):
        return cls(
            RootedPath.from_dict(data["path"]),
            data.get("role", "primary"),
            data.get("directory", False),
            data.get("optional", False),
        )


@dataclass(frozen=True)
class Action:
    # The moz.build directory that declares the action, "" for a tree wide one.
    relobjdir: str
    # Unique within relobjdir. Names the spec file.
    id: str
    # Shown in the build status output.
    description: str
    # Step, run in order up to the first failure.
    steps: tuple
    # RootedPath. The action runs again when one changes.
    inputs: tuple
    # Named file sets, such as the build virtualenv.
    input_sets: tuple = ()
    # Config keys the action reads.
    config_keys: tuple = ()
    # Output. Empty for an action run for its side effect.
    outputs: tuple = ()
    # InvocationParam
    invocation_params: tuple = ()
    # Environment variables the action reads.
    env_names: tuple = ()
    depfile: RootedPath | None = None
    # RootedPath the action reads back at start, outside change detection.
    incremental_state: tuple = ()
    # Who records the inputs found at run time. "" when the inputs are complete.
    input_discovery: str = ""
    # Runs only when named.
    manual: bool = False
    # Runs on every build.
    force: bool = False
    # May leave an output untouched.
    restat: bool = False
    # The kind of work, such as generate, install, link, archive or package.
    category: str = ""
    # topobjdir when None.
    cwd: RootedPath | None = None

    def __post_init__(self):
        if self.input_discovery not in INPUT_DISCOVERY:
            raise ValueError(f"unknown input_discovery {self.input_discovery!r}")
        declared = {o.path for o in self.outputs}
        for step in self.steps:
            args = list(step.args)
            if step.executable is not None:
                args.extend(step.executable.args)
            for arg in args:
                if isinstance(arg, ArgGroup):
                    args.extend(arg.args)
            for arg in args:
                if (
                    isinstance(arg, Arg)
                    and arg.direction == "output"
                    and arg.path not in declared
                ):
                    raise ValueError(
                        f"output argument {arg.path.path} of {self.id} is not "
                        "a declared output"
                    )

    def to_dict(self):
        data = {
            "relobjdir": self.relobjdir,
            "id": self.id,
            "description": self.description,
            "steps": [s.to_dict() for s in self.steps],
            "inputs": [p.to_dict() for p in self.inputs],
            "input_sets": self.input_sets,
            "config_keys": self.config_keys,
            "outputs": [o.to_dict() for o in self.outputs],
            "invocation_params": [p.to_dict() for p in self.invocation_params],
            "env_names": self.env_names,
            "incremental_state": [p.to_dict() for p in self.incremental_state],
            "input_discovery": self.input_discovery,
            "manual": self.manual,
            "force": self.force,
            "restat": self.restat,
            "category": self.category,
        }
        if self.depfile is not None:
            data["depfile"] = self.depfile.to_dict()
        if self.cwd is not None:
            data["cwd"] = self.cwd.to_dict()
        return data

    @classmethod
    def from_dict(cls, data):
        depfile = data.get("depfile")
        cwd = data.get("cwd")
        return cls(
            relobjdir=data["relobjdir"],
            id=data["id"],
            description=data["description"],
            steps=tuple(Step.from_dict(s) for s in data["steps"]),
            inputs=tuple(RootedPath.from_dict(p) for p in data["inputs"]),
            input_sets=tuple(data["input_sets"]),
            config_keys=tuple(data["config_keys"]),
            outputs=tuple(Output.from_dict(o) for o in data["outputs"]),
            invocation_params=tuple(
                InvocationParam.from_dict(p) for p in data["invocation_params"]
            ),
            env_names=tuple(data["env_names"]),
            depfile=RootedPath.from_dict(depfile) if depfile else None,
            incremental_state=tuple(
                RootedPath.from_dict(p) for p in data["incremental_state"]
            ),
            input_discovery=data["input_discovery"],
            manual=data["manual"],
            force=data["force"],
            restat=data["restat"],
            category=data["category"],
            cwd=RootedPath.from_dict(cwd) if cwd else None,
        )

    def spec_path(self):
        return f"{self.relobjdir}/.actions/{self.id}.json".lstrip("/")


def dumps(action):
    return json.dumps(action.to_dict(), indent=2, sort_keys=True)


def loads(text):
    return Action.from_dict(json.loads(text))
