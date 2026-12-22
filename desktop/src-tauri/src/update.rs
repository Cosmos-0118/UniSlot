//! In-app updates from this project's GitHub releases.
//!
//! The release workflow attaches `UniSlot_<version>_x64-setup.exe`; GitHub lists a SHA-256 for it.
//! Only HTTPS addresses on GitHub are followed, and an installer is run only if its bytes match.

use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, State};

use crate::commands::AppState;

const RELEASES_API: &str = "https://api.github.com/repos/Cosmos-0118/UniSlot/releases?per_page=10";
const RELEASES_PAGE: &str = "https://github.com/Cosmos-0118/UniSlot/releases/latest";
const PROGRESS_EVENT: &str = "update-progress";
const MAX_LIST_BYTES: usize = 2 * 1024 * 1024;
const MAX_INSTALLER_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_REDIRECTS: usize = 5;

#[derive(Default)]
pub struct UpdateState {
    downloading: AtomicBool,
    cancel: AtomicBool,
}

#[derive(Deserialize)]
struct GithubRelease {
    tag_name: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    body: Option<String>,
    published_at: Option<String>,
    #[serde(default)]
    assets: Vec<GithubAsset>,
}

#[derive(Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
    size: u64,
    digest: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Release {
    version: String,
    notes: String,
    published_at: Option<String>,
    size: u64,
    #[serde(skip)]
    name: String,
    #[serde(skip)]
    url: String,
    #[serde(skip)]
    sha256: String,
}

#[derive(Serialize)]
pub struct Check {
    current: String,
    /// False for a development or copied build, which Setup could not update in place.
    installed: bool,
    update: Option<Release>,
}

#[derive(Clone, Serialize)]
struct Download {
    received: u64,
    total: u64,
}

fn parse_version(text: &str) -> Option<(u64, u64, u64)> {
    let mut parts = text.split('.').map(|part| {
        part.bytes()
            .all(|b| b.is_ascii_digit())
            .then(|| part.parse().ok())
            .flatten()
    });
    let version = (parts.next()??, parts.next()??, parts.next()??);
    parts.next().is_none().then_some(version)
}

fn sha256_of(digest: &str) -> Option<String> {
    let hex = digest.strip_prefix("sha256:")?;
    (hex.len() == 64 && hex.bytes().all(|b| b.is_ascii_hexdigit()))
        .then(|| hex.to_ascii_lowercase())
}

/// The newest published release above `current` that carries a checksummed installer.
fn newest(json: &[u8], current: &str) -> Result<Option<Release>, String> {
    let releases: Vec<GithubRelease> = serde_json::from_slice(json)
        .map_err(|_| "GitHub returned something that was not a list of releases.".to_string())?;
    let current = parse_version(current).ok_or("This build has no valid version.")?;

    Ok(releases
        .into_iter()
        .filter(|release| !release.draft && !release.prerelease)
        .filter_map(|release| {
            let text = release.tag_name.strip_prefix('v')?.to_string();
            let version = parse_version(&text).filter(|&v| v > current)?;
            let wanted = format!("UniSlot_{text}_x64-setup.exe");
            let asset = release.assets.into_iter().find(|a| a.name == wanted)?;
            let sha256 = sha256_of(asset.digest.as_deref()?)?;
            Some((
                version,
                Release {
                    version: text,
                    notes: release.body.unwrap_or_default(),
                    published_at: release.published_at,
                    size: asset.size,
                    name: wanted,
                    url: asset.browser_download_url,
                    sha256,
                },
            ))
        })
        .max_by_key(|(version, _)| *version)
        .map(|(_, release)| release))
}

fn is_github(url: &reqwest::Url) -> bool {
    url.scheme() == "https"
        && url.host_str().is_some_and(|host| {
            host == "github.com"
                || host.ends_with(".github.com")
                || host.ends_with(".githubusercontent.com")
        })
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("UniSlot")
        .connect_timeout(Duration::from_secs(20))
        // A stalled download gives up instead of showing a bar that never moves.
        .read_timeout(Duration::from_secs(60))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() > MAX_REDIRECTS {
                attempt.error("too many redirects")
            } else if is_github(attempt.url()) {
                attempt.follow()
            } else {
                attempt.error("redirected away from GitHub")
            }
        }))
        .build()
        .map_err(|e| format!("Could not start a connection: {e}"))
}

fn unreachable(error: reqwest::Error) -> String {
    if error.is_timeout() {
        "GitHub took too long to answer.".into()
    } else if let Some(status) = error.status() {
        format!("GitHub answered {status}.")
    } else {
        "Could not reach GitHub. Check the internet connection.".into()
    }
}

async fn fetch_newest(current: &str) -> Result<Option<Release>, String> {
    let mut response = client()?
        .get(RELEASES_API)
        .header("Accept", "application/vnd.github+json")
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(unreachable)?;
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(unreachable)? {
        if body.len() + chunk.len() > MAX_LIST_BYTES {
            return Err("GitHub's list of releases was unexpectedly large.".into());
        }
        body.extend_from_slice(&chunk);
    }
    newest(&body, current)
}

/// The NSIS installer leaves its uninstaller next to the app.
fn is_installed() -> bool {
    std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|dir| dir.join("uninstall.exe").is_file()))
        .unwrap_or(false)
}

