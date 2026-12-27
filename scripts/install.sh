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
BLOCK_START="# >>> memar >>>"
BLOCK_END="# <<< memar <<<"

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

ASSET="memar-${PLATFORM}-${CPU}"
if [ "$VERSION" = "latest" ]; then
  BASE_URL="https://github.com/${REPO}/releases/latest/download"
else
  BASE_URL="https://github.com/${REPO}/releases/download/${VERSION}"
fi

TMP_DIR="$(mktemp -d)"
cleanup() { rm -rf "$TMP_DIR"; }
trap cleanup EXIT

info "Downloading ${ASSET} from ${REPO} (${VERSION})..."
if command -v curl >/dev/null 2>&1; then
  curl -fsSL "${BASE_URL}/${ASSET}" -o "${TMP_DIR}/${ASSET}" || fail "Download failed: ${BASE_URL}/${ASSET}"
  curl -fsSL "${BASE_URL}/SHA256SUMS.txt" -o "${TMP_DIR}/SHA256SUMS.txt" || fail "Failed to download SHA256SUMS.txt"
elif command -v wget >/dev/null 2>&1; then
  wget -qO "${TMP_DIR}/${ASSET}" "${BASE_URL}/${ASSET}" || fail "Download failed: ${BASE_URL}/${ASSET}"
  wget -qO "${TMP_DIR}/SHA256SUMS.txt" "${BASE_URL}/SHA256SUMS.txt" || fail "Failed to download SHA256SUMS.txt"
else
  fail "Neither curl nor wget is available."
fi

info "Verifying SHA-256 checksum..."
EXPECTED="$(grep -E "[[:space:]]+\*?${ASSET}\$" "${TMP_DIR}/SHA256SUMS.txt" | awk '{print $1}' | head -n 1 || true)"
[ -n "$EXPECTED" ] || fail "No checksum entry found for ${ASSET} in SHA256SUMS.txt."
if command -v sha256sum >/dev/null 2>&1; then
  ACTUAL="$(sha256sum "${TMP_DIR}/${ASSET}" | awk '{print $1}')"
elif command -v shasum >/dev/null 2>&1; then
  ACTUAL="$(shasum -a 256 "${TMP_DIR}/${ASSET}" | awk '{print $1}')"
else
  fail "No sha256sum or shasum tool found to verify checksum."
fi
[ "$ACTUAL" = "$EXPECTED" ] || fail "Checksum mismatch for ${ASSET} (expected ${EXPECTED}, got ${ACTUAL})."

mkdir -p "$INSTALL_DIR"
cp "${TMP_DIR}/${ASSET}" "${BIN_PATH}.tmp"
chmod 755 "${BIN_PATH}.tmp"
mv "${BIN_PATH}.tmp" "$BIN_PATH"

info "Installed binary to ${BIN_PATH}"
if [ "${MEMAR_NO_PATH:-0}" = "1" ]; then
  info "PATH unchanged. Run $BIN_PATH --version"
  exit 0
fi

# Add $INSTALL_DIR to shell profiles idempotently using the same marker block as `memar install`.
add_to_profile() {
  rc_file="$1"
  export_line="$2"
  [ -f "$rc_file" ] || [ "${3:-}" = "create" ] || return 0
  if grep -Fq "$BLOCK_START" "$rc_file" 2>/dev/null; then
    return 0
  fi
  mkdir -p "$(dirname "$rc_file")"
  {
    printf "\n%s\n%s\n%s\n" "$BLOCK_START" "$export_line" "$BLOCK_END"
  } >> "$rc_file"
  info "Added PATH entry to ${rc_file}"
}

DISPLAY_DIR="$INSTALL_DIR"
case "$DISPLAY_DIR" in
  "$HOME"/*) DISPLAY_DIR="\$HOME${DISPLAY_DIR#$HOME}" ;;
esac

add_to_profile "$HOME/.zshrc" "export PATH=\"${DISPLAY_DIR}:\$PATH\""
add_to_profile "$HOME/.bashrc" "export PATH=\"${DISPLAY_DIR}:\$PATH\""
add_to_profile "$HOME/.profile" "export PATH=\"${DISPLAY_DIR}:\$PATH\"" "create"

if [ -d "$HOME/.config/fish" ] || command -v fish >/dev/null 2>&1; then
  add_to_profile "$HOME/.config/fish/config.fish" "fish_add_path \"${DISPLAY_DIR}\"" "create"
fi

case ":$PATH:" in
  *":$INSTALL_DIR:"*) info "memar is already on PATH." ;;
  *) info "Restart your terminal (or run: export PATH=\"${DISPLAY_DIR}:\$PATH\") to use memar." ;;
esac

info "Done. Verify with: memar --version"
