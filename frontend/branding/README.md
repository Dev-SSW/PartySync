# Approved PartySync app icon

Master: PartySync_AppIcon_Approved_Master.png (1254×1254 RGB). Original bytes are preserved.
SHA-256: 4d4a44a2546b90df87d59dbf1bc38670cca3f1346177e224d5517357e1106ff9

Run from the repository root with Python and Pillow installed:

    python frontend/scripts/generate_icons.py

The script derives 192/512 PNGs, a 180px Apple icon, 16/32 PNG favicons and a multi-resolution ICO. It fills only the connected black canvas at the master's outer rounded corners using its existing purple background. The characters are not redrawn, cropped or recolored. The maskable variant uniformly scales the complete artwork to protect its details inside the central 80% safe circle. Keep the master unchanged.

Manifest and HTML URLs use ?v=approved-20261204, and the notification service worker uses the same version. Manifest id=/, scope=/ and start_url=/launch stay unchanged. The current production Caddy config serves manifest, icons, HTML and sw.js with Cache-Control: no-store; only /assets/* is immutable. The service worker does not cache shell/icon files. Updating manifest/icon resources and the worker allows browsers to discover the new design, but the OS controls the timing of installed app icon refresh. Existing installations may require reopening/updating the app or reinstalling if the OS retains its old icon. Physical Android/iOS update timing must still be verified before release.
