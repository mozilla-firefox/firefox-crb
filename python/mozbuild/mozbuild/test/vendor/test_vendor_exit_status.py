# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import logging
from unittest import mock

import pytest
import requests
from mozunit import main

from mozbuild.vendor.host_base import UpstreamUnavailableError
from mozbuild.vendor.vendor_manifest import (
    MOZBUILD_UPDATE_ERROR_EXIT_CODE,
    UPSTREAM_UNAVAILABLE_EXIT_CODE,
    MozBuildUpdateError,
    exit_status,
)


def raising(error):
    def vendor():
        raise error

    return vendor


def test_exit_status_when_vendoring_works():
    log = mock.Mock()
    assert exit_status(lambda: None, log, False) == 0
    log.assert_not_called()


def test_exit_status_when_moz_build_could_not_be_updated():
    status = exit_status(raising(MozBuildUpdateError()), mock.Mock(), False)
    assert status == MOZBUILD_UPDATE_ERROR_EXIT_CODE == 255


@pytest.mark.parametrize(
    "error",
    [
        UpstreamUnavailableError("`git fetch` failed: error: 503"),
        requests.exceptions.ConnectionError("Connection refused"),
    ],
)
def test_exit_status_when_the_upstream_host_is_unavailable(error):
    log = mock.Mock()
    status = exit_status(raising(error), log, False)

    assert status == UPSTREAM_UNAVAILABLE_EXIT_CODE == 253
    level, action, params, message = log.call_args.args
    assert level == logging.ERROR
    assert params == {"error": str(error)}
    assert "try again later" in message


def test_exit_status_when_unavailable_checking_for_an_update(capsys):
    """--check-for-update prints only the new revision to stdout, which callers
    read, so it says why it failed on stderr."""
    log = mock.Mock()
    status = exit_status(raising(UpstreamUnavailableError("error: 503")), log, True)

    assert status == UPSTREAM_UNAVAILABLE_EXIT_CODE
    out, err = capsys.readouterr()
    assert out == ""
    assert "The upstream host was unavailable" in err
    assert "error: 503" in err
    log.assert_not_called()


def test_exit_status_raises_other_errors_again():
    with pytest.raises(ValueError, match="not a revision"):
        exit_status(raising(ValueError("not a revision")), mock.Mock(), False)


if __name__ == "__main__":
    main()
