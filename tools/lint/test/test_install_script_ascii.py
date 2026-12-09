import mozunit
import pytest

LINTER = "shellcheck"


@pytest.mark.lint_config(name="install-script-ascii")
def test_install_script_ascii(lint, create_temp_file):
    path = create_temp_file(
        "#!/bin/sh\n"
        "# Plain ASCII - fine\n"
        "# An em dash — here\n"
        "echo 'café à la carte'\n",
        "install-firefox.sh",
    )

    results = lint([path])

    assert [(r.lineno, r.column) for r in results] == [(3, 14), (4, 10), (4, 13)]
    for r in results:
        assert r.level == "error"
        assert "ASCII" in r.message


if __name__ == "__main__":
    mozunit.main()
