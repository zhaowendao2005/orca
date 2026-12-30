#!/usr/bin/env bash
set -euo pipefail
[[ "$(uname -s)" == Darwin ]] || { echo 'This identity belongs on the local Mac.' >&2; exit 1; }
umask 077
name='Orca Personal Local Signing'
store="$HOME/Library/Application Support/Orca Personal Signing"
keychain="$HOME/Library/Keychains/login.keychain-db"
pin="$store/certificate.sha1"
public="$store/certificate.pem"
lock="$store/initialize.lock"

validate_pin() {
  local fingerprint="$1"
  [[ "$fingerprint" =~ ^[0-9A-F]{40}$ ]] &&
    security find-identity -v -p codesigning "$keychain" |
      awk -v fp="$fingerprint" '$2 == fp { ok=1 } END { if (!ok) exit 1 }'
}
if [[ -f "$pin" ]]; then
  fingerprint=$(cat "$pin")
  validate_pin "$fingerprint" || {
    echo 'The pinned identity is not usable in the login Keychain. Restore it or set Code Signing trust for certificate.pem.' >&2
    exit 1
  }
  printf '%s\n' "$fingerprint"
  exit 0
fi
[[ ${1-} == --initialize ]] || {
  echo 'The Orca signing identity is not initialized. Run this script once with --initialize.' >&2
  exit 1
}
mkdir -p "$store"
mkdir "$lock" || { echo 'Identity initialization is already running or needs recovery.' >&2; exit 1; }
work=$(mktemp -d "$store/initialize.XXXXXXXX")
cleanup() {
  /bin/rm "$work/key.pem" "$work/certificate.pem" "$work/identity.p12" "$work/openssl.cnf" 2>/dev/null || true
  rmdir "$work" "$lock" 2>/dev/null || true
}
trap cleanup EXIT
if [[ -f "$pin" || -e "$public" ]]; then
  echo 'An Orca signing setup already exists. Reuse its pin instead of creating another identity.' >&2
  exit 1
fi
if security find-certificate -c "$name" "$keychain" >/dev/null 2>&1; then
  echo 'An Orca signing certificate is present without a saved pin. Recover its original fingerprint before retrying.' >&2
  exit 1
fi
printf '%s\n' '[req]' 'distinguished_name=dn' 'x509_extensions=ext' 'prompt=no' '[dn]' "CN=$name" '[ext]' 'keyUsage=critical,digitalSignature' 'extendedKeyUsage=critical,codeSigning' 'basicConstraints=critical,CA:false' > "$work/openssl.cnf"
/usr/bin/openssl req -x509 -newkey rsa:3072 -nodes -days 3650 -config "$work/openssl.cnf" -keyout "$work/key.pem" -out "$work/certificate.pem" >&2
pass=$(/usr/bin/openssl rand -hex 24)
export ORCA_PERSONAL_P12_PASS="$pass"
/usr/bin/openssl pkcs12 -export -inkey "$work/key.pem" -in "$work/certificate.pem" -out "$work/identity.p12" -name "$name" -passout env:ORCA_PERSONAL_P12_PASS
fingerprint=$(/usr/bin/openssl x509 -in "$work/certificate.pem" -noout -fingerprint -sha1 | cut -d= -f2 | tr -d :)
[[ "$fingerprint" =~ ^[0-9A-F]{40}$ ]] || exit 1
security import "$work/identity.p12" -k "$keychain" -P "$pass" -T /usr/bin/codesign >&2
unset ORCA_PERSONAL_P12_PASS pass
cp "$work/certificate.pem" "$public"
printf '%s\n' "$fingerprint" > "$pin"
echo 'macOS may ask for authentication to trust this certificate for code signing only.' >&2
security add-trusted-cert -r trustRoot -p codeSign -k "$keychain" "$public" >&2
validate_pin "$fingerprint" || exit 1
printf '%s\n' "$fingerprint"