/// Writes the installer to `path`, keeping it only if size, header and checksum all match.
async fn download(
    release: &Release,
    path: &Path,
    cancel: &AtomicBool,
    progress: impl Fn(u64),
) -> Result<(), String> {
    let url = reqwest::Url::parse(&release.url)
        .ok()
        .filter(is_github)
        .ok_or("The download address is not from GitHub.")?;
    if release.size > MAX_INSTALLER_BYTES {
        return Err("The update is larger than UniSlot will store.".into());
    }
    let save = |e: std::io::Error| format!("Could not save the update: {e}");

    let mut response = client()?
        .get(url)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(unreachable)?;
    let mut file = File::create(path).map_err(save)?;
    let mut hash = Sha256::new();
    let mut header: Vec<u8> = Vec::with_capacity(2);
    let mut received = 0u64;
    let mut percent = 0;
    while let Some(chunk) = response.chunk().await.map_err(unreachable)? {
        if cancel.load(Ordering::SeqCst) {
            return Err("Cancelled.".into());
        }
        received += chunk.len() as u64;
        if received > release.size {
            return Err("The download is larger than the release lists.".into());
        }
        header.extend(chunk.iter().take(2 - header.len()));
        hash.update(&chunk);
        file.write_all(&chunk).map_err(save)?;
        let now = received * 100 / release.size;
        if now != percent {
            percent = now;
            progress(received);
        }
    }
    file.sync_all().map_err(save)?;

    if received != release.size {
        return Err("The download was cut short. Try again.".into());
    }
    if header != b"MZ" || format!("{:x}", hash.finalize()) != release.sha256 {
        return Err("The download does not match the release's checksum, so it was not run.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<Check, String> {
    let current = app.package_info().version.to_string();
    let update = fetch_newest(&current).await?;
    Ok(Check {
        current,
        installed: is_installed(),
        update,
    })
}

/// Downloads the newest installer, runs it and quits so it can replace this copy.
#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    state: State<'_, UpdateState>,
    work: State<'_, AppState>,
) -> Result<(), String> {
    if !is_installed() {
        return Err("This copy was not installed with Setup. Download it from GitHub.".into());
    }
    if state.downloading.swap(true, Ordering::SeqCst) {
        return Err("The update is already downloading.".into());
    }
    state.cancel.store(false, Ordering::SeqCst);
    let result = run_update(&app, &state.cancel, &work).await;
    state.downloading.store(false, Ordering::SeqCst);
    result
}

async fn run_update(app: &AppHandle, cancel: &AtomicBool, work: &AppState) -> Result<(), String> {
    let release = fetch_newest(&app.package_info().version.to_string())
        .await?
        .ok_or("UniSlot is already up to date.")?;

    let folder: PathBuf = std::env::temp_dir().join("UniSlot").join("updates");
    fs::create_dir_all(&folder).map_err(|e| format!("Could not save the update: {e}"))?;
    let path = folder.join(&release.name);
    let part = folder.join(format!("{}.part", release.name));
    let total = release.size;
    let downloaded = download(&release, &part, cancel, |received| {
        let _ = app.emit(PROGRESS_EVENT, Download { received, total });
    })
    .await;
    if let Err(error) = downloaded {
        let _ = fs::remove_file(&part);
        return Err(error);
    }
    fs::rename(&part, &path).map_err(|e| format!("Could not save the update: {e}"))?;

    // Held until the process exits, so no solve can start while Setup takes over.
    let _idle = work.claim_idle()?;
    // Tauri's NSIS flags: progress window only, relaunch afterwards, keep shortcuts and data.
    std::process::Command::new(&path)
        .args(["/P", "/R", "/UPDATE"])
        .spawn()
        .map_err(|e| format!("The installer could not start: {e}"))?;
    app.exit(0);
    Ok(())
}

#[tauri::command]
pub fn cancel_update(state: State<'_, UpdateState>) {
    state.cancel.store(true, Ordering::SeqCst);
}

#[tauri::command]
pub fn open_release_page() -> Result<(), String> {
    std::process::Command::new("explorer")
        .arg(RELEASES_PAGE)
        .spawn()
        .map(drop)
        .map_err(|e| format!("Could not open the browser: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release(tag: &str, extra: &str, digest: &str) -> String {
        let version = tag.trim_start_matches('v');
        format!(
            r#"{{"tag_name":"{tag}"{extra},"body":"notes","assets":[{{"name":"UniSlot_{version}_x64-setup.exe","browser_download_url":"https://github.com/x","size":5,"digest":"{digest}"}}]}}"#
        )
    }

    fn good() -> String {
        format!("sha256:{}", "A".repeat(64))
    }

    #[test]
    fn picks_the_highest_newer_published_release() {
        let list = format!(
            "[{},{},{},{},{}]",
            release("v1.2.0", "", &good()),
            release("v1.10.0", "", &good()),
            release("v3.0.0", r#","draft":true"#, &good()),
            release("v2.0.0", r#","prerelease":true"#, &good()),
            release("v1.11.0", "", ""),
        );
        let found = newest(list.as_bytes(), "1.1.0").unwrap().unwrap();
        assert_eq!(found.version, "1.10.0");
        assert_eq!(found.sha256, "a".repeat(64));
        assert!(newest(list.as_bytes(), "1.10.0").unwrap().is_none());
    }

    #[test]
    fn rejects_odd_tags_and_answers() {
        let list = format!("[{}]", release("v2.0.0-rc1", "", &good()));
        assert!(newest(list.as_bytes(), "1.0.0").unwrap().is_none());
        assert!(newest(br#"{"message":"rate limited"}"#, "1.0.0").is_err());
        assert_eq!(parse_version("1.+2.3"), None);
        assert_eq!(parse_version("1.2"), None);
    }

    #[test]
    fn follows_only_github_over_https() {
        let ok = |url: &str| is_github(&reqwest::Url::parse(url).unwrap());
        assert!(ok("https://objects.githubusercontent.com/a"));
        assert!(ok("https://github.com/a"));
        assert!(!ok("http://github.com/a"));
        assert!(!ok("https://github.com.evil.test/a"));
        assert!(!ok("https://evilgithub.com/a"));
    }
}
