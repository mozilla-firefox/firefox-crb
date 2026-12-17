/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use mozprofile::prefreader::PrefReaderError;
use mozprofile::profile::Profile;
use std::collections::HashMap;
use std::env;
use std::ffi::{OsStr, OsString};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::process;
use std::process::{Child, Command, Stdio};
use std::thread;
use std::time;
use tempfile::{Builder, TempDir};
use thiserror::Error;

use crate::firefox_args::Arg;

pub trait Runner {
    type Process;

    fn arg<S>(&mut self, arg: S) -> &mut Self
    where
        S: AsRef<OsStr>;

    fn args<I, S>(&mut self, args: I) -> &mut Self
    where
        I: IntoIterator<Item = S>,
        S: AsRef<OsStr>;

    fn env<K, V>(&mut self, key: K, value: V) -> &mut Self
    where
        K: AsRef<OsStr>,
        V: AsRef<OsStr>;

    fn envs<I, K, V>(&mut self, envs: I) -> &mut Self
    where
        I: IntoIterator<Item = (K, V)>,
        K: AsRef<OsStr>,
        V: AsRef<OsStr>;

    fn stdout<T>(&mut self, stdout: T) -> &mut Self
    where
        T: Into<Stdio>;

    fn stderr<T>(&mut self, stderr: T) -> &mut Self
    where
        T: Into<Stdio>;

    fn start(self) -> Result<Self::Process, RunnerError>;
}

pub trait RunnerProcess {
    /// Attempts to collect the exit status of the process if it has already exited.
    ///
    /// This function will not block the calling thread and will only advisorily check to see if
    /// the child process has exited or not.  If the process has exited then on Unix the process ID
    /// is reaped.  This function is guaranteed to repeatedly return a successful exit status so
    /// long as the child has already exited.
    ///
    /// If the process has exited, then `Ok(Some(status))` is returned.  If the exit status is not
    /// available at this time then `Ok(None)` is returned.  If an error occurs, then that error is
    /// returned.
    fn try_wait(&mut self) -> io::Result<Option<process::ExitStatus>>;

    /// Waits for the process to exit completely, killing it if it does not stop within `timeout`,
    /// and returns the status that it exited with.
    ///
    /// Firefox' integrated background monitor observes long running threads during shutdown and
    /// kills these after 63 seconds.  If the process fails to exit within the duration of
    /// `timeout`, it is forcefully killed.
    ///
    /// This function will continue to have the same return value after it has been called at least
    /// once.
    fn wait(&mut self, timeout: time::Duration) -> io::Result<process::ExitStatus>;

    /// Determine if the process is still running.
    fn running(&mut self) -> bool;

    /// Forces the process to exit and returns the exit status.  This is
    /// equivalent to sending a SIGKILL on Unix platforms.
    fn kill(&mut self) -> io::Result<process::ExitStatus>;
}

