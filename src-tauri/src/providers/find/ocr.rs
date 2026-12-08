//! The text on the screen through Windows' own OCR (`Windows.Media.Ocr`, in
//! the languages of the user's profile), each word with its box in screen
//! pixels. Pictures bigger than the OCR takes are read in overlapping tiles.

use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
use windows::Media::Ocr::OcrEngine;
use windows::Storage::Streams::DataWriter;
use windows::Win32::Foundation::RECT;
use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx};

use super::text::{Line, Rect, Word};
use crate::screen::Image;

/// How much neighbouring tiles share, so a word cut by one edge is whole in the other.
const OVERLAP: u32 = 160;
/// Used when Windows doesn't say how big a picture its OCR takes.
const DEFAULT_MAX: u32 = 2600;
/// Lines whose middles are this close (in pixels) count as one row when
/// tiles are put back in reading order.
const ROW: f64 = 12.0;

/// One monitor's picture and where it sits on the desktop.
pub struct Shot {
    pub rect: RECT,
    pub image: Image,
}

/// A piece of one side of the picture, and the part of it whose words it keeps
/// (each overlap is split in the middle, so no word is read twice).
#[derive(Debug, Clone, Copy, PartialEq)]
struct Tile {
    start: u32,
    size: u32,
    keep_from: u32,
    keep_to: u32,
}

impl Tile {
    fn owns(&self, at: f32) -> bool {
        at >= self.keep_from as f32 && at < self.keep_to as f32
    }
}

fn tiles(len: u32, max: u32, overlap: u32) -> Vec<Tile> {
    debug_assert!(overlap < max);
    if len <= max {
        return vec![Tile {
            start: 0,
            size: len,
            keep_from: 0,
            keep_to: len,
        }];
    }
    let step = max - overlap;
    let mut starts: Vec<u32> = (0..)
        .map(|i| i * step)
        .take_while(|&s| s + max < len)
        .collect();
    starts.push(len - max);
    let mut tiles: Vec<Tile> = starts
        .iter()
        .map(|&start| Tile {
            start,
            size: max,
            keep_from: 0,
            keep_to: len,
        })
        .collect();
    for i in 1..tiles.len() {
        // Halfway through the overlap between this tile and the one before.
        let border = (tiles[i].start + tiles[i - 1].start + max) / 2;
        tiles[i - 1].keep_to = border;
        tiles[i].keep_from = border;
    }
    tiles
}

fn bitmap(bgra: &[u8], width: u32, height: u32) -> windows::core::Result<SoftwareBitmap> {
    let writer = DataWriter::new()?;
    writer.WriteBytes(bgra)?;
    SoftwareBitmap::CreateCopyFromBuffer(
        &writer.DetachBuffer()?,
        BitmapPixelFormat::Bgra8,
        width as i32,
        height as i32,
    )
}

/// Reads every monitor's picture; lines come back in reading order. Fails
/// with `noOcr` (no OCR for the profile's languages) or `failed` (nothing
/// could be read).
pub fn read(shots: &[Shot]) -> Result<Vec<Line>, &'static str> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
    // No OCR for any of the profile's languages (Settings → Time & language).
    let engine = OcrEngine::TryCreateFromUserProfileLanguages().map_err(|_| "noOcr")?;
    // Tiles narrower than two overlaps would barely move forward.
    let max = OcrEngine::MaxImageDimension()
        .unwrap_or(DEFAULT_MAX)
        .max(OVERLAP * 4);
    let mut lines = Vec::new();
    let (mut tried, mut failed) = (0, 0);
    for (monitor, shot) in shots.iter().enumerate() {
        let (rows, columns) = (
            tiles(shot.image.height, max, OVERLAP),
            tiles(shot.image.width, max, OVERLAP),
        );
        let start = lines.len();
        for &ty in &rows {
            for &tx in &columns {
                tried += 1;
                // A tile that can't be read leaves a gap; the rest still counts.
                if let Err(e) = read_tile(&engine, shot, monitor, tx, ty, &mut lines) {
                    log::warn!("find: OCR of monitor {monitor} failed: {e}");
                    failed += 1;
                }
            }
        }
        // Tiles break the order: top to bottom, then left to right, and split
        // lines across tile seams must be stitched back together.
        if rows.len() * columns.len() > 1 {
            let monitor_lines = lines.split_off(start);
            lines.extend(merge_tile_lines(monitor_lines));
        }
    }
    if tried == 0 || failed == tried {
        return Err("failed");
    }
    Ok(lines)
}

