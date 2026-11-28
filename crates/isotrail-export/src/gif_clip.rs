use std::io::Write;

use isotrail_render::{
    Frame, Gpu, Look, Moment, Motion, OffscreenTarget, Palette, TerrainMesh, TerrainRenderer, Walk,
};

use crate::{Caption, ClipFrames, ExportError, GifEstimate, GifOptions, GifWriter};

/// A finished clip written as a GIF one frame at a time, for a caller that
/// reads each frame back itself, as a browser does without blocking
pub struct GifClip<W: Write> {
    frames: ClipFrames,
    walk: Walk,
    writer: GifWriter<W>,
    look: Look,
    options: GifOptions,
    /// The frame advanced to, and the diorama it shows as last read
    moment: Option<Moment>,
    shown: Option<Frame>,
}

impl<W: Write> GifClip<W> {
    /// The clip of `motion` with `caption` over it, written to `writer`. The
    /// mesh comes from the bundle's mesher without props
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        gpu: &Gpu,
        renderer: &TerrainRenderer,
        caption: &Caption,
        mesh: TerrainMesh,
        look: &Look,
        motion: &Motion,
        options: GifOptions,
        writer: W,
    ) -> Result<GifClip<W>, ExportError> {
        let framing = caption.overlays.diorama_framing();
        let writer = GifWriter::new(writer, framing.width, framing.height, look, options)?;
        let frames = ClipFrames::new(gpu, renderer, caption.bundle, mesh, &framing, motion)?;
        Ok(GifClip {
            frames,
            walk: Walk::paced(caption.bundle, motion.pacing),
            writer,
            look: look.clone(),
            options,
            moment: None,
            shown: None,
        })
    }

    pub fn len(&self) -> usize {
        self.frames.len()
    }

    pub fn is_empty(&self) -> bool {
        self.frames.is_empty()
    }

    /// Moves on to the next frame, or returns `None` after the last. True
    /// when the target must be read and the frame passed to `push`
    pub fn advance(
        &mut self,
        gpu: &Gpu,
        renderer: &TerrainRenderer,
        caption: &Caption,
    ) -> Option<bool> {
        let (moment, drawn) = self
            .frames
            .advance(gpu, renderer, caption.bundle, &self.look)?;
        self.moment = Some(moment);
        Some(drawn || self.shown.is_none())
    }

    /// Where the frames are drawn
    pub fn target(&self) -> &OffscreenTarget {
        self.frames.target()
    }

    /// Adds the frame advanced to, with the text over it. `read` is the
    /// target's pixels when `advance` asked for them
    pub fn push(&mut self, read: Option<Frame>, caption: &Caption) -> Result<(), ExportError> {
        if read.is_some() {
            self.shown = read;
        }
        let (Some(moment), Some(shown)) = (&self.moment, &self.shown) else {
            return Ok(());
        };
        let frame = finished(
            caption,
            &self.walk,
            moment,
            shown,
            self.look.palette.as_ref(),
        );
        self.writer.push(&frame)
    }

    /// Where the GIF goes, holding what has been written so far
    pub fn get_mut(&mut self) -> &mut W {
        self.writer.get_mut()
    }

    pub fn finish(self) -> Result<W, ExportError> {
        self.writer.finish()
    }

    /// The frames to draw for an estimate of the file's size: the first,
    /// then up to `pairs` pairs of frames that follow each other and show
    /// different moments, spread over the clip
    pub fn samples(&self, pairs: usize) -> Vec<usize> {
        let changes = self.changes();
        let picked = pairs.min(changes.len());
        let mut samples = vec![0];
        for k in 0..picked {
            let next = changes[(2 * k + 1) * changes.len() / (2 * picked)];
            samples.extend([next - 1, next]);
        }
        samples
    }

    /// Draws frame `index` out of turn and says whether the target changed
    pub fn draw_sample(
        &mut self,
        gpu: &Gpu,
        renderer: &TerrainRenderer,
        caption: &Caption,
        index: usize,
    ) -> bool {
        self.shown = None;
        self.frames
            .draw_at(gpu, renderer, caption.bundle, &self.look, index)
            .unwrap_or(false)
    }

    /// The size estimated from the frames of `samples`, each the target's
    /// pixels after `draw_sample`, in order
    pub fn estimate(
        &self,
        samples: &[usize],
        read: &[Frame],
        caption: &Caption,
    ) -> Result<u64, ExportError> {
        let framing = caption.overlays.diorama_framing();
        let mut estimate =
            GifEstimate::new(framing.width, framing.height, &self.look, self.options)?;
        let palette = self.look.palette.as_ref();
        let moments = self.frames.moments();
        let finish = |at: usize| -> Option<Frame> {
            let moment = moments.get(*samples.get(at)?)?;
            Some(finished(
                caption,
                &self.walk,
                moment,
                read.get(at)?,
                palette,
            ))
        };
        if let Some(first) = finish(0) {
            estimate.first(&first)?;
        }
        let mut at = 1;
        while let (Some(previous), Some(next)) = (finish(at), finish(at + 1)) {
            estimate.change(&previous, &next)?;
            at += 2;
        }
        Ok(estimate.bytes(self.changes().len()))
    }

    /// The frames that show another moment than the one before
    fn changes(&self) -> Vec<usize> {
        let moments = self.frames.moments();
        (1..moments.len())
            .filter(|&i| moments[i].time_s != moments[i - 1].time_s)
            .collect()
    }
}

fn finished(
    caption: &Caption,
    walk: &Walk,
    moment: &Moment,
    shown: &Frame,
    palette: Option<&Palette>,
) -> Frame {
    let mut frame = shown.clone();
    caption.finish(walk, moment, &mut frame, palette);
    frame
}
