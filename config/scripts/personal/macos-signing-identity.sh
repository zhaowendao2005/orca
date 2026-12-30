#!/usr/bin/env bash
set -euo pipefail
[[ "$(uname -s)" == Darwin ]] || { echo 'This identity belongs on the local Mac.' >&2; exit 1; }
umask 077
store="$HOME/Library/Application Support/Orca Personal Signing"
keychain="$HOME/Library/Keychains/login.keychain-db"
pin="$store/certificate.sha1"
public="$store/certificate.pem"

validate_pin() {
  local fingerprint="$1"
  [[ "$fingerprint" =~ ^[0-9A-F]{40}$ ]] &&
    security find-identity -v -p codesigning "$keychain" |
      awk -v fp="$fingerprint" '$2 == fp { ok=1 } END { if (!ok) exit 1 }'
}
if [[ -f "$pin" ]]; then
  fingerprint=$(cat "$pin")
  [[ -f "$public" && ! -L "$public" && ! -L "$pin" && ! -L "$store" ]] || exit 1
  actual=$(/usr/bin/openssl x509 -in "$public" -outform DER | /usr/bin/shasum -a 256 | cut -d' ' -f1)
  [[ "$actual" == '7c2c4dbd5cfb341f93e25f4869a87fc2978f65e39b7189b0f24861a8ab77558b' &&
     "$fingerprint" == '61746F74008AE323C7F46318C714F103A9683CB0' ]] || {
    echo 'The saved certificate differs from the enrolled personal identity.' >&2
    exit 1
  }
  validate_pin "$fingerprint" || {
    echo 'The pinned identity is not usable in the login Keychain. Restore it or set Code Signing trust for certificate.pem.' >&2
    exit 1
  }
  printf '%s\n' "$fingerprint"
  exit 0
fi
echo 'Restore the original Orca Personal Local Signing certificate, private key, and saved pin. This installation does not rotate signing identities.' >&2
exit 1
