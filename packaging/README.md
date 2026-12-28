# Package distribution

The release workflow builds the five supported native targets and publishes ten
installer/archive assets, SHA256SUMS.txt, user installers, and a ZIP containing
package-manager manifests. Normal branch pushes do not build release packages.

## Package manager registration
Extract package-manager-manifests.zip from a verified release.
- Homebrew: place Formula/memar.rb in a maintained tap, test with brew install
  and brew test, and publish the tap. Users can then install via that tap.
- Scoop: place bucket/memar.json in a maintained bucket, test install/update/
  uninstall, then publish the bucket or submit upstream.
- WinGet: validate the singleton manifest with winget validate, submit to
  microsoft/winget-pkgs, and wait for acceptance before advertising the command.

No external registry submissions are performed by this workflow.

## Signing and compatibility
MSI packages are unsigned and macOS PKGs are not Developer ID signed or notarized.
Production signing requires Windows code-signing credentials and Apple Developer
ID Application/Installer certificates and notarization credentials. Configure
signing before smoke tests and checksums; never alter assets after hashing.
The native OpenTUI package carries third-party notices, which are included in
each package. Review upstream license and redistribution obligations, including
the LGPL/FFmpeg source information, before distributing.

Linux packages use glibc, not musl. Each target is built and smoke-tested on the
runner listed in release.yml; support on older operating systems is not asserted.

Native installers own their files and PATH entries. Use the matching package
manager to remove or upgrade them. The portable user installer is separate
and keeps settings in MEMAR_HOME (default ~/.memar).

## Publishing a release

Push a version tag matching `package.json` (e.g. `v1.1.4`) to build and publish. Ordinary branch pushes run CI only. Each target builds on its native runner, smoke-tests the compiled executable (`--version`, `--help`, `list`, `docs`, `tui --check`, and project scaffolding), and packages both the native installer and portable archive. Publication uses a draft and verifies all downloaded SHA-256 checksums before marking the release public.

For a test-only package build, manually run **Release & Packages** on `main` with an empty tag. To publish a new version from the default branch, enter the matching tag and select **Create a new tag after tests pass**. This never moves an existing tag. For a failed release, re-run failed jobs or dispatch using the existing tag with creation disabled. Published releases are not mutated.
