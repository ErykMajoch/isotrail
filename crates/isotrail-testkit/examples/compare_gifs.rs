//! Compares two GIFs as they play: prints one JSON line with their frame
//! counts, whether their frames change at the same times, and the most
//! pixels that differ at any moment
//!
//!   cargo run -p isotrail-testkit --example compare_gifs -- A.gif B.gif

use isotrail_testkit::{GifFrame, decode_gif};

fn main() {
    let paths: Vec<String> = std::env::args().skip(1).collect();
    let [a, b] = paths.as_slice() else {
        eprintln!("usage: compare_gifs A.gif B.gif");
        std::process::exit(2);
    };
    let read = |path: &str| decode_gif(&std::fs::read(path).expect("a readable GIF"));
    let (a, b) = (read(a), read(b));
    let starts = |frames: &[GifFrame]| -> Vec<u32> {
        frames
            .iter()
            .scan(0, |at, frame| {
                let start = *at;
                *at += u32::from(frame.delay_cs);
                Some(start)
            })
            .collect()
    };
    let (starts_a, starts_b) = (starts(&a), starts(&b));
    let length = |frames: &[GifFrame]| frames.iter().map(|f| u32::from(f.delay_cs)).sum::<u32>();
    let mut moments: Vec<u32> = starts_a.iter().chain(&starts_b).copied().collect();
    moments.sort_unstable();
    moments.dedup();
    fn shown<'a>(frames: &'a [GifFrame], starts: &[u32], at: u32) -> &'a GifFrame {
        let index = starts
            .partition_point(|&start| start <= at)
            .saturating_sub(1);
        &frames[index]
    }
    let sized = a.first().map(|f| (f.width, f.height)) == b.first().map(|f| (f.width, f.height));
    let mut worst = 0usize;
    let mut differing = 0usize;
    if sized && !a.is_empty() {
        for &at in &moments {
            let (x, y) = (shown(&a, &starts_a, at), shown(&b, &starts_b, at));
            let pixels = x
                .rgba
                .as_chunks::<4>()
                .0
                .iter()
                .zip(y.rgba.as_chunks::<4>().0)
                .filter(|(p, q)| p != q)
                .count();
            worst = worst.max(pixels);
            differing += usize::from(pixels > 0);
        }
    }
    let pixels = a
        .first()
        .map_or(0, |f| f.width as usize * f.height as usize);
    println!(
        "{{\"frames\":[{},{}],\"sized\":{sized},\"same_timing\":{},\"length_cs\":[{},{}],\"worst\":{worst},\"pixels\":{pixels},\"differing_moments\":{differing}}}",
        a.len(),
        b.len(),
        starts_a == starts_b,
        length(&a),
        length(&b),
    );
}