#[derive(Debug, Error)]
pub enum RunnerError {
    #[error("IO Error: {0}")]
    Io(#[from] io::Error),
    #[error("PrefReader Error: {0}")]
    PrefReader(#[from] PrefReaderError),
}

/// Returns whether `path` can be used as value of an environment variable
/// that sets a directory for Firefox, which requires an absolute path in the
/// native format of the platform.
fn is_valid_env_path(path: &OsStr) -> bool {
    let path = path.to_string_lossy();
    if cfg!(target_os = "windows") {
        !path.contains('/') && (path.chars().nth(1) == Some(':') || path.starts_with(r"\\"))
    } else {
        path.starts_with('/') || path.starts_with('~')
    }
}

/// Temporary data of a browser session, which consists of a directory that
/// contains the application data directories and optionally the profile of
/// the browser instance.
///
/// Everything gets removed when the session data is dropped.
#[derive(Debug)]
pub struct SessionData {
    // Dropped explicitly before `root` because it is located inside of it.
    profile: Option<Profile>,
    root: TempDir,
}

impl SessionData {
    /// Creates the session directory with a name starting with `prefix`
    /// inside `temp_root`, or the system temporary directory if not given.
    pub fn new(prefix: &str, temp_root: Option<&Path>) -> io::Result<SessionData> {
        let mut builder = Builder::new();
        builder.prefix(prefix);

        let root = match temp_root {
            Some(temp_root) => builder.tempdir_in(temp_root),
            None => builder.tempdir(),
        }?;

        Ok(SessionData {
            profile: None,
            root,
        })
    }

    /// Returns whether a session directory should be used for a browser
    /// started with `args`.
    ///
    /// Named profiles and the profile manager rely on the profiles registered
    /// in the application data directories as configured by the user. When
    /// `has_external_profile` is set the profile is not part of the session,
    /// so that the session directory is only needed if one of the application
    /// data directories is still unset.
    pub fn is_needed<S: AsRef<OsStr>>(args: &[S], has_external_profile: bool) -> bool {
        if uses_registered_profiles(args.iter().map(|arg| arg.as_ref())) {
            return false;
        }

        !(has_external_profile
            && env::var_os("MOZ_APP_DATA").is_some()
            && env::var_os("MOZ_LOCAL_APP_DATA").is_some())
    }

    pub fn path(&self) -> &Path {
        self.root.path()
    }

    pub fn app_data_path(&self) -> PathBuf {
        self.path().join("app-data")
    }

    pub fn local_app_data_path(&self) -> PathBuf {
        self.path().join("local-app-data")
    }

    /// Creates an empty profile inside the session directory.
    pub fn create_profile(&mut self) -> io::Result<&mut Profile> {
        let path = self.path().join("profile");
        fs::create_dir(&path)?;
        Ok(self.profile.insert(Profile::new_from_path(&path)?))
    }

    pub fn profile(&self) -> Option<&Profile> {
        self.profile.as_ref()
    }

    pub fn profile_mut(&mut self) -> Option<&mut Profile> {
        self.profile.as_mut()
    }
}

impl Drop for SessionData {
    fn drop(&mut self) {
        self.profile.take();
    }
}

fn uses_registered_profiles<'a>(mut args: impl Iterator<Item = &'a OsStr>) -> bool {
    args.any(|arg| {
        matches!(
            Arg::from(&arg.to_os_string()),
            Arg::NamedProfile | Arg::ProfileManager
        )
    })
}

#[derive(Debug)]
pub struct FirefoxProcess {
    process: Child,
    // The profile and session fields are not directly used, but they are
    // kept to avoid their Drop removing the (temporary) directories.
    #[allow(dead_code)]
    profile: Option<Profile>,
    #[allow(dead_code)]
    session: Option<SessionData>,
}

impl FirefoxProcess {
    pub fn pid(&self) -> u32 {
        self.process.id()
    }
}

impl RunnerProcess for FirefoxProcess {
    fn try_wait(&mut self) -> io::Result<Option<process::ExitStatus>> {
        self.process.try_wait()
    }

    fn wait(&mut self, timeout: time::Duration) -> io::Result<process::ExitStatus> {
        let start = time::Instant::now();
        loop {
            match self.try_wait() {
                // child has already exited, reap its exit code
                Ok(Some(status)) => return Ok(status),

                // child still running and timeout elapsed, kill it
                Ok(None) if start.elapsed() >= timeout => return self.kill(),

                // child still running, let's give it more time
                Ok(None) => thread::sleep(time::Duration::from_millis(100)),

                Err(e) => return Err(e),
            }
        }
    }

    fn running(&mut self) -> bool {
        self.try_wait().unwrap().is_none()
    }

    fn kill(&mut self) -> io::Result<process::ExitStatus> {
        match self.try_wait() {
            // child has already exited, reap its exit code
            Ok(Some(status)) => Ok(status),

            // child still running, kill it
            Ok(None) => {
                debug!("Killing process {}", self.process.id());
                self.process.kill()?;
                self.process.wait()
            }

            Err(e) => Err(e),
        }
    }
}

#[derive(Debug)]
pub struct FirefoxRunner {
    path: PathBuf,
    profile: Option<Profile>,
    session: Option<SessionData>,
    args: Vec<OsString>,
    envs: HashMap<OsString, OsString>,
    stdout: Option<Stdio>,
    stderr: Option<Stdio>,
}

impl FirefoxRunner {
    /// Initialize Firefox process runner.
    ///
    /// On macOS, `path` can optionally point to an application bundle,
    /// i.e. _/Applications/Firefox.app_, as well as to an executable program
    /// such as _/Applications/Firefox.app/Content/MacOS/firefox_.
    pub fn new(path: &Path, profile: Option<Profile>) -> FirefoxRunner {
        FirefoxRunner {
            path: path.to_path_buf(),
            envs: HashMap::new(),
            profile,
            session: None,
            args: vec![],
            stdout: None,
            stderr: None,
        }
    }

