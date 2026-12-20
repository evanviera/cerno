# Third-party notices

## FFmpeg

Cerno's desktop app includes the `ffmpeg` and `ffprobe` programs from FFmpeg (https://ffmpeg.org), licensed under the GNU Lesser General Public License version 2.1 or later. FFmpeg is a trademark of Fabrice Bellard. Cerno runs these programs as separate processes and does not link against them.

- **macOS:** FFmpeg 7.1.1, built from the unmodified source tarball at https://github.com/FFmpeg/FFmpeg/archive/refs/tags/n7.1.1.tar.gz by `scripts/build-ffmpeg-mac.sh` in this repository. The configure options are in that script. The build is LGPL only: no `--enable-gpl`, no `--enable-nonfree`.
- **Windows:** the LGPL build of FFmpeg 8.1 (or the newest release branch published there) from https://github.com/BtbN/FFmpeg-Builds. Its source and build scripts are published there.

The FFmpeg source code for the version we ship is available from the links above. You may replace the bundled programs with your own build: they sit next to the Cerno app as `ffmpeg` and `ffprobe` (`ffmpeg.exe` and `ffprobe.exe` on Windows).

The full LGPL 2.1 text is at https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html.

## JavaScript libraries

- mp4box.js (BSD-3-Clause), https://github.com/gpac/mp4box.js
- @noble/ciphers, @noble/curves, @noble/hashes (MIT), https://paulmillr.com/noble/
- React and React DOM (MIT)
- Tauri and its plugins (MIT or Apache-2.0)

## Rust crates

The desktop app is built with Rust crates from crates.io (tauri, serde, notify, ed25519-dalek, xxhash-rust, walkdir and their dependencies), under MIT, Apache-2.0, BSD, Zlib or similar permissive licenses. `cargo tree` in `src-tauri/` lists them all.
