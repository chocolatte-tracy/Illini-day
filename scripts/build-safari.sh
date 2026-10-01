#!/usr/bin/env bash
set -euo pipefail

project_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
extension_dir="$project_root/extension"
output_dir="$project_root/safari/IlliniDaySafari"
safari_bundle_identifier="com.chocolatte-tracy.illiniday.canvasreader"

if [[ ! -f "$extension_dir/manifest.json" ]]; then
  echo "Missing extension manifest: $extension_dir/manifest.json" >&2
  exit 1
fi

packager=""
for candidate in safari-web-extension-packager safari-web-extension-converter; do
  if command -v xcrun >/dev/null 2>&1 && xcrun --find "$candidate" >/dev/null 2>&1; then
    packager="$candidate"
    break
  fi
done

if [[ -z "$packager" ]]; then
  cat >&2 <<'EOF'
Safari packaging needs the full Xcode command-line tools.
Install Xcode, accept its license, then run:

  npm run build:safari

The generated Xcode project will be written to safari/IlliniDaySafari/.
EOF
  exit 2
fi

rm -rf "$output_dir"
mkdir -p "$(dirname "$output_dir")"
xcrun "$packager" "$extension_dir" \
  --project-location "$output_dir" \
  --app-name "Illini Day Canvas Reader" \
  --bundle-identifier "$safari_bundle_identifier" \
  --swift \
  --macos-only \
  --copy-resources \
  --no-prompt \
  --no-open \
  --force

# Xcode 27's converter writes the host app bundle ID from --app-name while
# applying --bundle-identifier to the extension target. Normalize the generated
# project so the embedded extension ID is always prefixed by the host app ID.
project_file=$(find "$output_dir" -name project.pbxproj -print -quit)
if [[ -z "$project_file" ]]; then
  echo "Safari project file was not generated under $output_dir" >&2
  exit 1
fi
generated_app_bundle_identifier=$(awk -F'"' '/PRODUCT_BUNDLE_IDENTIFIER = "/ && $2 !~ /\.Extension$/ { print $2; exit }' "$project_file")
if [[ -n "$generated_app_bundle_identifier" && "$generated_app_bundle_identifier" != "$safari_bundle_identifier" ]]; then
  GENERATED_APP_BUNDLE_IDENTIFIER="$generated_app_bundle_identifier" \
    SAFARI_BUNDLE_IDENTIFIER="$safari_bundle_identifier" \
    perl -0pi -e 's/\Q$ENV{GENERATED_APP_BUNDLE_IDENTIFIER}\E/$ENV{SAFARI_BUNDLE_IDENTIFIER}/g' "$project_file"
fi

echo "Safari project generated at $output_dir"
