===========
Browsertime
===========

This code is obtained from `https://github.com/sitespeedio/browsertime` and all
changes to the code must be made there. Raptor and mozperftest install it
automatically, with the code in `testing/performance/mozperfcommon/mozperfcommon/browsertime.py`.

To update it, run
`./mach python testing/performance/setup_browsertime.py --upstream-url <TARBALL-URL>`, where
the URL ends in `/tarball/<40-char-sha>`. See the "Upgrading Browsertime In-Tree" section of
`https://firefox-source-docs.mozilla.org/testing/perfdocs/browsertime.html` for details.
If you have any questions about this code, or browsertime, you can find us in
`#browsertime`, or `#perftest` in Riot.