    /// Use the application data directories and the profile of the given
    /// session data.
    ///
    /// Application data directories already set via the `MOZ_APP_DATA` or
    /// `MOZ_LOCAL_APP_DATA` environment variables are not overridden. When a
    /// named profile (`-P`) or the profile manager (`-ProfileManager`) is
    /// used, unset application data directories keep their default location
    /// because these rely on the profiles registered there.
    pub fn session(&mut self, session: SessionData) -> &mut FirefoxRunner {
        self.session = Some(session);
        self
    }

    fn profile_mut(&mut self) -> Option<&mut Profile> {
        match self.profile {
            Some(ref mut profile) => Some(profile),
            None => self.session.as_mut().and_then(|s| s.profile_mut()),
        }
    }

    fn profile_path(&self) -> Option<&Path> {
        let profile = self
            .profile
            .as_ref()
            .or_else(|| self.session.as_ref().and_then(|s| s.profile()));
        profile.map(|profile| profile.path.as_path())
    }

    fn set_session_envs(&mut self) {
        let Some(ref session) = self.session else {
            return;
        };

        let uses_registered_profiles =
            uses_registered_profiles(self.args.iter().map(|arg| arg.as_os_str()));

        for (name, description, path) in [
            ("MOZ_APP_DATA", "application data", session.app_data_path()),
            (
                "MOZ_LOCAL_APP_DATA",
                "local application data",
                session.local_app_data_path(),
            ),
        ] {
            let value = self
                .envs
                .get(OsStr::new(name))
                .cloned()
                .or_else(|| env::var_os(name));
            match value {
                Some(value) if !is_valid_env_path(&value) => warn!(
                    "{} is not an absolute native path and will be ignored by \
                     Firefox, which then uses the default {} directory: {}",
                    name,
                    description,
                    Path::new(&value).display()
                ),
                Some(value) => debug!(
                    "Using {} directory {} from {}",
                    description,
                    Path::new(&value).display(),
                    name
                ),
                None if uses_registered_profiles => debug!(
                    "Using default {} directory for a named profile or the profile manager",
                    description
                ),
                None => {
                    debug!(
                        "Using temporary {} directory {}",
                        description,
                        path.display()
                    );
                    self.envs.insert(name.into(), path.into());
                }
            }
        }
    }
}

impl Runner for FirefoxRunner {
    type Process = FirefoxProcess;

    fn arg<S>(&mut self, arg: S) -> &mut FirefoxRunner
    where
        S: AsRef<OsStr>,
    {
        self.args.push((&arg).into());
        self
    }

    fn args<I, S>(&mut self, args: I) -> &mut FirefoxRunner
    where
        I: IntoIterator<Item = S>,
        S: AsRef<OsStr>,
    {
        for arg in args {
            self.args.push((&arg).into());
        }
        self
    }

    fn env<K, V>(&mut self, key: K, value: V) -> &mut FirefoxRunner
    where
        K: AsRef<OsStr>,
        V: AsRef<OsStr>,
    {
        self.envs.insert((&key).into(), (&value).into());
        self
    }

    fn envs<I, K, V>(&mut self, envs: I) -> &mut FirefoxRunner
    where
        I: IntoIterator<Item = (K, V)>,
        K: AsRef<OsStr>,
        V: AsRef<OsStr>,
    {
        for (key, value) in envs {
            self.envs.insert((&key).into(), (&value).into());
        }
        self
    }

    fn stdout<T>(&mut self, stdout: T) -> &mut Self
    where
        T: Into<Stdio>,
    {
        self.stdout = Some(stdout.into());
        self
    }

    fn stderr<T>(&mut self, stderr: T) -> &mut Self
    where
        T: Into<Stdio>,
    {
        self.stderr = Some(stderr.into());
        self
    }