fn line_metrics(line: &Line) -> (f64, f64, f64, f64, f64) {
    let min_x = line.words.iter().map(|w| w.rect.x).fold(f64::INFINITY, f64::min);
    let max_x = line
        .words
        .iter()
        .map(|w| w.rect.x + w.rect.w)
        .fold(f64::NEG_INFINITY, f64::max);
    let min_y = line.words.iter().map(|w| w.rect.y).fold(f64::INFINITY, f64::min);
    let max_y = line
        .words
        .iter()
        .map(|w| w.rect.y + w.rect.h)
        .fold(f64::NEG_INFINITY, f64::max);
    let mid_y = (min_y + max_y) / 2.0;
    (min_x, max_x, min_y, max_y, mid_y)
}

fn merge_tile_lines(mut lines: Vec<Line>) -> Vec<Line> {
    struct MergedLine {
        line: Line,
        metrics: (f64, f64, f64, f64, f64),
    }

    lines.retain(|l| !l.words.is_empty());
    let mut prepared: Vec<MergedLine> = lines
        .into_iter()
        .map(|mut line| {
            line.words.sort_by(|a, b| a.rect.x.total_cmp(&b.rect.x));
            let metrics = line_metrics(&line);
            MergedLine { line, metrics }
        })
        .collect();
    // Sort left-to-right first so horizontal segments on the same row are never
    // separated by quantization boundaries or far-right columns before merging.
    prepared.sort_by(|a, b| {
        a.line
            .monitor
            .cmp(&b.line.monitor)
            .then_with(|| a.metrics.0.total_cmp(&b.metrics.0))
            .then_with(|| a.metrics.4.total_cmp(&b.metrics.4))
    });

    let mut merged: Vec<MergedLine> = Vec::with_capacity(prepared.len());
    for item in prepared {
        let (c_min_x, _c_max_x, c_min_y, c_max_y, c_mid_y) = item.metrics;
        let target_idx = merged
            .iter()
            .enumerate()
            .filter(|(_, prev)| {
                if prev.line.monitor != item.line.monitor {
                    return false;
                }
                let (p_min_x, p_max_x, p_min_y, p_max_y, p_mid_y) = prev.metrics;
                let same_row = (p_mid_y - c_mid_y).abs() <= ROW
                    && p_max_y.min(c_max_y) > p_min_y.max(c_min_y);
                let line_h = (p_max_y - p_min_y).max(c_max_y - c_min_y).max(12.0);
                let gap = c_min_x - p_max_x;
                let adjacent = c_min_x >= p_min_x && gap >= -8.0 && gap <= line_h * 3.0;
                same_row && adjacent
            })
            .min_by(|(_, a), (_, b)| {
                (a.metrics.4 - c_mid_y)
                    .abs()
                    .total_cmp(&(b.metrics.4 - c_mid_y).abs())
                    .then_with(|| {
                        (c_min_x - a.metrics.1)
                            .abs()
                            .total_cmp(&(c_min_x - b.metrics.1).abs())
                    })
            })
            .map(|(idx, _)| idx);

        if let Some(idx) = target_idx {
            let prev = &mut merged[idx];
            prev.line.words.extend(item.line.words);
            prev.line
                .words
                .sort_by(|a, b| a.rect.x.total_cmp(&b.rect.x));
            prev.metrics = line_metrics(&prev.line);
        } else {
            merged.push(item);
        }
    }

    // Restore reading order: top-to-bottom, and left-to-right within each row.
    merged.sort_by(|a, b| {
        a.line
            .monitor
            .cmp(&b.line.monitor)
            .then_with(|| a.metrics.4.total_cmp(&b.metrics.4))
            .then_with(|| a.metrics.0.total_cmp(&b.metrics.0))
    });
    let mut i = 0;
    while i < merged.len() {
        let monitor = merged[i].line.monitor;
        let anchor_min_y = merged[i].metrics.2;
        let anchor_max_y = merged[i].metrics.3;
        let anchor_mid_y = merged[i].metrics.4;
        let mut end = i + 1;
        while end < merged.len() {
            let cand = &merged[end];
            if cand.line.monitor != monitor {
                break;
            }
            let same_row = (anchor_mid_y - cand.metrics.4).abs() <= ROW
                && anchor_max_y.min(cand.metrics.3) > anchor_min_y.max(cand.metrics.2);
            if !same_row {
                break;
            }
            end += 1;
        }
        merged[i..end].sort_by(|a, b| a.metrics.0.total_cmp(&b.metrics.0));
        i = end;
    }

    merged.into_iter().map(|m| m.line).collect()
}

