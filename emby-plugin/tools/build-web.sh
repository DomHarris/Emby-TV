#!/bin/sh
# Builds the Svelte client with the plugin base path and zips it into the
# plugin's embedded resources. Run before `dotnet build` when the client changed.
set -e
cd "$(dirname "$0")/../.."
GUIDE_BASE=/emby/EmbyGuide/web/ npm run build -w client
mkdir -p emby-plugin/src/EmbyGuide.Plugin/Resources
rm -f emby-plugin/src/EmbyGuide.Plugin/Resources/web.zip
(cd client/dist && zip -qr ../../emby-plugin/src/EmbyGuide.Plugin/Resources/web.zip .)
echo "embedded $(unzip -l emby-plugin/src/EmbyGuide.Plugin/Resources/web.zip | tail -1)"