    fn start(mut self) -> Result<FirefoxProcess, RunnerError> {
        if let Some(profile) = self.profile_mut() {
            profile.user_prefs()?.write()?;
        }

        self.set_session_envs();

        let stdout = self.stdout.take().unwrap_or_else(Stdio::inherit);
        let stderr = self.stderr.take().unwrap_or_else(Stdio::inherit);

        let binary_path = platform::resolve_binary_path(&mut self.path);
        let mut cmd = Command::new(binary_path);
        cmd.args(&self.args[..])
            .envs(&self.envs)
            .stdout(stdout)
            .stderr(stderr);

        let mut seen_foreground = false;
        let mut seen_no_remote = false;
        let mut seen_profile = false;
        for arg in self.args.iter() {
            match arg.into() {
                Arg::Foreground => seen_foreground = true,
                Arg::NoRemote => seen_no_remote = true,
                Arg::Profile | Arg::NamedProfile | Arg::ProfileManager => seen_profile = true,
                Arg::Marionette
                | Arg::None
                | Arg::Other(_)
                | Arg::RemoteAllowHosts
                | Arg::RemoteAllowOrigins
                | Arg::RemoteAllowSystemAccess
                | Arg::RemoteDebuggingPort => {}
            }
        }
        // -foreground is only supported on Mac, and shouldn't be passed
        // to Firefox on other platforms (bug 1720502).
        if cfg!(target_os = "macos") && !seen_foreground {
            cmd.arg("-foreground");
        }
        if !seen_no_remote {
            cmd.arg("-no-remote");
        }
        if let Some(profile_path) = self.profile_path()
            && !seen_profile
        {
            cmd.arg("-profile").arg(profile_path);
        }

        info!("Running command: {:?}", cmd);
        let process = cmd.spawn()?;
        Ok(FirefoxProcess {
            process,
            profile: self.profile,
            session: self.session,
        })
    }
}

#[cfg(all(not(target_os = "macos"), unix))]
pub mod platform {
    use crate::path::find_binary;
    use std::path::PathBuf;

    pub fn resolve_binary_path(path: &mut PathBuf) -> &PathBuf {
        path
    }

    fn running_as_snap() -> bool {
        std::env::var("SNAP_INSTANCE_NAME")
            .or_else(|_| {
                // Compatibility for snapd <= 2.35
                std::env::var("SNAP_NAME")
            })
            .map(|name| !name.is_empty())
            .unwrap_or(false)
    }

    /// Searches the system path for `firefox`.
    pub fn firefox_default_path() -> Option<PathBuf> {
        if running_as_snap() {
            return Some(PathBuf::from(
                "/snap/firefox/current/usr/lib/firefox/firefox",
            ));
        }
        find_binary("firefox")
    }

    pub fn arg_prefix_char(c: char) -> bool {
        c == '-'
    }
}

#[cfg(target_os = "macos")]
pub mod platform {
    use crate::path::{find_binary, is_app_bundle, is_binary};
    use plist::Value;
    use std::path::PathBuf;

    /// Searches for the binary file inside the path passed as parameter.
    /// If the binary is not found, the path remains unaltered.
    /// Else, it gets updated by the new binary path.
    pub fn resolve_binary_path(path: &mut PathBuf) -> &PathBuf {
        if path.as_path().is_dir() {
            let mut info_plist = path.clone();
            info_plist.push("Contents");
            info_plist.push("Info.plist");
            if let Ok(plist) = Value::from_file(&info_plist) {
                if let Some(dict) = plist.as_dictionary() {
                    if let Some(Value::String(s)) = dict.get("CFBundleExecutable") {
                        path.push("Contents");
                        path.push("MacOS");
                        path.push(s);
                    }
                }
            }
        }
        path
    }

    /// Searches the system path for `firefox`, then looks for
    /// `Applications/Firefox.app/Contents/MacOS/firefox` as well
    /// as `Applications/Firefox Nightly.app/Contents/MacOS/firefox`
    /// and `Applications/Firefox Developer Edition.app/Contents/MacOS/firefox`
    /// under both `/` (system root) and the user home directory.
    pub fn firefox_default_path() -> Option<PathBuf> {
        if let Some(path) = find_binary("firefox") {
            return Some(path);
        }
        let home = dirs::home_dir();
        for &(prefix_home, trial_path) in [
            (false, "/Applications/Firefox.app"),
            (true, "Applications/Firefox.app"),
            (false, "/Applications/Firefox Developer Edition.app"),
            (true, "Applications/Firefox Developer Edition.app"),
            (false, "/Applications/Firefox Nightly.app"),
            (true, "Applications/Firefox Nightly.app"),
        ]
        .iter()
        {
            let path = match (home.as_ref(), prefix_home) {
                (Some(home_dir), true) => home_dir.join(trial_path),
                (None, true) => continue,
                (_, false) => PathBuf::from(trial_path),
            };

            if is_binary(&path) || is_app_bundle(&path) {
                return Some(path);
            }
        }

        None
    }

