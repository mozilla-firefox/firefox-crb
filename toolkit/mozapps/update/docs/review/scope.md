# Install & Update instruction coverage

Apply {doc}`change-readiness` and the relevant topic checklists to all code that changes installation, update, uninstallation, package contents or delivery of an update. Follow the effect of the change through callers and generated artifacts, including changes outside the paths listed here.

## Current review coverage

The following is the recorded Install & Update Herald coverage as of October 26, 2026. Herald rules live in Phabricator. The repository instructions and `review-context.toml` provide authoring and review context, but do not enforce reviewer approval or prevent landing.

| Review group | Rules | Covered areas |
| --- | --- | --- |
| `#application-update-reviewers` | [H290](https://phabricator.services.mozilla.com/H290), [H555](https://phabricator.services.mozilla.com/H555) | `toolkit/mozapps/update/`, `toolkit/components/maintenanceservice/`, `toolkit/components/bitsdownload/`, `toolkit/mozapps/macos-frameworks/`, `toolkit/xre/nsUpdateDriver.*`, `nsUpdateSyncManager.*`, `nsUpdateMutex.*`, `MacLaunchHelper.*`, `MacRunFromDmgUtils.*`, `browser/base/content/aboutDialog-appUpdater.js`, `updater.ini`, `modules/libmar/`, `tools/update-packaging/`, `python/mozbuild/mozbuild/repackaging/mar.py` |
| `#browser-installer-reviewers` | [H474](https://phabricator.services.mozilla.com/H474) | `browser/installer/windows/`, `browser/installer/linux/`, `toolkit/mozapps/installer/`, `browser/app/desktop-launcher/`, `package-manifest.in`, `removed-files.in`, `python/mozbuild/mozbuild/repackaging/msix.py`, `msi.py`, `python/mozbuild/mozpack/dmg.py`, `pkg.py` |

The associated coverage changes are bug 2084011 and bug 2084013. Check current reviewer selection when preparing a revision. Keep other required module reviews, including Mac review for affected native code. The separate widget Mac-review rule does not make all widget changes Install & Update work.

## Additional instruction coverage

Apply the same authoring and review checks to these areas now. Adding their missing Herald coverage is planned, not completed by this documentation change, and does not settle broader module ownership.

- Zucchini: `third_party/zucchini/`, `build/moz.configure/zucchini.configure`, `tools/zucchini/`, `tools/update-packaging/`, `taskcluster/docker/partials-zucchini/`, `taskcluster/kinds/partials-zucchini/`, `taskcluster/kinds/partials-zucchini-l10n/`, `taskcluster/gecko_taskgraph/transforms/partials_zucchini.py`, `zucchini_partial_rollout.py` and `taskcluster/scripts/misc/build-zucchini.sh`. Read {doc}`../Zucchini` and {doc}`updater-file-operations` for generation, application and fallback.
- MAR generation and its automation: `taskcluster/docker/funsize-update-generator/` and `taskcluster/kinds/partials/`, in addition to the already reviewed packaging scripts and MAR library.
- Helpers and launch after installation or update: `toolkit/mozapps/dmgInstallHelper/` and `browser/app/macbuild/Contents/Info.plist.in`, along with the launch helpers and Desktop Launcher above.
- Remaining installer and packaging support: all of `browser/installer/` and `python/mozbuild/mozbuild/repackaging/`, plus the package writers `python/mozbuild/mozpack/dmg.py` and `pkg.py`.

The `Install and update readiness` rule in the repository's `review-context.toml` combines shared path definitions that automatically load these requirements. It includes tests and documentation so reviews of those changes consider lost coverage or inaccurate guidance too. Keep that rule and this inventory current when review coverage expands. A missing rule match is not an exemption for a change that affects install or update behavior.
