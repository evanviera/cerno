//! Color in review copies. Every movie copy is Rec. 709, limited range, and
//! says so; every JPEG is what JPEG always is (Rec. 601, full range). What a
//! source holds is worked out here and spelled out to ffmpeg's scaler: left
//! to guess, it takes an untagged HD source for Rec. 601 and turns a picture's
//! RGB into Rec. 601 too, and which it does depends on its version. Greens end
//! up a tenth off.

use crate::ffmpeg::{self, Probe, Tools};
use std::path::Path;

/// What a review copy records in meta.json once its color is known to be right.
pub const RIGHT: &str = "bt709";

/// Where a scaled picture goes.
#[derive(Clone, Copy, PartialEq)]
pub enum To {
    /// A movie copy.
    Movie,
    /// A poster, strip or still.
    Jpeg,
}

fn is_rgb(pix_fmt: &str) -> bool {
    ["rgb", "bgr", "gbr", "argb", "abgr", "0rgb", "0bgr", "x2rgb", "x2bgr", "pal8", "gray", "ya", "mono"].iter().any(|p| pix_fmt.starts_with(p))
}

/// The source's color matrix, in the scaler's words. "auto" for RGB, which has none.
pub fn matrix(p: &Probe) -> &'static str {
    if is_rgb(&p.pix_fmt) {
        return "auto";
    }
    match p.color_space.as_str() {
        "bt709" => "bt709",
        "smpte170m" | "bt470bg" => "bt601",
        "fcc" => "fcc",
        "smpte240m" => "smpte240m",
        "bt2020nc" | "bt2020c" => "bt2020",
        // Not said: JPEG is 601 by definition, and by custom so is SD; HD is 709.
        _ if p.pix_fmt.starts_with("yuvj") || p.codec == "mjpeg" => "bt601",
        _ if p.width >= 1280 || p.height > 576 => "bt709",
        _ => "bt601",
    }
}

/// Scaler options that take `from` (see `matrix`) to where the picture goes.
pub fn convert(from: &str, to: To) -> String {
    let out = match to {
        To::Movie => "bt709:out_range=tv",
        To::Jpeg => "bt601:out_range=pc",
    };
    format!("in_color_matrix={from}:out_color_matrix={out}")
}

/// Tags for a movie copy, so every decoder reads it the same way. The last one
/// writes them into the H.264 itself: Windows' Media Foundation encoder leaves
/// them out, and a player then takes a small untagged copy for Rec. 601.
pub const TAGS: [&str; 10] = [
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709",
    "-colorspace",
    "bt709",
    "-color_range",
    "tv",
    "-bsf:v",
    "h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0",
];

/// Whether copies made before 0.4 have the right color: only when the source
/// said Rec. 709 both on the file and in its frames, or (stills) held RGB or
/// JPEG color, did every ffmpeg Cerno has shipped agree.
pub fn was_right(t: &Tools, source: &Path, kind: &str) -> Result<bool, String> {
    let p = ffmpeg::probe(t, source)?;
    if kind == "image" {
        return Ok(matches!(matrix(&p), "auto" | "bt601"));
    }
    Ok(!is_rgb(&p.pix_fmt) && p.color_space == "bt709" && ffmpeg::frame_color(t, source).as_deref() == Some("bt709"))
}