    pub fn arg_prefix_char(c: char) -> bool {
        c == '-'
    }
}

#[cfg(target_os = "windows")]
pub mod platform {
    use crate::path::{find_binary, is_binary};
    use std::io::Error;
    use std::path::{Path, PathBuf};
    use winreg::RegKey;
    use winreg::enums::*;

    pub fn resolve_binary_path(path: &mut PathBuf) -> &PathBuf {
        path
    }

    /// Searches the Windows registry, then the system path for `firefox.exe`.
    ///
    /// It _does not_ currently check the `HKEY_CURRENT_USER` tree.
    pub fn firefox_default_path() -> Option<PathBuf> {
        if let Ok(Some(path)) = firefox_registry_path() {
            if is_binary(&path) {
                return Some(path);
            }
        };
        find_binary("firefox.exe")
    }

    /// Other Gecko applications, such as Thunderbird, register themselves under
    /// `HKLM\SOFTWARE\Mozilla` with the same `GeckoVer` as the Firefox build of
    /// the same Gecko version, so matching on the version alone is not enough to
    /// tell them apart. Firefox ships a `browser` application directory next to
    /// the executable, which non-browser applications do not, and which keeps
    /// Firefox forks discoverable.
    fn is_browser_dir(path: &Path) -> bool {
        path.parent()
            .is_some_and(|install_dir| install_dir.join("browser").is_dir())
    }

    fn firefox_registry_path() -> Result<Option<PathBuf>, Error> {
        let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
        for subtree_key in ["SOFTWARE", "SOFTWARE\\WOW6432Node"].iter() {
            let subtree = hklm.open_subkey_with_flags(subtree_key, KEY_READ)?;
            let mozilla_org = match subtree.open_subkey_with_flags("mozilla.org\\Mozilla", KEY_READ)
            {
                Ok(val) => val,
                Err(_) => continue,
            };
            let current_version: String = mozilla_org.get_value("CurrentVersion")?;
            let mozilla = subtree.open_subkey_with_flags("Mozilla", KEY_READ)?;
            for key_res in mozilla.enum_keys() {
                let key = key_res?;
                let section_data = mozilla.open_subkey_with_flags(&key, KEY_READ)?;
                let version: Result<String, _> = section_data.get_value("GeckoVer");
                if let Ok(ver) = version {
                    if ver == current_version {
                        let mut bin_key = key.to_owned();
                        bin_key.push_str("\\bin");
                        if let Ok(bin_subtree) = mozilla.open_subkey_with_flags(bin_key, KEY_READ) {
                            let path_to_exe: Result<String, _> = bin_subtree.get_value("PathToExe");
                            if let Ok(path_to_exe) = path_to_exe {
                                let path = PathBuf::from(path_to_exe);
                                if is_browser_dir(&path) && is_binary(&path) {
                                    return Ok(Some(path));
                                }
                            }
                        }
                    }
                }
            }
        }
        Ok(None)
    }

    pub fn arg_prefix_char(c: char) -> bool {
        c == '/' || c == '-'
    }
}

#[cfg(not(any(unix, target_os = "windows")))]
pub mod platform {
    use std::path::PathBuf;

    /// Returns an unaltered path for all operating systems other than macOS.
    pub fn resolve_binary_path(path: &mut PathBuf) -> &PathBuf {
        path
    }

    /// Returns `None` for all other operating systems than Linux, macOS, and
    /// Windows.
    pub fn firefox_default_path() -> Option<PathBuf> {
        None
    }

    pub fn arg_prefix_char(c: char) -> bool {
        c == '-'
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "windows")]
    const CUSTOM_PATH: &str = r"C:\custom";
    #[cfg(not(target_os = "windows"))]
    const CUSTOM_PATH: &str = "/custom";

    #[test]
    fn test_is_valid_env_path() {
        #[cfg(target_os = "windows")]
        let (valid, invalid): (&[&str], &[&str]) = (
            &[r"C:\custom", r"c:\custom", r"\\server\share\custom"],
            &[
                "C:/custom",
                r"\\server/share",
                r"\custom",
                "/custom",
                "~",
                "~/custom",
                r"~user\custom",
            ],
        );
        #[cfg(not(target_os = "windows"))]
        let (valid, invalid): (&[&str], &[&str]) = (
            &["/", "/custom", "~", "~/custom", "~user/custom"],
            &[
                r"C:\custom",
                "C:/custom",
                r"\\server\share\custom",
                r"\custom",
            ],
        );

        for path in valid {
            assert!(is_valid_env_path(OsStr::new(path)), "{}", path);
        }
        for path in invalid
            .iter()
            .chain(&["", "custom", "./custom", "../custom"])
        {
            assert!(!is_valid_env_path(OsStr::new(path)), "{}", path);
        }
    }