fn read_tile(
    engine: &OcrEngine,
    shot: &Shot,
    monitor: usize,
    tx: Tile,
    ty: Tile,
    lines: &mut Vec<Line>,
) -> windows::core::Result<()> {
    let Some(tile) = shot.image.crop(
        tx.start as i32,
        ty.start as i32,
        tx.size as i32,
        ty.size as i32,
    ) else {
        return Ok(());
    };
    let picture = bitmap(&tile.bgra, tile.width, tile.height)?;
    let result = engine.RecognizeAsync(&picture)?.join()?;
    for line in result.Lines()? {
        let mut words = Vec::new();
        for word in line.Words()? {
            let r = word.BoundingRect()?;
            let (x, y) = (tx.start as f32 + r.X, ty.start as f32 + r.Y);
            if !tx.owns(x + r.Width / 2.0) || !ty.owns(y + r.Height / 2.0) {
                continue;
            }
            words.push(Word {
                text: word.Text()?.to_string(),
                rect: Rect {
                    x: (shot.rect.left as f32 + x) as f64,
                    y: (shot.rect.top as f32 + y) as f64,
                    w: r.Width as f64,
                    h: r.Height as f64,
                },
            });
        }
        if !words.is_empty() {
            lines.push(Line { words, monitor });
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_small_picture_is_one_tile() {
        assert_eq!(
            tiles(1080, 2600, 160),
            [Tile {
                start: 0,
                size: 1080,
                keep_from: 0,
                keep_to: 1080
            }]
        );
    }

    #[test]
    fn a_wide_picture_is_cut_with_overlaps() {
        // An ultrawide 3440 px with a 2600 px OCR: two tiles sharing 1760 px.
        let t = tiles(3440, 2600, 160);
        assert_eq!(t.len(), 2);
        assert_eq!((t[0].start, t[1].start), (0, 840));
        assert_eq!(t[1].start + t[1].size, 3440);
        // Each pixel belongs to exactly one tile.
        assert_eq!(t[0].keep_from, 0);
        assert_eq!(t[0].keep_to, t[1].keep_from);
        assert_eq!(t[1].keep_to, 3440);
        assert!(t[0].keep_to > t[1].start && t[0].keep_to < t[0].start + t[0].size);
    }

    #[test]
    fn a_huge_picture_takes_several_tiles() {
        let t = tiles(7680, 2600, 160);
        assert!(t.len() >= 3);
        for pair in t.windows(2) {
            // Consecutive tiles overlap by at least `OVERLAP`.
            assert!(pair[0].start + pair[0].size >= pair[1].start + 160);
            assert_eq!(pair[0].keep_to, pair[1].keep_from);
        }
        assert_eq!(t.last().map(|l| l.start + l.size), Some(7680));
    }

    #[test]
    fn merges_lines_split_across_horizontal_tile_seam() {
        let left = Line {
            monitor: 0,
            words: vec![Word {
                text: "Hello".into(),
                rect: Rect {
                    x: 1200.0,
                    y: 100.0,
                    w: 50.0,
                    h: 20.0,
                },
            }],
        };
        let right = Line {
            monitor: 0,
            words: vec![Word {
                text: "World".into(),
                rect: Rect {
                    x: 1262.0,
                    y: 101.0,
                    w: 55.0,
                    h: 20.0,
                },
            }],
        };
        let far_column = Line {
            monitor: 0,
            words: vec![Word {
                text: "Sidebar".into(),
                rect: Rect {
                    x: 2000.0,
                    y: 100.0,
                    w: 60.0,
                    h: 20.0,
                },
            }],
        };
        let merged = merge_tile_lines(vec![right, far_column, left]);
        assert_eq!(merged.len(), 2);
        assert_eq!(merged[0].words.len(), 2);
        assert_eq!(merged[0].words[0].text, "Hello");
        assert_eq!(merged[0].words[1].text, "World");
        assert_eq!(merged[1].words[0].text, "Sidebar");
    }

    #[test]
    fn merges_lines_across_quantization_boundary_without_sidebar_interleaving() {
        // mid_y = 17.8 (quantized row 1) vs 18.2 (quantized row 2) with Sidebar at 17.5.
        let hello = Line {
            monitor: 0,
            words: vec![Word {
                text: "Hello".into(),
                rect: Rect {
                    x: 10.0,
                    y: 7.8,
                    w: 50.0,
                    h: 20.0,
                },
            }],
        };
        let world = Line {
            monitor: 0,
            words: vec![Word {
                text: "World".into(),
                rect: Rect {
                    x: 65.0,
                    y: 8.2,
                    w: 55.0,
                    h: 20.0,
                },
            }],
        };
        let sidebar = Line {
            monitor: 0,
            words: vec![Word {
                text: "Sidebar".into(),
                rect: Rect {
                    x: 2000.0,
                    y: 7.5,
                    w: 100.0,
                    h: 20.0,
                },
            }],
        };
        let merged = merge_tile_lines(vec![sidebar, world, hello]);
        assert_eq!(merged.len(), 2);
        assert_eq!(merged[0].words.len(), 2);
        assert_eq!(merged[0].words[0].text, "Hello");
        assert_eq!(merged[0].words[1].text, "World");
        assert_eq!(merged[1].words.len(), 1);
        assert_eq!(merged[1].words[0].text, "Sidebar");
    }

    #[test]
    fn merges_lines_even_when_right_half_has_smaller_mid_y_and_sidebar_interleaves() {
        let hello = Line {
            monitor: 0,
            words: vec![Word {
                text: "Hello".into(),
                rect: Rect {
                    x: 10.0,
                    y: 8.2,
                    w: 50.0,
                    h: 20.0,
                },
            }],
        };
        let world = Line {
            monitor: 0,
            words: vec![Word {
                text: "World".into(),
                rect: Rect {
                    x: 65.0,
                    y: 7.8,
                    w: 55.0,
                    h: 20.0,
                },
            }],
        };
        let sidebar = Line {
            monitor: 0,
            words: vec![Word {
                text: "Sidebar".into(),
                rect: Rect {
                    x: 2000.0,
                    y: 8.0,
                    w: 100.0,
                    h: 20.0,
                },
            }],
        };
        let merged = merge_tile_lines(vec![world, sidebar, hello]);
        assert_eq!(merged.len(), 2);
        assert_eq!(merged[0].words.len(), 2);
        assert_eq!(merged[0].words[0].text, "Hello");
        assert_eq!(merged[0].words[1].text, "World");
        assert_eq!(merged[1].words.len(), 1);
        assert_eq!(merged[1].words[0].text, "Sidebar");
    }
}
