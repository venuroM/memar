#!/usr/bin/env sh
# Memar installer for macOS and Linux.
# Downloads the prebuilt standalone binary from GitHub Releases, verifies SHA-256,
# installs it to $MEMAR_HOME/bin/memar (default: ~/.memar/bin/memar), and adds it to PATH.

set -eu

REPO="${MEMAR_REPO:-VenuroM/memar}"
VERSION="${MEMAR_VERSION:-latest}"
MEMAR_HOME_DIR="${MEMAR_HOME:-$HOME/.memar}"
INSTALL_DIR="$MEMAR_HOME_DIR/bin"
BIN_PATH="$INSTALL_DIR/memar"

info() { printf "  %s\n" "$1"; }
fail() { printf "error: %s\n" "$1" >&2; exit 1; }

OS="$(uname -s | tr '[:upper:]' '[:lower:]')"
ARCH="$(uname -m)"

case "$OS" in
  linux)  PLATFORM="linux" ;;
  darwin) PLATFORM="darwin" ;;
  *)      fail "Unsupported OS: $OS (use install.ps1 on Windows)." ;;
esac

case "$ARCH" in
  x86_64|amd64)   CPU="x64" ;;
  arm64|aarch64)  CPU="arm64" ;;
  *)              fail "Unsupported CPU architecture: $ARCH" ;;
esac

ASSET="memar-${PLATFORM}-${CPU}.tar.gz"
if [ "$VERSION" = "latest" ]; then
  BASE_URL="https://github.com/${REPO}/releases/latest/download"
else
  BASE_URL="https://github.com/${REPO}/releases/download/${VERSION}"
fi

TMP_DIR="$(mktemp -d)"
cleanup() {
  [ -z "${INSTALL_TMP:-}" ] || rm -f "$INSTALL_TMP"
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

info "Downloading ${ASSET} from ${REPO} (${VERSION})..."
if [ -n "${MEMAR_ASSET_DIR:-}" ]; then
  cp "$MEMAR_ASSET_DIR/$ASSET" "$TMP_DIR/$ASSET"
  cp "$MEMAR_ASSET_DIR/SHA256SUMS.txt" "$TMP_DIR/SHA256SUMS.txt"
elif command -v curl >/dev/null 2>&1; then
  curl -fsSL "${BASE_URL}/${ASSET}" -o "${TMP_DIR}/${ASSET}" || fail "Download failed: ${BASE_URL}/${ASSET}"
  curl -fsSL "${BASE_URL}/SHA256SUMS.txt" -o "${TMP_DIR}/SHA256SUMS.txt" || fail "Failed to download SHA256SUMS.txt"
elif command -v wget >/dev/null 2>&1; then
  wget -qO "${TMP_DIR}/${ASSET}" "${BASE_URL}/${ASSET}" || fail "Download failed: ${BASE_URL}/${ASSET}"
  wget -qO "${TMP_DIR}/SHA256SUMS.txt" "${BASE_URL}/SHA256SUMS.txt" || fail "Failed to download SHA256SUMS.txt"
else
  fail "Neither curl nor wget is available."
fi

info "Verifying SHA-256 checksum..."
EXPECTED="$(awk -v asset="$ASSET" '$2 == asset || $2 == "*" asset { print $1 }' "$TMP_DIR/SHA256SUMS.txt")"
[ -n "$EXPECTED" ] || fail "No checksum entry found for ${ASSET} in SHA256SUMS.txt."
if command -v sha256sum >/dev/null 2>&1; then
  ACTUAL="$(sha256sum "${TMP_DIR}/${ASSET}" | awk '{print $1}')"
elif command -v shasum >/dev/null 2>&1; then
  ACTUAL="$(shasum -a 256 "${TMP_DIR}/${ASSET}" | awk '{print $1}')"
else
  fail "No sha256sum or shasum tool found to verify checksum."
fi
[ "$ACTUAL" = "$EXPECTED" ] || fail "Checksum mismatch for ${ASSET} (expected ${EXPECTED}, got ${ACTUAL})."

tar -xzf "$TMP_DIR/$ASSET" -C "$TMP_DIR" memar
chmod 755 "$TMP_DIR/memar"
INSTALLED_VERSION="$("$TMP_DIR/memar" --version)"
mkdir -p "$INSTALL_DIR"
INSTALL_TMP="$(mktemp "$INSTALL_DIR/.memar.XXXXXX")"
cp "$TMP_DIR/memar" "$INSTALL_TMP"
chmod 755 "$INSTALL_TMP"
mv -f "$INSTALL_TMP" "$BIN_PATH"

info "Installed binary to ${BIN_PATH}"
if [ "${MEMAR_NO_PATH:-0}" = "1" ]; then
  info "PATH unchanged. Run $BIN_PATH --version"
  exit 0
fi

# The executable maintains the same profile markers as memar uninstall.
"$BIN_PATH" install
printf "\n  Memar v%s installed successfully!\n  Open a new terminal and run: memar\n" "$INSTALLED_VERSION"