    #[test]
    fn test_session_data() {
        let temp_root = TempDir::new().unwrap();
        let mut session_data = SessionData::new("mozrunner", Some(temp_root.path())).unwrap();
        let root = session_data.path().to_path_buf();

        assert_eq!(root.parent(), Some(temp_root.path()));
        assert!(
            root.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("mozrunner")
        );
        assert_eq!(session_data.app_data_path(), root.join("app-data"));
        assert_eq!(
            session_data.local_app_data_path(),
            root.join("local-app-data")
        );

        let profile = session_data.create_profile().unwrap();
        assert_eq!(profile.path, root.join("profile"));
        assert!(profile.path.is_dir());
        assert!(profile.temp_dir.is_none());
        assert_eq!(session_data.profile().unwrap().path, root.join("profile"));
        drop(session_data);
        assert!(!root.exists());
    }

    #[test]
    fn test_session_data_is_needed() {
        assert!(SessionData::is_needed::<&str>(&[], false));
        assert!(SessionData::is_needed(&["--profile", "foo"], false));
        assert!(!SessionData::is_needed(&["-P", "foo"], false));
        assert!(!SessionData::is_needed(&["--ProfileManager"], false));
    }

    #[test]
    fn test_session_envs() {
        let temp_root = TempDir::new().unwrap();
        let session_data = SessionData::new("mozrunner", Some(temp_root.path())).unwrap();
        let app_data = session_data.app_data_path();

        let mut runner = FirefoxRunner::new(Path::new("firefox"), None);
        runner
            .env("MOZ_LOCAL_APP_DATA", CUSTOM_PATH)
            .session(session_data);
        runner.set_session_envs();

        if env::var_os("MOZ_APP_DATA").is_none() {
            assert_eq!(
                runner.envs.get(OsStr::new("MOZ_APP_DATA")),
                Some(&app_data.into_os_string())
            );
        }
        assert_eq!(
            runner.envs.get(OsStr::new("MOZ_LOCAL_APP_DATA")),
            Some(&OsString::from(CUSTOM_PATH))
        );
    }

    #[test]
    fn test_session_envs_invalid_env_path() {
        let temp_root = TempDir::new().unwrap();
        let session_data = SessionData::new("mozrunner", Some(temp_root.path())).unwrap();

        let mut runner = FirefoxRunner::new(Path::new("firefox"), None);
        runner
            .env("MOZ_APP_DATA", "custom")
            .env("MOZ_LOCAL_APP_DATA", "custom")
            .session(session_data);
        runner.set_session_envs();

        for name in ["MOZ_APP_DATA", "MOZ_LOCAL_APP_DATA"] {
            assert_eq!(
                runner.envs.get(OsStr::new(name)),
                Some(&OsString::from("custom"))
            );
        }
    }

    #[test]
    fn test_session_envs_registered_profiles() {
        for arg in ["-P", "-ProfileManager"] {
            let temp_root = TempDir::new().unwrap();
            let session_data = SessionData::new("mozrunner", Some(temp_root.path())).unwrap();

            let mut runner = FirefoxRunner::new(Path::new("firefox"), None);
            runner.arg(arg).session(session_data);
            runner.set_session_envs();

            assert!(!runner.envs.contains_key(OsStr::new("MOZ_APP_DATA")));
            assert!(!runner.envs.contains_key(OsStr::new("MOZ_LOCAL_APP_DATA")));

            let temp_root = TempDir::new().unwrap();
            let session_data = SessionData::new("mozrunner", Some(temp_root.path())).unwrap();

            let mut runner = FirefoxRunner::new(Path::new("firefox"), None);
            runner
                .arg(arg)
                .env("MOZ_APP_DATA", CUSTOM_PATH)
                .session(session_data);
            runner.set_session_envs();

            assert_eq!(
                runner.envs.get(OsStr::new("MOZ_APP_DATA")),
                Some(&OsString::from(CUSTOM_PATH))
            );
            assert!(!runner.envs.contains_key(OsStr::new("MOZ_LOCAL_APP_DATA")));
        }
    }
}
