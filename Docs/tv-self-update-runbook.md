# EGI TV Self-Update Runbook

This runbook covers the existing `com.roomservice.tv` Android client. The
production CI/CD pipeline deploys the API and web services; it does not build
or publish APK updates.

## Current state

The self-update feed remains disabled until the production HTTPS API domain and
immutable APK storage route are confirmed. Do not reuse the removed hosting
URL. Keep `TV_UPDATE_ENABLED=false` in
`/var/www/egi-tv/shared/api.env` until the whole artifact path has been
verified. The API must serve the exact signed APK over HTTPS, and must retain
the existing production certificate:

`50dff6906e42e0ea5ee933225fadf4a55cb9a2050baaeafa3bff8b6d90820904`

The APK should live in immutable S3/MinIO-compatible storage or a release CDN;
do not expose MinIO's API or console publicly.

## How the TV checks for updates

The TV app has a visible **Updates** action in the top header, after
**Selection**, on every guest screen that uses the main shell.

- Opening the app or returning to it from background performs an immediate
  manifest check.
- Selecting **Updates** performs an immediate check and bypasses the cooldown.
- If no release is available, the TV shows the current version.
- If a release is available, the TV downloads and verifies it before showing
  Android's official **Install update** prompt.
- A network-constrained background worker checks at most every six hours and
  can prepare a verified APK silently. It never launches the installer by
  itself.
- A failed check retries with a short backoff and does not consume the
  six-hour interval.

## Release owner procedure

1. Confirm the production domain, API URL, immutable object URL, and storage
   permissions with the release owner. Do not publish against a placeholder or
   an old host URL.
2. Build only the signed `release` variant with the existing key. Supply the
   confirmed production API URL explicitly:

   ```powershell
   .\tools\tv\package-tv-from-custody.ps1 `
     -ApiBaseUrl https://<confirmed-api-domain>/api/v1/ `
     -VersionCode <higher-than-the-fleet> `
     -PreviousVersionCode <current-fleet-version> `
     -VersionName <release-version>
   ```

3. Verify the APK package, monotonically increasing version code, SHA-256,
   signing certificate, and manifest. Never generate a replacement signing key.
4. Upload the exact APK to its versioned immutable HTTPS location, then
   configure the corresponding `TV_UPDATE_*` values in the VPS runtime file.
   Do not enable the feed before a public read verifies the exact checksum.
5. Run `pnpm verify:tv-release` and confirm the API reports the exact version,
   APK URL, checksum, and certificate. Keep the feed disabled if any check
   fails.
6. Enable the feed for one pilot TV first. Confirm the installer offers an
   update rather than a new app, then verify pairing, room context, guest
   requests, and restart behavior before fleet rollout.

The current automated pipeline does not perform steps 2–5. Treat future APK
publication as a separate release operation until an updated signed-artifact
flow is implemented.

## TV operator procedure

For a manual check, open any screen with the main header and select
**Updates**. Continue when the screen reports a new version. On the first
update, Android may ask to allow EGI TV to install unknown apps; complete that
one-time system setting and then accept Android's installer confirmation.

The app only displays the install prompt after checking the APK checksum,
package name, exact `versionCode`, and production certificate. If any check
fails, the APK is discarded and the installed app remains in place.

## Recovery

- If no prompt appears, verify that the API manifest is enabled and advertises
  a version higher than the installed version.
- If the feed reports a mismatch or download failure, stop the rollout and
  correct the manifest or storage object. Do not disable signing verification.
- If the feed is unavailable, the installed app continues to work; use the
  controlled signing custody and USB as a pilot fallback.
- Do not uninstall `com.roomservice.tv` as a first response or install
  `com.roomservice.tv.debug` over the operational app.
- A rollback after a higher `versionCode` requires a newly signed hotfix with
  an even higher code; Android normally rejects a downgrade.

## Acceptance checklist

- [ ] APK package is `com.roomservice.tv`.
- [ ] APK is signed with the existing production certificate.
- [ ] APK URL is HTTPS, versioned, and immutable.
- [ ] API manifest checksum matches the immutable APK checksum.
- [ ] API manifest certificate matches the production fingerprint above.
- [ ] A pilot TV keeps its pairing and guest flow after update.
- [ ] No debug package was used for the pilot.
