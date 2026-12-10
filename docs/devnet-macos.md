# Devnet on Apple Silicon

Yaci DevKit 0.12 needs three fixes on arm64 Macs before `just test` can start the devnet.

1. Yaci downloads the macos-amd64 cardano-node, which fails with "Bad CPU type in executable" without Rosetta. Point it at the arm64 build in `~/.yaci-cli/devkit.properties`:
   ```
   node.url=https://github.com/IntersectMBO/cardano-node/releases/download/11.0.1/cardano-node-11.0.1-macos-arm64.tar.gz
   ```
2. The cardano-node 11.0.1 macos-arm64 binaries carry an invalid signature, so macOS kills them (exit 137). Re-sign them:
   ```
   for f in ~/.yaci-cli/cardano-node/bin/*; do file "$f" | grep -q Mach-O && codesign --force --sign - "$f"; done
   ```
3. The first run downloads about 300 MB and outlasts the test's wait. Start it once on its own:
   ```
   yaci-devkit up --enable-yaci-store
   ```

Repeat 2 whenever Yaci downloads cardano-node again.
