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

Linux packages use glibc, not musl. Each target is tested on the runner listed
in release.yml; support on older operating systems is not asserted.
Upgrade CI installs a synthetic older package with the same current binary,
then upgrades to the real package; this validates package-manager mechanics,
not compatibility with historical binaries.

Native installers own their files and PATH entries. Use the matching package
manager to remove or upgrade them. The portable user installer is separate
and keeps settings in MEMAR_HOME (default ~/.memar).
